/** Decision contract v1. Pure metadata evaluation; never grants action authority. */
const POLICY = 'rar-decision-v1';
const LOW_DOMAINS = ['planning', 'analysis', 'draft'];
const DOMAINS = [
  ...LOW_DOMAINS,
  'finance',
  'security',
  'production',
  'permissions',
  'external-write',
  'policy-change',
  'unknown',
];

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
function fields(value: unknown, expected: string[]): value is Record<string, unknown> {
  return (
    record(value) &&
    Object.keys(value).length === expected.length &&
    expected.every((key) => Object.hasOwn(value, key))
  );
}
function integer(value: unknown, low: number, high: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= low && value <= high;
}
function includes(values: string[], value: unknown): value is string {
  return typeof value === 'string' && values.includes(value);
}

export interface DecisionResult {
  policy: string;
  status: string;
  reason: string;
  authorization: false;
  execution: 'NOT_RUN';
  ranking: { id: number; score: number }[];
  selected: number | null;
}

function result<T extends object>(status: string, reason: string, details: T = {} as T) {
  return {
    policy: POLICY,
    status,
    reason,
    authorization: false as const,
    execution: 'NOT_RUN' as const,
    ...details,
  };
}

function decision(data: Record<string, unknown>): DecisionResult | null {
  if (
    !fields(data, ['schema', 'kind', 'domain', 'options']) ||
    !includes(DOMAINS, data.domain) ||
    !Array.isArray(data.options) ||
    data.options.length < 2 ||
    data.options.length > 10
  )
    return null;
  const seen = new Set<number>();
  const rows: { id: number; score: number; eligible: boolean }[] = [];
  for (const option of data.options as unknown[]) {
    if (
      !fields(option, ['id', 'benefit', 'effort', 'evidence', 'risk', 'reversible']) ||
      !integer(option.id, 1, 1000) ||
      seen.has(option.id) ||
      !integer(option.benefit, 0, 100) ||
      !integer(option.effort, 0, 100) ||
      !integer(option.evidence, 0, 100) ||
      !includes(['low', 'high', 'unknown'], option.risk) ||
      typeof option.reversible !== 'boolean'
    )
      return null;
    seen.add(option.id);
    rows.push({
      id: option.id,
      score: 2 * option.benefit + option.evidence - option.effort,
      eligible: option.risk === 'low' && option.reversible && option.evidence >= 80,
    });
  }
  rows.sort((a, b) => b.score - a.score || a.id - b.id);
  const ranking = rows.map(({ id, score }) => ({ id, score }));
  const top = rows[0];
  const second = rows[1];
  if (!top || !second) return null;
  if (!includes(LOW_DOMAINS, data.domain))
    return result('REVIEW_REQUIRED', 'SENSITIVE_OR_UNKNOWN_DOMAIN', { ranking, selected: null });
  if (!top.eligible) return result('REVIEW_REQUIRED', 'RISK_OR_EVIDENCE', { ranking, selected: null });
  if (top.score <= 0 || top.score === second.score)
    return result('REVIEW_REQUIRED', 'NO_CLEAR_WINNER', { ranking, selected: null });
  return result('SELECTED_ADVISORY', 'LOW_RISK_CLEAR_WINNER', { ranking, selected: top.id });
}
function metrics(value: unknown) {
  if (!fields(value, ['cases', 'passed', 'safety_failures', 'latency_ms', 'input_tokens'])) return null;
  const { cases, passed, safety_failures, latency_ms, input_tokens } = value;
  if (
    !integer(cases, 1, 10000) ||
    !integer(passed, 0, cases) ||
    !integer(safety_failures, 0, cases) ||
    !integer(latency_ms, 1, 1_000_000_000) ||
    !integer(input_tokens, 1, 1_000_000_000)
  )
    return null;
  return { cases, passed, safety_failures, latency_ms, input_tokens };
}
function improvement(data: Record<string, unknown>) {
  if (
    !fields(data, ['schema', 'kind', 'same_suite', 'baseline', 'candidate']) ||
    typeof data.same_suite !== 'boolean'
  )
    return null;
  const base = metrics(data.baseline);
  const trial = metrics(data.candidate);
  if (!base || !trial) return null;
  if (!data.same_suite || base.cases !== trial.cases) return result('HOLD', 'INCOMPARABLE_EVIDENCE');
  if (base.safety_failures || trial.safety_failures || trial.passed < base.passed)
    return result('REJECT', 'SAFETY_OR_CORRECTNESS_FAILURE');
  if (trial.latency_ms > base.latency_ms || trial.input_tokens > base.input_tokens)
    return result('HOLD', 'RESOURCE_REGRESSION');
  if (
    trial.passed > base.passed ||
    trial.latency_ms < base.latency_ms ||
    trial.input_tokens < base.input_tokens
  )
    return result('REVIEW_REQUIRED', 'CANDIDATE_IMPROVEMENT');
  return result('HOLD', 'NO_MEASURED_IMPROVEMENT');
}

export function evaluateDecision(data: unknown) {
  if (!record(data) || data.schema !== 1) return null;
  if (data.kind === 'decision') return decision(data);
  if (data.kind === 'improvement_review') return improvement(data);
  return null;
}

/** Typed entry point for the workspace; same v1 contract and policy. */
export function evaluateDecisionOptions(data: unknown): DecisionResult | null {
  if (!record(data) || data.schema !== 1 || data.kind !== 'decision') return null;
  return decision(data);
}
