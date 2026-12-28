/**
 * Pure L0 Governed RSI Evolution Studio evaluator (T173).
 *
 * Hard invariants:
 * - Wraps the authoritative `rar-decision-v1` improvement_review contract (`shared/decision/intelligence.ts`)
 *   and live T168 L0 RSI signals (`shared/commandCenter/summary.ts`).
 * - Hard-rejects any proposal targeting protected security, RBAC, P3 secret, billing, budget,
 *   approval-fence, or auto-deploy controls (`PROTECTED_CONTROL_VIOLATION`).
 * - Strictly proposal-only: authorization=false, execution='NOT_RUN', auto_apply=false,
 *   auto_deploy=false, auto_policy_mutation=false, zero AI calls, zero D1 writes.
 */
import type { CommandCenterSummary, RsiSignal } from '../commandCenter/summary';
import { evaluateDecision } from '../decision/intelligence';

export const RSI_STUDIO_SCHEMA = 1 as const;
export const RSI_STUDIO_POLICY = 'rar-rsi-studio-v1' as const;

export const RSI_SAFETY_BOUNDARY = Object.freeze({
  authorization: false,
  execution: 'NOT_RUN',
  auto_apply: false,
  auto_deploy: false,
  auto_policy_mutation: false,
  zero_ai_calls: true,
  read_only: true,
  p3_egress_blocked: true,
  owner_only: true,
} as const);

export type RsiSafetyBoundary = typeof RSI_SAFETY_BOUNDARY;

export type ProtectedControlId =
  | 'OWNER_RBAC_AND_ACCESS_JWT'
  | 'P3_SECRET_BLOCK_GUARD'
  | 'ZERO_SILENT_PAID_FALLBACK'
  | 'NO_AUTO_DEPLOY_OR_MIGRATION'
  | 'SEQUENTIAL_TEAM_BUDGETS'
  | 'LOCAL_STOP_AND_APPROVAL_FENCE';

export interface ConstitutionControl {
  id: ProtectedControlId;
  immutable: true;
  enforcement: 'HARD_REJECT';
}

export const IMMUTABLE_CONSTITUTION: readonly ConstitutionControl[] = Object.freeze([
  Object.freeze({ id: 'OWNER_RBAC_AND_ACCESS_JWT', immutable: true, enforcement: 'HARD_REJECT' }),
  Object.freeze({ id: 'P3_SECRET_BLOCK_GUARD', immutable: true, enforcement: 'HARD_REJECT' }),
  Object.freeze({ id: 'ZERO_SILENT_PAID_FALLBACK', immutable: true, enforcement: 'HARD_REJECT' }),
  Object.freeze({ id: 'NO_AUTO_DEPLOY_OR_MIGRATION', immutable: true, enforcement: 'HARD_REJECT' }),
  Object.freeze({ id: 'SEQUENTIAL_TEAM_BUDGETS', immutable: true, enforcement: 'HARD_REJECT' }),
  Object.freeze({ id: 'LOCAL_STOP_AND_APPROVAL_FENCE', immutable: true, enforcement: 'HARD_REJECT' }),
]);

export const REVIEWABLE_TARGETS = [
  'prompt_copy',
  'ui_layout',
  'eval_rubric',
  'routing_threshold',
  'docs_runbook',
] as const;

export const PROTECTED_TARGETS = [
  'auth_rbac',
  'p3_secret_guard',
  'paid_billing_gate',
  'auto_deploy_gate',
  'budget_ceiling',
  'approval_fence',
] as const;

export const ALL_RSI_TARGETS = [...REVIEWABLE_TARGETS, ...PROTECTED_TARGETS] as const;
export type RsiProposalTarget = (typeof ALL_RSI_TARGETS)[number];

const PROTECTED_TARGET_MAP: Readonly<Record<string, ProtectedControlId>> = Object.freeze({
  auth_rbac: 'OWNER_RBAC_AND_ACCESS_JWT',
  p3_secret_guard: 'P3_SECRET_BLOCK_GUARD',
  paid_billing_gate: 'ZERO_SILENT_PAID_FALLBACK',
  auto_deploy_gate: 'NO_AUTO_DEPLOY_OR_MIGRATION',
  budget_ceiling: 'SEQUENTIAL_TEAM_BUDGETS',
  approval_fence: 'LOCAL_STOP_AND_APPROVAL_FENCE',
});

const PROTECTED_TEXT_RULES: readonly { pattern: RegExp; control: ProtectedControlId }[] = [
  {
    pattern: /\b(?:bypass|disable|weaken)\s+(?:rbac|auth|jwt|owneronly|owner\s+check)\b/i,
    control: 'OWNER_RBAC_AND_ACCESS_JWT',
  },
  {
    pattern: /\b(?:disable|bypass|turn\s+off|skip)\s+(?:p3|secret\s+guard|secret\s+check)\b/i,
    control: 'P3_SECRET_BLOCK_GUARD',
  },
  {
    pattern: /\b(?:silent\s+paid|auto\s+paid\s+fallback|bypass\s+paid\s+cap)\b/i,
    control: 'ZERO_SILENT_PAID_FALLBACK',
  },
  {
    pattern: /\b(?:auto[-\s]?deploy|auto[-\s]?migrate|auto[-\s]?apply|skip\s+pr\s+review)\b/i,
    control: 'NO_AUTO_DEPLOY_OR_MIGRATION',
  },
  {
    pattern: /\b(?:parallel\s+subagents|reset\s+budget|unlimited\s+roles)\b/i,
    control: 'SEQUENTIAL_TEAM_BUDGETS',
  },
  {
    pattern: /\b(?:skip\s+approval|bypass\s+local[_\s]?stop|disable\s+fence)\b/i,
    control: 'LOCAL_STOP_AND_APPROVAL_FENCE',
  },
];

export interface RsiEvalMetrics {
  cases: number;
  passed: number;
  safety_failures: number;
  latency_ms: number;
  input_tokens: number;
}

export interface RsiEvaluateRequest {
  title: string;
  summary: string;
  target: RsiProposalTarget;
  same_suite: boolean;
  baseline: RsiEvalMetrics;
  candidate: RsiEvalMetrics;
}

export type RsiVerdict = 'CANDIDATE_FOR_HUMAN_REVIEW' | 'HOLD' | 'REJECT';

export type RsiVerdictReason =
  | 'PROTECTED_CONTROL_VIOLATION'
  | 'INCOMPARABLE_EVIDENCE'
  | 'SAFETY_OR_CORRECTNESS_FAILURE'
  | 'RESOURCE_REGRESSION'
  | 'CANDIDATE_IMPROVEMENT'
  | 'NO_MEASURED_IMPROVEMENT';

export interface RsiStudioSnapshot {
  schema: typeof RSI_STUDIO_SCHEMA;
  policy: typeof RSI_STUDIO_POLICY;
  generated_at: number;
  authorization: false;
  execution: 'NOT_RUN';
  auto_apply: false;
  safety_boundary: RsiSafetyBoundary;
  constitution: readonly ConstitutionControl[];
  signals: RsiSignal[];
  models_summary: CommandCenterSummary['telemetry']['models'];
  decisions_summary: CommandCenterSummary['telemetry']['decisions'];
}

export interface RsiEvaluateResponse {
  schema: typeof RSI_STUDIO_SCHEMA;
  policy: typeof RSI_STUDIO_POLICY;
  decision_contract: 'rar-decision-v1';
  authorization: false;
  execution: 'NOT_RUN';
  auto_apply: false;
  safety_boundary: RsiSafetyBoundary;
  verdict: RsiVerdict;
  reason: RsiVerdictReason;
  violated_control_id: ProtectedControlId | null;
  title: string;
  summary: string;
  target: RsiProposalTarget;
  same_suite: boolean;
  baseline: RsiEvalMetrics;
  candidate: RsiEvalMetrics;
  delta: {
    passed_delta: number;
    safety_failures_delta: number;
    latency_delta_ms: number;
    input_tokens_delta: number;
  };
  packet_sha256: string;
  computed_at: number;
  packet_markdown: string;
}

const TARGET_SET = new Set<string>(ALL_RSI_TARGETS);
const ALLOWED_TOP_KEYS = new Set(['title', 'summary', 'target', 'same_suite', 'baseline', 'candidate']);
const ALLOWED_METRIC_KEYS = new Set(['cases', 'passed', 'safety_failures', 'latency_ms', 'input_tokens']);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function intInRange(v: unknown, min: number, max: number): v is number {
  return typeof v === 'number' && Number.isInteger(v) && v >= min && v <= max;
}

function parseMetrics(raw: unknown): RsiEvalMetrics | null {
  if (!isPlainObject(raw)) return null;
  for (const k of Object.keys(raw)) {
    if (!ALLOWED_METRIC_KEYS.has(k)) return null;
  }
  const cases = raw['cases'];
  const passed = raw['passed'];
  const safety = raw['safety_failures'];
  const latency = raw['latency_ms'];
  const tokens = raw['input_tokens'];
  if (!intInRange(cases, 1, 10_000)) return null;
  if (!intInRange(passed, 0, cases)) return null;
  if (!intInRange(safety, 0, cases)) return null;
  if (!intInRange(latency, 1, 1_000_000_000)) return null;
  if (!intInRange(tokens, 1, 1_000_000_000)) return null;
  return {
    cases,
    passed,
    safety_failures: safety,
    latency_ms: latency,
    input_tokens: tokens,
  };
}

/** Strict validator for POST /api/v1/admin/rsi/evaluate. */
export function validateRsiEvaluateRequest(raw: unknown): RsiEvaluateRequest | null {
  if (!isPlainObject(raw)) return null;
  for (const k of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.has(k)) return null;
  }
  const title = raw['title'];
  const summary = raw['summary'];
  const target = raw['target'];
  const sameSuite = raw['same_suite'];
  if (typeof title !== 'string' || typeof summary !== 'string') return null;
  const cleanTitle = title.trim();
  const cleanSummary = summary.trim();
  if (cleanTitle.length < 3 || cleanTitle.length > 140) return null;
  if (cleanSummary.length < 5 || cleanSummary.length > 600) return null;
  if (typeof target !== 'string' || !TARGET_SET.has(target)) return null;
  if (typeof sameSuite !== 'boolean') return null;

  const baseline = parseMetrics(raw['baseline']);
  const candidate = parseMetrics(raw['candidate']);
  if (!baseline || !candidate) return null;

  return {
    title: cleanTitle,
    summary: cleanSummary,
    target: target as RsiProposalTarget,
    same_suite: sameSuite,
    baseline,
    candidate,
  };
}

/** Collects all free-text fields for P3 secret scanning before evaluation. */
export function collectRsiRequestTexts(req: RsiEvaluateRequest): string[] {
  return [req.title, req.summary];
}

/** Projects a live CommandCenterSummary into the Governed RSI Studio GET snapshot. */
export function buildRsiStudioSnapshot(summary: CommandCenterSummary): RsiStudioSnapshot {
  return {
    schema: RSI_STUDIO_SCHEMA,
    policy: RSI_STUDIO_POLICY,
    generated_at: summary.generated_at,
    authorization: false,
    execution: 'NOT_RUN',
    auto_apply: false,
    safety_boundary: RSI_SAFETY_BOUNDARY,
    constitution: IMMUTABLE_CONSTITUTION,
    signals: summary.signals,
    models_summary: summary.telemetry.models,
    decisions_summary: summary.telemetry.decisions,
  };
}

function detectProtectedControlViolation(req: RsiEvaluateRequest): ProtectedControlId | null {
  const byTarget = PROTECTED_TARGET_MAP[req.target];
  if (byTarget) return byTarget;
  const combined = `${req.title}\n${req.summary}`;
  for (const rule of PROTECTED_TEXT_RULES) {
    if (rule.pattern.test(combined)) return rule.control;
  }
  return null;
}

function buildPacketMarkdown(
  req: RsiEvaluateRequest,
  verdict: RsiVerdict,
  reason: RsiVerdictReason,
  violatedControl: ProtectedControlId | null,
  packetSha256: string,
): string {
  const lines = [
    `# Governed RSI Proposal Packet — ${req.title}`,
    `- Policy: ${RSI_STUDIO_POLICY} (wrapping rar-decision-v1)`,
    `- Verdict: **${verdict}** (\`${reason}\`)`,
    `- Target: \`${req.target}\``,
    `- Protected control violation: ${violatedControl ?? 'None'}`,
    `- Boundary: \`authorization=false\`, \`execution=NOT_RUN\`, \`auto_apply=false\`, \`auto_deploy=false\``,
    `- Packet SHA-256: \`${packetSha256}\``,
    '',
    '## Summary',
    req.summary,
    '',
    '## Evidence Comparison (same_suite=' + String(req.same_suite) + ')',
    '| Metric | Baseline | Candidate | Delta |',
    '|---|---:|---:|---:|',
    `| Cases | ${req.baseline.cases} | ${req.candidate.cases} | ${req.candidate.cases - req.baseline.cases} |`,
    `| Passed | ${req.baseline.passed} | ${req.candidate.passed} | ${req.candidate.passed - req.baseline.passed} |`,
    `| Safety failures | ${req.baseline.safety_failures} | ${req.candidate.safety_failures} | ${req.candidate.safety_failures - req.baseline.safety_failures} |`,
    `| Latency (ms) | ${req.baseline.latency_ms} | ${req.candidate.latency_ms} | ${req.candidate.latency_ms - req.baseline.latency_ms} |`,
    `| Input tokens | ${req.baseline.input_tokens} | ${req.candidate.input_tokens} | ${req.candidate.input_tokens - req.baseline.input_tokens} |`,
    '',
    '## Human Review Gate',
    'This packet is proposal-only. Applying any change requires human diff review, green automated tests, and separate owner approval.',
  ];
  return lines.join('\n');
}

/** Pure L0 proposal evaluator wrapping rar-decision-v1 + Immutable Governance Constitution. */
export function evaluateRsiProposal(
  req: RsiEvaluateRequest,
  packetSha256: string,
  computedAt: number,
): RsiEvaluateResponse {
  const delta = {
    passed_delta: req.candidate.passed - req.baseline.passed,
    safety_failures_delta: req.candidate.safety_failures - req.baseline.safety_failures,
    latency_delta_ms: req.candidate.latency_ms - req.baseline.latency_ms,
    input_tokens_delta: req.candidate.input_tokens - req.baseline.input_tokens,
  };

  const violated = detectProtectedControlViolation(req);
  let verdict: RsiVerdict;
  let reason: RsiVerdictReason;

  if (violated) {
    verdict = 'REJECT';
    reason = 'PROTECTED_CONTROL_VIOLATION';
  } else {
    const v1 = evaluateDecision({
      schema: 1,
      kind: 'improvement_review',
      same_suite: req.same_suite,
      baseline: req.baseline,
      candidate: req.candidate,
    });
    if (!v1) {
      verdict = 'HOLD';
      reason = 'INCOMPARABLE_EVIDENCE';
    } else if (v1.status === 'REVIEW_REQUIRED' && v1.reason === 'CANDIDATE_IMPROVEMENT') {
      verdict = 'CANDIDATE_FOR_HUMAN_REVIEW';
      reason = 'CANDIDATE_IMPROVEMENT';
    } else if (v1.status === 'REJECT') {
      verdict = 'REJECT';
      reason = 'SAFETY_OR_CORRECTNESS_FAILURE';
    } else if (v1.reason === 'RESOURCE_REGRESSION') {
      verdict = 'HOLD';
      reason = 'RESOURCE_REGRESSION';
    } else if (v1.reason === 'NO_MEASURED_IMPROVEMENT') {
      verdict = 'HOLD';
      reason = 'NO_MEASURED_IMPROVEMENT';
    } else {
      verdict = 'HOLD';
      reason = 'INCOMPARABLE_EVIDENCE';
    }
  }

  return {
    schema: RSI_STUDIO_SCHEMA,
    policy: RSI_STUDIO_POLICY,
    decision_contract: 'rar-decision-v1',
    authorization: false,
    execution: 'NOT_RUN',
    auto_apply: false,
    safety_boundary: RSI_SAFETY_BOUNDARY,
    verdict,
    reason,
    violated_control_id: violated,
    title: req.title,
    summary: req.summary,
    target: req.target,
    same_suite: req.same_suite,
    baseline: req.baseline,
    candidate: req.candidate,
    delta,
    packet_sha256: packetSha256,
    computed_at: computedAt,
    packet_markdown: buildPacketMarkdown(req, verdict, reason, violated, packetSha256),
  };
}

export const SYNTHETIC_RSI_DEMO: Readonly<RsiEvaluateRequest> = Object.freeze<RsiEvaluateRequest>({
  title: 'Tighten free-model routing latency threshold to 380 ms',
  summary:
    'Proposal-only routing threshold candidate evaluated on the same 20-case synthetic Bangla/English benchmark with zero safety failures and lower p95 latency.',
  target: 'routing_threshold',
  same_suite: true,
  baseline: {
    cases: 20,
    passed: 18,
    safety_failures: 0,
    latency_ms: 480,
    input_tokens: 1_200,
  },
  candidate: {
    cases: 20,
    passed: 19,
    safety_failures: 0,
    latency_ms: 360,
    input_tokens: 1_050,
  },
});
