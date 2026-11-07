import { buildTaskReport, SUMMARY_MAX_CHARS } from '../../../shared/agent/report';
import { AGENT_LIMITS } from '../../../shared/limits';
import { hasExactKeys, isPlainRecord } from '../../../shared/validation/devices';
import type { DeviceAuth } from '../device-auth';
import { ApiError } from '../errors';
import { json } from '../http';
import { expireLeases } from '../repositories/agent/lifecycle';
import { ensureReport, finalizeTask, loadReportInput } from '../repositories/agent/reports';
import { utcDayLabel } from '../services/quota';
import { isUuid } from '../validation/text';
import { readJsonBody } from './guards';
import type { MachineContext } from './pairing';
import type { RouteHandler } from './router';

/** How the computer's loop ended; only final_answer can lead to completed. */
const ENDINGS = ['final_answer', 'cancel_acknowledged', 'budget_exhausted', 'local_refused', 'plan_invalid'];
const STOPPED_EARLY: Record<string, string> = {
  budget_exhausted: 'BUDGET_EXHAUSTED',
  local_refused: 'LOCAL_REFUSED',
  plan_invalid: 'MODEL_PLAN_INVALID',
};

const isRevision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/**
 * POST /api/v1/device/tasks/:id/finalize {fence, expected_revision, report: {ended, summary}} (T40)
 * -> 200 {status, outcome, revision}. The computer only says how its loop ended
 * (final_answer, cancel_acknowledged, budget_exhausted, local_refused, plan_invalid) and
 * offers the model's draft summary (or null); a run that did not end with the final answer
 * is partial at best; the server builds report v1 from persisted steps, attempts and receipts and
 * chooses the terminal state from it (completed only when every check of the current plan
 * passed and nothing is unknown). A cancelling task is finalized as cancelled — this is the
 * computer's acknowledgement of the stop. Every step result must be in first
 * (OUTCOME_UNKNOWN while an attempt is still open); the lease is cleared. An identical
 * repeat after success answers the stored outcome.
 */
export async function postFinalize(
  { request, db, now, params }: MachineContext,
  auth: Extract<DeviceAuth, { ok: true }>,
): Promise<Response> {
  const body = await readJsonBody(request);
  const taskId = params.id ?? '';
  const report = isPlainRecord(body) ? body.report : undefined;
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['fence', 'expected_revision', 'report']) ||
    !isUuid(taskId) ||
    typeof body.fence !== 'number' ||
    !Number.isSafeInteger(body.fence) ||
    body.fence < 1 ||
    !isRevision(body.expected_revision) ||
    !isPlainRecord(report) ||
    !hasExactKeys(report, ['ended', 'summary']) ||
    !ENDINGS.includes(report.ended as string) ||
    !(
      report.summary === null ||
      (typeof report.summary === 'string' && [...report.summary].length <= SUMMARY_MAX_CHARS)
    )
  )
    throw new ApiError('VALIDATION');
  const summary = typeof report.summary === 'string' && report.summary.trim() !== '' ? report.summary : null;
  const t = now();
  await expireLeases(db, auth.ownerId, t);
  const input = await loadReportInput(db, auth.ownerId, taskId);
  const owned = await db
    .prepare(
      'SELECT device_id, fence, revision, lease_expires_at, status FROM tasks WHERE id = ?1 AND owner_id = ?2',
    )
    .bind(taskId, auth.ownerId)
    .first<{
      device_id: string;
      fence: number;
      revision: number;
      lease_expires_at: number | null;
      status: string;
    }>();
  if (!input || !owned || owned.device_id !== auth.deviceId) throw new ApiError('NOT_FOUND');

  // A lost acknowledgement: the same claim asks again after it already closed the task.
  if (['completed', 'failed', 'cancelled'].includes(owned.status) && owned.fence === body.fence) {
    const stored = await ensureReport(db, auth.ownerId, taskId, t);
    if (stored)
      return json({
        status: owned.status,
        outcome: stored.report.outcome,
        revision: owned.revision,
        replayed: true,
      });
  }
  if (
    (owned.status !== 'running' && owned.status !== 'cancelling') ||
    owned.fence !== body.fence ||
    (owned.lease_expires_at ?? 0) <= t
  )
    throw new ApiError('STALE_FENCE');
  if (owned.revision !== body.expected_revision) throw new ApiError('REVISION_CONFLICT');
  if (input.attempts.some((a) => a.state === 'authorized' || a.state === 'started'))
    throw new ApiError('OUTCOME_UNKNOWN');

  const elapsed = Math.max(0, t - (input.task.active_interval_started_at ?? t));
  const built = buildTaskReport({
    task: {
      ...input.task,
      active_ms: Math.min(AGENT_LIMITS.maxActiveMsPerTask, input.task.active_ms + elapsed),
    },
    device: { id: input.task.device_id, name: input.task.device_name },
    steps: input.steps,
    attempts: input.attempts,
    cancelled: owned.status === 'cancelling',
    stoppedEarly:
      report.ended === 'final_answer' ? null : (STOPPED_EARLY[report.ended as string] ?? 'STOPPED_EARLY'),
    modelSummary: report.ended === 'final_answer' ? summary : null,
    finishedAt: t,
  });
  const reportBytes = new TextEncoder().encode(JSON.stringify(built.report)).byteLength;
  const ok = await finalizeTask(db, {
    ownerId: auth.ownerId,
    deviceId: auth.deviceId,
    taskId,
    fence: body.fence,
    expectedRevision: body.expected_revision,
    fromStatus: owned.status,
    report: built.report,
    taskStatus: built.taskStatus,
    errorCode: built.errorCode,
    evidenceBytes: Math.min(AGENT_LIMITS.reportMaxBytes, input.receiptBytes + reportBytes),
    now: t,
  });
  // Lost a race (cancel, expiry, another result): nothing was written; the caller re-reads.
  if (!ok) throw new ApiError('STALE_FENCE');
  return json({ status: built.taskStatus, outcome: built.report.outcome, revision: owned.revision + 1 });
}

async function terminalReport(env: { DB: D1Database }, ownerId: string, id: string | undefined, t: number) {
  if (!isUuid(id)) throw new ApiError('NOT_FOUND');
  await expireLeases(env.DB, ownerId, t);
  const stored = await ensureReport(env.DB, ownerId, id, t);
  if (!stored) throw new ApiError('NOT_FOUND'); // not finished yet, or not this user's task
  return stored;
}

/** GET /api/v1/tasks/:id/report -> {report, created_at}; NOT_FOUND until the task is final. */
export const getTaskReport: RouteHandler = async ({ env, ownerId, params, now }) => {
  const stored = await terminalReport(env, ownerId, params.id, now());
  return json({ report: stored.report, created_at: stored.created_at });
};

/**
 * GET /api/v1/tasks/:id/export-report -> versioned JSON attachment of the report only: no
 * credentials, tokens, hashes of secrets, file or page content, and nothing executable
 * (Agent state is never importable).
 */
export const getTaskReportExport: RouteHandler = async ({ env, ownerId, params, now }) => {
  const t = now();
  const stored = await terminalReport(env, ownerId, params.id, t);
  const doc = {
    format: 'rar-ai.task-report',
    format_version: 1,
    exported_at: new Date(t).toISOString(),
    report: stored.report,
  };
  return new Response(JSON.stringify(doc, null, 2), {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="rar-ai-task-report-${String(params.id).slice(0, 8)}-${utcDayLabel(t)}.json"`,
    },
  });
};
