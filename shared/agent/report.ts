/**
 * Task report v1 (T40; docs/04_TRD.md "Durable execution, reporting and failure recovery",
 * 05_Schema.md task_reports, 03_UI_Spec.md TaskReport). Built deterministically from what
 * the server persisted — steps, attempts, stored receipts and counters — never from model
 * text: the outcome, every check result, the changed files, the sources and every number
 * come from code. A model may draft the summary; it is labeled as model text, and without
 * one a deterministic summary is written instead (the same report either way).
 *
 * Outcome rules: completed only when the run ended with the model's final answer, the
 * current plan has at least one step, every step of it succeeded with every check passed,
 * and no attempt anywhere in the task has an unknown or open outcome; an unknown effect gives outcome unknown; some verified progress gives
 * partial; nothing verified gives failed; a cancel gives cancelled. partial/unknown map to a
 * failed task (05_Schema.md).
 */
import { AGENT_LIMITS } from '../limits';
import { evaluateChecks, parseStoredChecks, type Check } from './plan';
import { REPORT_RESERVE_BYTES } from './receipts';
import { parseToolAction, type ToolAction } from './tools';

export type ReportOutcome = 'completed' | 'failed' | 'cancelled' | 'partial' | 'unknown';
export type CheckResultV1 = 'passed' | 'failed' | 'unknown';

export interface TaskReportV1 {
  schema_version: 1;
  task_id: string;
  outcome: ReportOutcome;
  summary: string;
  summary_source: 'model' | 'deterministic';
  checks: {
    step_id: string;
    ordinal: number;
    tool_id: string;
    assertion: Check['type'];
    result: CheckResultV1;
    evidence_id: string | null;
    mandatory: boolean;
  }[];
  changes: {
    device: { id: string; name: string };
    workspace: string;
    relative_path: string;
    sha256: string;
    bytes: number;
    reconciled: boolean;
    /** Contentful artifacts stay on the computer: this is a reference, not a download. */
    location: 'local_device';
  }[];
  sources: {
    url: string;
    final_url: string | null;
    retrieved_at: string | null;
    title: string | null;
    status: 'retrieved' | 'retrieval_failed';
  }[];
  errors: { step_id: string; code: string }[];
  unknowns: { step_id: string; attempt_id: string; reason: string }[];
  reconciliation_required: boolean;
  usage_estimate: {
    model_calls: number;
    model_calls_max: number;
    tool_attempts: number;
    tool_attempts_max: number;
    active_ms: number;
    active_ms_max: number;
  };
  started_at: number | null;
  finished_at: number;
}

export interface ReportInput {
  task: {
    id: string;
    plan_revision: number;
    model_attempts: number;
    tool_attempts: number;
    active_ms: number;
    started_at: number | null;
    reconciliation_required: number;
  };
  device: { id: string; name: string };
  steps: {
    id: string;
    plan_revision: number;
    ordinal: number;
    tool_id: string;
    args_json: string;
    checks_json: string;
    status: string;
    error_code: string | null;
  }[];
  /** Attempts in creation order. */
  attempts: { id: string; step_id: string; state: string; receipt_json: string | null }[];
  cancelled: boolean;
  /**
   * Why the run ended when it did not end with the model's final answer (budget used up,
   * a step refused on the computer, an invalid plan): the task can then be partial at best.
   */
  stoppedEarly: string | null;
  modelSummary: string | null;
  finishedAt: number;
}

export const SUMMARY_MAX_CHARS = 4_000;

const parse = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};
const rec = (v: unknown): Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const OPEN = new Set(['authorized', 'started', 'unknown']);

export function buildTaskReport(input: ReportInput): {
  report: TaskReportV1;
  taskStatus: 'completed' | 'failed' | 'cancelled';
  errorCode: string | null;
} {
  const { task } = input;
  const lastAttempt = new Map<string, ReportInput['attempts'][number]>();
  for (const a of input.attempts) lastAttempt.set(a.step_id, a);

  const checks: TaskReportV1['checks'] = [];
  const changes: TaskReportV1['changes'] = [];
  const sources: TaskReportV1['sources'] = [];
  const errors: TaskReportV1['errors'] = [];
  const unknowns: TaskReportV1['unknowns'] = [];
  let mandatoryOk = 0;
  let mandatoryTotal = 0;
  let anyVerified = false;

  for (const a of input.attempts)
    if (OPEN.has(a.state)) {
      const r = rec(parse(a.receipt_json));
      const reason =
        a.state !== 'unknown'
          ? 'no_receipt'
          : typeof r.reconciliation === 'string'
            ? r.reconciliation
            : typeof r.error === 'string'
              ? r.error
              : 'owner_checked';
      unknowns.push({ step_id: a.step_id, attempt_id: a.id, reason });
    }

  for (const s of input.steps) {
    const mandatory = s.plan_revision === task.plan_revision;
    const attempt = lastAttempt.get(s.id) ?? null;
    if (!mandatory && !attempt) continue; // a superseded plan's step that never ran
    const parsed = parseToolAction(s.tool_id, parse(s.args_json));
    const action: ToolAction | null = parsed.ok ? parsed.value : null;
    const stepChecks = action ? (parseStoredChecks(parse(s.checks_json), action.tool_id) ?? []) : [];
    const receipt = rec(parse(attempt?.receipt_json ?? null));
    const state = attempt?.state;
    const results =
      action && (state === 'succeeded' || state === 'failed')
        ? evaluateChecks(stepChecks, action, state, receipt).map((r) => r.result as CheckResultV1)
        : stepChecks.map(
            () => (state === 'unknown' || state === 'authorized' ? 'unknown' : 'failed') as CheckResultV1,
          );
    const notRun = !attempt;
    stepChecks.forEach((c, i) =>
      checks.push({
        step_id: s.id,
        ordinal: s.ordinal,
        tool_id: s.tool_id,
        assertion: c.type,
        result: notRun ? 'unknown' : (results[i] ?? 'unknown'),
        evidence_id: attempt?.id ?? null,
        mandatory,
      }),
    );
    const allPassed = state === 'succeeded' && results.every((r) => r === 'passed');
    if (allPassed) anyVerified = true;
    if (mandatory) {
      mandatoryTotal += 1;
      if (allPassed) mandatoryOk += 1;
    }
    if (state === 'failed') errors.push({ step_id: s.id, code: s.error_code ?? 'STEP_FAILED' });
    if (mandatory && notRun) errors.push({ step_id: s.id, code: 'NOT_RUN' });
    if (state === 'succeeded' && action?.tool_id === 'files.write_new')
      changes.push({
        device: input.device,
        workspace: action.args.workspace_id,
        relative_path: action.args.path,
        sha256: action.args.content_sha256,
        bytes: action.args.content_bytes,
        reconciled: receipt.reconciled === true,
        location: 'local_device',
      });
    if (action?.tool_id === 'web.read_public' && attempt && state !== 'authorized')
      sources.push(
        state === 'succeeded'
          ? {
              url: action.args.url,
              final_url: typeof receipt.final_url === 'string' ? receipt.final_url : null,
              retrieved_at: typeof receipt.retrieved_at === 'string' ? receipt.retrieved_at : null,
              title: typeof receipt.title === 'string' ? receipt.title : null,
              status: 'retrieved',
            }
          : {
              url: action.args.url,
              final_url: null,
              retrieved_at: null,
              title: null,
              status: 'retrieval_failed',
            },
      );
  }

  let outcome: ReportOutcome;
  let taskStatus: 'completed' | 'failed' | 'cancelled';
  let errorCode: string | null = null;
  if (input.cancelled) {
    outcome = 'cancelled';
    taskStatus = 'cancelled';
  } else if (unknowns.length > 0 || task.reconciliation_required === 1) {
    outcome = 'unknown';
    taskStatus = 'failed';
    errorCode = 'UNKNOWN_EFFECTS';
  } else if (mandatoryTotal > 0 && mandatoryOk === mandatoryTotal && input.stoppedEarly === null) {
    outcome = 'completed';
    taskStatus = 'completed';
  } else if (mandatoryTotal > 0 && mandatoryOk === mandatoryTotal) {
    outcome = 'partial';
    taskStatus = 'failed';
    errorCode = input.stoppedEarly;
  } else if (anyVerified || (mandatoryTotal === 0 && input.modelSummary !== null)) {
    outcome = 'partial';
    taskStatus = 'failed';
    errorCode = mandatoryTotal === 0 ? 'NO_VERIFIED_STEPS' : 'CHECKS_INCOMPLETE';
  } else {
    outcome = 'failed';
    taskStatus = 'failed';
    errorCode = mandatoryTotal === 0 ? 'NO_VERIFIED_STEPS' : 'CHECKS_FAILED';
  }

  const passed = checks.filter((c) => c.result === 'passed').length;
  const deterministic =
    `Outcome: ${outcome}. Checks passed: ${passed} of ${checks.length}. ` +
    `Files created: ${changes.length}. Sources retrieved: ${sources.filter((s) => s.status === 'retrieved').length}. ` +
    `Errors: ${errors.length}. Unknown outcomes: ${unknowns.length}.`;
  const modelText = input.modelSummary?.trim() ?? '';
  const report: TaskReportV1 = {
    schema_version: 1,
    task_id: task.id,
    outcome,
    summary: modelText ? [...modelText].slice(0, SUMMARY_MAX_CHARS).join('') : deterministic,
    summary_source: modelText ? 'model' : 'deterministic',
    checks,
    changes,
    sources,
    errors,
    unknowns,
    reconciliation_required: task.reconciliation_required === 1 || unknowns.length > 0,
    usage_estimate: {
      model_calls: task.model_attempts,
      model_calls_max: AGENT_LIMITS.maxModelCallsPerTask,
      tool_attempts: task.tool_attempts,
      tool_attempts_max: AGENT_LIMITS.maxToolAttemptsPerTask,
      active_ms: task.active_ms,
      active_ms_max: AGENT_LIMITS.maxActiveMsPerTask,
    },
    started_at: task.started_at,
    finished_at: input.finishedAt,
  };
  // Stay inside the reserve: the model text goes first, then source titles and final URLs.
  const size = () => new TextEncoder().encode(JSON.stringify(report)).byteLength;
  if (size() > REPORT_RESERVE_BYTES) {
    report.summary = deterministic;
    report.summary_source = 'deterministic';
  }
  if (size() > REPORT_RESERVE_BYTES)
    for (const s of report.sources) {
      s.title = null;
      s.final_url = null;
    }
  return { report, taskStatus, errorCode };
}
