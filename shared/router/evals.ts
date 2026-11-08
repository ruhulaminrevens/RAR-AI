/**
 * Model evaluation harness (T105; docs/01_PRD.md R38, docs/04_TRD.md ADR12 "candidate ranking
 * from the model catalog and evaluation scores"). Pure: sets, deterministic checks, scoring,
 * latency percentiles and the quarantine rule. No model ever grades another model (R41: numbers
 * come from code). Answers are judged and then dropped; only pass/fail per item id is kept.
 */
export const TASK_CLASSES = ['bangla_general', 'technical'] as const;
export type TaskClass = (typeof TASK_CLASSES)[number];

export type EvalCheck =
  | { type: 'equals'; value: string } // trimmed, case-sensitive
  | { type: 'contains_any'; values: string[] }
  | { type: 'not_contains'; values: string[] }
  | { type: 'regex'; pattern: string; flags?: 'i' | 'u' | 'iu' }
  | { type: 'max_chars'; value: number }
  | { type: 'max_lines'; value: number }
  | { type: 'bengali_ratio_min'; value: number } // share of letters that are Bengali, 0..1
  | { type: 'json_keys'; keys: string[] }; // the whole answer is one JSON object with these keys

export interface EvalItem {
  id: string;
  prompt: string;
  checks: EvalCheck[];
}

export interface EvalSet {
  task_class: TaskClass;
  version: string; // e.g. bangla_general.v1
  items: EvalItem[];
}

export const EVAL_SET_SIZE = 20;
const ITEM_ID = /^[a-z0-9][a-z0-9_-]{0,39}$/;

function validCheck(c: EvalCheck): boolean {
  switch (c.type) {
    case 'equals':
      return typeof c.value === 'string' && c.value.length > 0;
    case 'contains_any':
    case 'not_contains':
      return (
        Array.isArray(c.values) && c.values.length > 0 && c.values.every((v) => typeof v === 'string' && v)
      );
    case 'regex':
      try {
        new RegExp(c.pattern, c.flags ?? '');
        return c.pattern.length <= 200;
      } catch {
        return false;
      }
    case 'max_chars':
    case 'max_lines':
      return Number.isInteger(c.value) && c.value > 0;
    case 'bengali_ratio_min':
      return c.value > 0 && c.value <= 1;
    case 'json_keys':
      return Array.isArray(c.keys) && c.keys.length > 0;
    default:
      return false;
  }
}

/** A set is valid only with exactly 20 uniquely named items, each with at least one check. */
export function validateEvalSet(set: EvalSet): string[] {
  const problems: string[] = [];
  if (!(TASK_CLASSES as readonly string[]).includes(set.task_class)) problems.push('task_class');
  if (!new RegExp(`^${set.task_class}\\.v[0-9]+$`).test(set.version)) problems.push('version');
  if (set.items.length !== EVAL_SET_SIZE) problems.push('size');
  const ids = new Set<string>();
  for (const item of set.items) {
    if (!ITEM_ID.test(item.id) || ids.has(item.id)) problems.push(`id:${item.id}`);
    ids.add(item.id);
    if (item.prompt.trim() === '' || item.prompt.length > 2000) problems.push(`prompt:${item.id}`);
    if (item.checks.length === 0 || !item.checks.every(validCheck)) problems.push(`checks:${item.id}`);
  }
  return problems;
}

function bengaliRatio(text: string): number {
  const letters = Array.from(text).filter((ch) => /\p{L}/u.test(ch));
  if (letters.length === 0) return 0;
  return letters.filter((ch) => /[ঀ-৿]/u.test(ch)).length / letters.length;
}

function checkPasses(c: EvalCheck, raw: string): boolean {
  const text = raw.normalize('NFC').trim();
  switch (c.type) {
    case 'equals':
      return text === c.value;
    case 'contains_any':
      return c.values.some((v) => text.includes(v));
    case 'not_contains':
      return !c.values.some((v) => text.toLowerCase().includes(v.toLowerCase()));
    case 'regex':
      return new RegExp(c.pattern, c.flags ?? '').test(text);
    case 'max_chars':
      return Array.from(text).length <= c.value;
    case 'max_lines':
      return text.split(/\r?\n/).filter((l) => l.trim() !== '').length <= c.value;
    case 'bengali_ratio_min':
      return bengaliRatio(text) >= c.value;
    case 'json_keys': {
      // Tolerates one surrounding ```json fence, nothing else.
      const body = text.replace(/^```(?:json)?\s*([\s\S]*?)\s*```$/u, '$1');
      try {
        const v: unknown = JSON.parse(body);
        return typeof v === 'object' && v !== null && !Array.isArray(v) && c.keys.every((k) => k in v);
      } catch {
        return false;
      }
    }
  }
}

export interface ItemResult {
  id: string;
  /** null: the provider call failed, so nothing was judged. */
  passed: boolean | null;
  failedChecks: number[];
  latencyMs: number;
}

export function scoreAnswer(item: EvalItem, answer: string, latencyMs: number): ItemResult {
  const failedChecks = item.checks.flatMap((c, i) => (checkPasses(c, answer) ? [] : [i]));
  return { id: item.id, passed: failedChecks.length === 0, failedChecks, latencyMs };
}

/** Nearest-rank percentile over the measured latencies; null when nothing was measured. */
export function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil((p / 100) * sorted.length));
  return sorted[rank - 1] ?? null;
}

export interface EvalSummary {
  /** Passed items per thousand items in the set (integer). */
  score: number;
  /** Items that failed a check or whose call failed. */
  failures: number;
  providerErrors: number;
  p50_ms: number | null;
  p95_ms: number | null;
  failedItemIds: string[];
}

export function summarize(set: EvalSet, results: ItemResult[]): EvalSummary {
  const passed = results.filter((r) => r.passed === true).length;
  const measured = results.filter((r) => r.passed !== null).map((r) => r.latencyMs);
  const failedItemIds = set.items
    .map((i) => i.id)
    .filter((id) => !results.some((r) => r.id === id && r.passed));
  return {
    score: Math.floor((passed * 1000) / set.items.length),
    failures: set.items.length - passed,
    providerErrors: results.filter((r) => r.passed === null).length,
    p50_ms: percentile(measured, 50),
    p95_ms: percentile(measured, 95),
    failedItemIds,
  };
}

/**
 * Quarantine rule (proposed assumption recorded in 04_TRD.md T105): a model is quarantined for
 * a task class when its two most recent runs of that class each failed at least a quarter of
 * the set, or when its most recent run had provider errors on at least half of the items.
 */
export function shouldQuarantine(
  recent: { failures: number; providerErrors: number; items: number }[],
): boolean {
  const [last, previous] = recent; // newest first
  if (!last) return false;
  if (last.providerErrors * 2 >= last.items) return true;
  return previous !== undefined && last.failures * 4 >= last.items && previous.failures * 4 >= previous.items;
}

/** The approval a live run needs: given by the owner for exactly this run, within budget. */
export interface EvalApproval {
  run_id: string;
  provider_id: string;
  model_id: string;
  set_version: string;
  max_calls: number;
  approved_at: number;
  expires_at: number;
}

export type RunRefusal =
  'NO_APPROVAL' | 'APPROVAL_MISMATCH' | 'APPROVAL_EXPIRED' | 'OVER_CALL_LIMIT' | 'INVALID_SET';

export interface DispatchResult {
  ok: boolean;
  text: string;
}

/**
 * Runs one set against one model, one item after another (no parallel calls, no retry). The
 * dispatcher is the caller's quota- and egress-checked provider call; the clock is injected so
 * latencies are measured the same way in tests and live runs.
 */
export async function runEvaluation(input: {
  set: EvalSet;
  provider_id: string;
  model_id: string;
  approval: EvalApproval | null;
  now: () => number;
  dispatch: (item: EvalItem) => Promise<DispatchResult>;
}): Promise<{ ok: true; results: ItemResult[]; summary: EvalSummary } | { ok: false; refusal: RunRefusal }> {
  const { set, approval } = input;
  if (validateEvalSet(set).length > 0) return { ok: false, refusal: 'INVALID_SET' };
  if (!approval) return { ok: false, refusal: 'NO_APPROVAL' };
  if (
    approval.provider_id !== input.provider_id ||
    approval.model_id !== input.model_id ||
    approval.set_version !== set.version
  )
    return { ok: false, refusal: 'APPROVAL_MISMATCH' };
  const start = input.now();
  if (start < approval.approved_at || start >= approval.expires_at)
    return { ok: false, refusal: 'APPROVAL_EXPIRED' };
  if (approval.max_calls < set.items.length) return { ok: false, refusal: 'OVER_CALL_LIMIT' };
  const results: ItemResult[] = [];
  for (const item of set.items) {
    const t0 = input.now();
    let r: DispatchResult;
    try {
      r = await input.dispatch(item);
    } catch {
      r = { ok: false, text: '' };
    }
    const latency = Math.max(0, input.now() - t0);
    results.push(
      r.ok
        ? scoreAnswer(item, r.text, latency)
        : { id: item.id, passed: null, failedChecks: [], latencyMs: latency },
    );
  }
  return { ok: true, results, summary: summarize(set, results) };
}
