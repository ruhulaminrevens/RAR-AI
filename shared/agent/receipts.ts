/**
 * Step receipt schema v1 (T38; docs/04_TRD.md "Durable execution", tool registry v1). A
 * receipt is what the companion measured after running one permitted action: names, sizes,
 * hashes, URLs, the plan's own matched check values — never file or page content. The Worker
 * accepts a receipt only when it describes exactly the permitted action (same workspace,
 * path, URL; for a write the approved hash and size), so a receipt cannot report success for
 * something else, and anything outside the schema (for example extracted text) is refused.
 */
import { AGENT_LIMITS } from '../limits';
import type { Check } from './plan';
import type { ToolAction } from './tools';

export type StepOutcome = 'succeeded' | 'failed' | 'unknown';
export const STEP_OUTCOMES: readonly StepOutcome[] = ['succeeded', 'failed', 'unknown'];

type Parsed<T> = { ok: true; value: T } | { ok: false };
type Rec = Record<string, unknown>;

export const RECEIPT_LIMITS = {
  listEntries: 200,
  nameChars: 255,
  titleChars: 200,
  webMaxBytes: 1024 * 1024,
  readMaxBytes: 256 * 1024,
  codeChars: 40,
} as const;

const HEX64 = /^[0-9a-f]{64}$/;
const CODE = /^[A-Za-z0-9_]{1,40}$/;
const WEB_TYPES = ['text/html', 'text/plain', 'application/xhtml+xml'];

const isObject = (v: unknown): v is Rec => typeof v === 'object' && v !== null && !Array.isArray(v);
const exactKeys = (v: Rec, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => k in v);
const isCount = (v: unknown, max: number): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= max;
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';

/** matches must be a subset (no duplicates) of the step's own text_contains values. */
function validMatches(v: unknown, checks: Check[]): boolean {
  const allowed = checks.flatMap((c) => (c.type === 'text_contains' ? [c.value] : []));
  return (
    Array.isArray(v) &&
    v.every((m) => typeof m === 'string' && allowed.includes(m)) &&
    new Set(v).size === v.length
  );
}

function succeeded(action: ToolAction, checks: Check[], r: Rec): boolean {
  if (r.tool !== action.tool_id) return false;
  switch (action.tool_id) {
    case 'files.list': {
      const entries = r.entries;
      return (
        exactKeys(r, ['tool', 'workspace_id', 'path', 'entries', 'truncated']) &&
        r.workspace_id === action.args.workspace_id &&
        r.path === action.args.path &&
        isBool(r.truncated) &&
        Array.isArray(entries) &&
        entries.length <= RECEIPT_LIMITS.listEntries &&
        entries.every(
          (e) =>
            isObject(e) &&
            exactKeys(e, ['name', 'kind', 'bytes']) &&
            typeof e.name === 'string' &&
            e.name.length >= 1 &&
            e.name.length <= RECEIPT_LIMITS.nameChars &&
            // eslint-disable-next-line no-control-regex
            !/[/\\:\u0000-\u001f]/.test(e.name) &&
            (e.kind === 'file' || e.kind === 'dir') &&
            isCount(e.bytes, Number.MAX_SAFE_INTEGER),
        )
      );
    }
    case 'files.read_text':
      return (
        exactKeys(r, ['tool', 'workspace_id', 'path', 'bytes', 'sha256', 'matches']) &&
        r.workspace_id === action.args.workspace_id &&
        r.path === action.args.path &&
        isCount(r.bytes, RECEIPT_LIMITS.readMaxBytes) &&
        typeof r.sha256 === 'string' &&
        HEX64.test(r.sha256) &&
        validMatches(r.matches, checks)
      );
    case 'files.write_new':
      // Only the approved content counts as written: the hash and size must be the action's.
      return (
        exactKeys(r, ['tool', 'workspace_id', 'path', 'bytes', 'sha256', 'reconciled']) &&
        r.workspace_id === action.args.workspace_id &&
        r.path === action.args.path &&
        r.bytes === action.args.content_bytes &&
        r.sha256 === action.args.content_sha256 &&
        isBool(r.reconciled)
      );
    case 'web.read_public': {
      if (
        !exactKeys(r, [
          'tool',
          'url',
          'final_url',
          'retrieved_at',
          'status',
          'content_type',
          'bytes',
          'sha256',
          'title',
          'chars',
          'truncated',
          'matches',
        ]) ||
        r.url !== action.args.url ||
        typeof r.final_url !== 'string' ||
        r.final_url.length > 2048 ||
        r.status !== 200 ||
        typeof r.content_type !== 'string' ||
        !WEB_TYPES.includes(r.content_type) ||
        !isCount(r.bytes, RECEIPT_LIMITS.webMaxBytes) ||
        typeof r.sha256 !== 'string' ||
        !HEX64.test(r.sha256) ||
        typeof r.title !== 'string' ||
        [...r.title].length > RECEIPT_LIMITS.titleChars ||
        !isCount(r.chars, Number.MAX_SAFE_INTEGER) ||
        !isBool(r.truncated) ||
        typeof r.retrieved_at !== 'string' ||
        !validMatches(r.matches, checks)
      )
        return false;
      const at = Date.parse(r.retrieved_at);
      if (!Number.isFinite(at) || new Date(at).toISOString() !== r.retrieved_at) return false;
      try {
        const u = new URL(r.final_url);
        return u.protocol === 'https:' && u.username === '' && u.password === '' && u.hash === '';
      } catch {
        return false;
      }
    }
    case 'project.run_recipe':
      return false; // no recipe runner is enabled (T37)
  }
}

/**
 * Validates a receipt for one permitted action. A failed or unknown step carries only the
 * tool and one short code (`error` for a refused/failed run, `reconciliation` for what the
 * journal found after an interruption).
 */
export function parseReceipt(
  action: ToolAction,
  checks: Check[],
  state: StepOutcome,
  raw: unknown,
): Parsed<{ receipt: Rec; code: string | null }> {
  if (!isObject(raw)) return { ok: false };
  if (state === 'succeeded')
    return succeeded(action, checks, raw) ? { ok: true, value: { receipt: raw, code: null } } : { ok: false };
  if (raw.tool !== action.tool_id || Object.keys(raw).length !== 2) return { ok: false };
  const code = 'error' in raw ? raw.error : 'reconciliation' in raw ? raw.reconciliation : undefined;
  if (typeof code !== 'string' || !CODE.test(code)) return { ok: false };
  return { ok: true, value: { receipt: raw, code } };
}

export const RECEIPT_MAX_BYTES = AGENT_LIMITS.receiptMaxBytes;
/** Room kept for the final report inside the task's 256 KiB evidence budget (T40). */
export const REPORT_RESERVE_BYTES = 65_536;
/**
 * All receipts of one task together: the 256 KiB report admission budget
 * (task_reports.evidence_bytes) minus the room kept for the report itself, so a task
 * whose receipts were admitted can always be finalized.
 */
export const TASK_RECEIPTS_MAX_BYTES = AGENT_LIMITS.reportMaxBytes - REPORT_RESERVE_BYTES;
