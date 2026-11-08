/**
 * Dated model catalog policy (T98, pure, no D1; docs/04_TRD.md ADR12 "Budget", 05_Schema.md revision8). Each row
 * records what a provider's official pages said about one model and when they were read.
 * `catalogRoutable` is the single fail-closed gate later Router code asks before a call:
 * secrets never leave, quarantined rows never route, a "free" call needs both prices known to
 * be zero, a paid call needs known prices and a row checked within 30 days, and P2 data needs
 * a recorded retention policy (checked within 30 days) that allows P2. Unknown is refused,
 * never guessed. Owner-scoped tables are elsewhere: the catalog holds no personal data.
 */

export const CATALOG_PROVIDERS = ['openai', 'anthropic', 'gemini', 'deepseek', 'openrouter', 'groq'] as const;
export type CatalogProvider = (typeof CATALOG_PROVIDERS)[number];
export type DataClass = 'P0' | 'P1' | 'P2' | 'P3';

/** ADR12: a catalog row or retention record older than this is stale for paid or P2 use. */
export const CATALOG_MAX_AGE_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_PRICE = 1_000_000_000; // micro-USD per million tokens (USD 1,000 per million)

export interface Capabilities {
  text: boolean;
  vision: boolean;
  /** Input context window in tokens, when the official page states it. */
  context_tokens: number | null;
  tools: boolean;
}

export interface RetentionPolicy {
  source_url: string;
  checked_at: number;
  classes_allowed: ('P0' | 'P1' | 'P2')[];
  zdr: boolean;
  safety_retention: boolean;
}

export interface CatalogEntry {
  provider_id: CatalogProvider;
  model_id: string;
  capabilities: Capabilities;
  /** micro-USD per million tokens; null = unknown. */
  prompt_price: number | null;
  completion_price: number | null;
  retention: RetentionPolicy | null;
  checked_at: number;
  quarantined_at: number | null;
}

const MODEL_ID = /^[A-Za-z0-9][A-Za-z0-9._:/-]{0,127}$/;
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const exact = (v: Record<string, unknown>, keys: string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => k in v);
const isTime = (v: unknown): v is number => Number.isSafeInteger(v) && (v as number) >= 0;
const isPrice = (v: unknown): v is number | null =>
  v === null || (Number.isSafeInteger(v) && (v as number) >= 0 && (v as number) <= MAX_PRICE);

function parseCapabilities(v: unknown): Capabilities | null {
  if (!isObj(v) || !exact(v, ['text', 'vision', 'context_tokens', 'tools'])) return null;
  const { text, vision, context_tokens, tools } = v;
  if (typeof text !== 'boolean' || typeof vision !== 'boolean' || typeof tools !== 'boolean') return null;
  if (context_tokens !== null && !(Number.isSafeInteger(context_tokens) && (context_tokens as number) > 0))
    return null;
  return { text, vision, context_tokens: context_tokens as number | null, tools };
}

function parseRetention(v: unknown): RetentionPolicy | null | undefined {
  if (v === null) return null;
  if (!isObj(v) || !exact(v, ['source_url', 'checked_at', 'classes_allowed', 'zdr', 'safety_retention']))
    return undefined;
  const { source_url, checked_at, classes_allowed, zdr, safety_retention } = v;
  if (typeof source_url !== 'string' || source_url.length > 500 || !isTime(checked_at)) return undefined;
  try {
    const url = new URL(source_url);
    if (url.protocol !== 'https:' || url.username || url.password) return undefined;
  } catch {
    return undefined;
  }
  if (typeof zdr !== 'boolean' || typeof safety_retention !== 'boolean') return undefined;
  if (
    !Array.isArray(classes_allowed) ||
    classes_allowed.length > 3 ||
    new Set(classes_allowed).size !== classes_allowed.length ||
    !classes_allowed.every((c) => c === 'P0' || c === 'P1' || c === 'P2')
  )
    return undefined; // P3 can never be allowed
  return {
    source_url,
    checked_at,
    classes_allowed: classes_allowed as RetentionPolicy['classes_allowed'],
    zdr,
    safety_retention,
  };
}

/** Strict parse of an operator-supplied entry; any unknown field or bad value refuses it whole. */
export function parseCatalogEntry(v: unknown): CatalogEntry | null {
  if (
    !isObj(v) ||
    !exact(v, [
      'provider_id',
      'model_id',
      'capabilities',
      'prompt_price',
      'completion_price',
      'retention',
      'checked_at',
      'quarantined_at',
    ])
  )
    return null;
  if (!(CATALOG_PROVIDERS as readonly unknown[]).includes(v.provider_id)) return null;
  if (typeof v.model_id !== 'string' || !MODEL_ID.test(v.model_id)) return null;
  const capabilities = parseCapabilities(v.capabilities);
  const retention = parseRetention(v.retention);
  if (!capabilities || retention === undefined) return null;
  if (!isPrice(v.prompt_price) || !isPrice(v.completion_price)) return null;
  if (!isTime(v.checked_at) || (v.quarantined_at !== null && !isTime(v.quarantined_at))) return null;
  return {
    provider_id: v.provider_id as CatalogProvider,
    model_id: v.model_id,
    capabilities,
    prompt_price: v.prompt_price,
    completion_price: v.completion_price,
    retention,
    checked_at: v.checked_at,
    quarantined_at: v.quarantined_at as number | null,
  };
}

export type RoutableRefusal =
  | 'secret_class'
  | 'quarantined'
  | 'not_free'
  | 'unpriced'
  | 'stale'
  | 'no_retention_policy'
  | 'stale_retention_policy'
  | 'class_not_allowed';

/** The fail-closed gate (pure). `kind` is what the caller intends to pay. */
export function catalogRoutable(
  entry: CatalogEntry,
  intent: { kind: 'free' | 'paid'; dataClass: DataClass; now: number },
): { ok: true } | { ok: false; reason: RoutableRefusal } {
  const { kind, dataClass, now } = intent;
  const fresh = (t: number) => t <= now && now - t <= CATALOG_MAX_AGE_MS;
  if (dataClass === 'P3') return { ok: false, reason: 'secret_class' };
  if (entry.quarantined_at !== null) return { ok: false, reason: 'quarantined' };
  if (kind === 'free' && (entry.prompt_price !== 0 || entry.completion_price !== 0))
    return { ok: false, reason: 'not_free' };
  if (kind === 'paid') {
    if (entry.prompt_price === null || entry.completion_price === null)
      return { ok: false, reason: 'unpriced' };
    if (!fresh(entry.checked_at)) return { ok: false, reason: 'stale' };
  }
  if (dataClass === 'P2') {
    if (!fresh(entry.checked_at)) return { ok: false, reason: 'stale' };
    if (!entry.retention) return { ok: false, reason: 'no_retention_policy' };
    if (!fresh(entry.retention.checked_at)) return { ok: false, reason: 'stale_retention_policy' };
  }
  if (entry.retention && !entry.retention.classes_allowed.includes(dataClass))
    return { ok: false, reason: 'class_not_allowed' };
  return { ok: true };
}
