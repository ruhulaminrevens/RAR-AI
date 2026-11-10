/**
 * Paid-model prices and worst-case estimates (docs/04_TRD.md ADR10 and the T83
 * gate register). Pure functions, integers only: OpenRouter prices are decimal
 * strings in USD per token; they are stored as micro-USD per million tokens
 * (price x 10^12), rounded up so a stored price is never below the real one.
 *
 * A model is approvable only when ALL hold: an OpenRouter-shaped non-free ID,
 * text input and text output, prompt and completion are positive decimal
 * strings, every other price field present (request, image, web_search,
 * internal_reasoning, input_cache_*, …) is zero, and `overrides` is absent or
 * empty. Anything malformed or unexpected is not approvable (fail closed).
 */
import { LIMITS } from '../../../../shared/limits';

/** micro-USD per million tokens. */
export interface PaidPrice {
  prompt: number;
  completion: number;
}

export interface PaidRegistryEntry extends PaidPrice {
  id: string;
  label: string;
}

// No ':' variant suffix (T87): variants such as :online, :nitro or :batch change routing or add costs.
const PAID_MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;
const DECIMAL_RE = /^(\d{1,9})(?:\.(\d{1,30}))?$/;
const SCALE_DIGITS = 12;
/** Ceiling for one price: US$10,000 per million tokens (keeps every product a safe integer). */
const MAX_PRICE = 10_000 * 1_000_000;
/** Ceiling for a monthly budget: US$10,000. Mirrors migrations/0009 CHECK. */
export const MAX_MONTHLY_BUDGET_MICRO_USD = 10_000_000_000;
export const MAX_DAILY_PAID_CALLS = 500;
export const MAX_APPROVED_MODELS = 20;

/** OpenRouter paid model IDs only: no ':' variants, never free IDs or the openrouter/ routers. */
export function isPaidModelId(id: unknown): id is string {
  return (
    typeof id === 'string' &&
    id.length <= LIMITS.modelIdMaxChars &&
    PAID_MODEL_ID_RE.test(id) &&
    !id.startsWith('openrouter/')
  );
}

/**
 * "0.000003" (USD per token) -> 3_000_000 (micro-USD per million tokens).
 * Returns null for anything that is not a plain non-negative decimal string.
 */
export function priceToMicroUsdPerMillion(value: unknown): number | null {
  if (typeof value !== 'string') return null;
  const m = DECIMAL_RE.exec(value.trim());
  if (!m) return null;
  const whole = Number(m[1]);
  const frac = m[2] ?? '';
  const kept = frac.slice(0, SCALE_DIGITS).padEnd(SCALE_DIGITS, '0');
  const dropped = frac.slice(SCALE_DIGITS);
  let scaled = whole * 10 ** SCALE_DIGITS + Number(kept);
  if (/[1-9]/.test(dropped)) scaled += 1; // round up: never under-reserve
  if (!Number.isSafeInteger(scaled) || scaled > MAX_PRICE) return null;
  return scaled;
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Prompt and completion positive, every other price zero, no overrides. */
export function approvablePrice(pricing: unknown): PaidPrice | null {
  if (!isObject(pricing)) return null;
  const prompt = priceToMicroUsdPerMillion(pricing.prompt);
  const completion = priceToMicroUsdPerMillion(pricing.completion);
  if (prompt === null || completion === null || (prompt === 0 && completion === 0)) return null;
  for (const [key, value] of Object.entries(pricing)) {
    if (key === 'prompt' || key === 'completion') continue;
    if (key === 'discount') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return null;
      continue;
    }
    if (key === 'overrides') {
      if (!Array.isArray(value) || value.length > 0) return null;
      continue;
    }
    if (priceToMicroUsdPerMillion(value) !== 0) return null;
  }
  return { prompt, completion };
}

function textInOut(architecture: unknown): boolean {
  if (!isObject(architecture)) return false;
  const input = architecture.input_modalities;
  const output = architecture.output_modalities;
  return Array.isArray(input) && input.includes('text') && Array.isArray(output) && output.includes('text');
}

function cleanLabel(name: unknown, fallback: string): string {
  if (typeof name !== 'string') return fallback;
  const clean = Array.from(name)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return cp > 0x1f && !(cp >= 0x7f && cp <= 0x9f) && !(cp >= 0xd800 && cp <= 0xdfff);
    })
    .join('')
    .trim()
    .slice(0, 100);
  return clean === '' ? fallback : clean;
}

/** Approvable paid models from the same /models payload as the free registry. */
export function buildPaidPrices(payload: unknown): Map<string, PaidRegistryEntry> {
  const out = new Map<string, PaidRegistryEntry>();
  if (!isObject(payload) || !Array.isArray(payload.data)) return out;
  for (const item of payload.data) {
    if (!isObject(item) || !isPaidModelId(item.id) || out.has(item.id)) continue;
    if (!textInOut(item.architecture)) continue;
    const price = approvablePrice(item.pricing);
    if (!price) continue;
    out.set(item.id, { id: item.id, label: cleanLabel(item.name, item.id), ...price });
  }
  return out;
}

/**
 * Worst-case cost in micro-USD for one paid turn: the whole input character
 * budget at 1 token per character (ADR10) at the prompt price, plus max_tokens
 * at the completion price, rounded up.
 */
export function worstCaseEstimate(price: PaidPrice): number {
  const inputTokens = LIMITS.contextMaxChars;
  const outputTokens = LIMITS.maxOutputTokens;
  return Math.ceil((inputTokens * price.prompt + outputTokens * price.completion) / 1_000_000);
}

/** Provider-reported usage.cost (USD credits) -> micro-USD, rounded up; null when unusable. */
export function reportedCostMicroUsd(cost: unknown): number | null {
  if (typeof cost !== 'number' || !Number.isFinite(cost) || cost < 0 || cost > 10_000) return null;
  return Math.ceil(Math.round(cost * 1e9) / 1e3);
}

/** Family of an OpenRouter model ID: the vendor part before "/" (anthropic, openai, ...). */
export function modelFamily(modelId: string): string {
  const i = modelId.indexOf('/');
  return i > 0 ? modelId.slice(0, i) : modelId;
}

/** Owner decision 2026-11-10 (T87b): USD 5 per month each for Claude and GPT; other families 0 until set. */
export const DEFAULT_PROVIDER_CAPS: Readonly<Record<string, number>> = Object.freeze({
  anthropic: 5_000_000,
  openai: 5_000_000,
});
export const MAX_PROVIDER_CAP_FAMILIES = 10;
const FAMILY_RE = /^[a-z0-9][a-z0-9._-]{0,39}$/;
export const isFamily = (v: unknown): v is string => typeof v === 'string' && FAMILY_RE.test(v);

/** Stored JSON re-validated on read: malformed entries are dropped (a dropped family has cap 0). */
export function parseProviderCaps(json: string | null | undefined): Record<string, number> {
  if (json === null || json === undefined) return { ...DEFAULT_PROVIDER_CAPS };
  try {
    const v: unknown = JSON.parse(json);
    if (typeof v !== 'object' || v === null || Array.isArray(v)) return {};
    const out: Record<string, number> = {};
    for (const [k, n] of Object.entries(v as Record<string, unknown>)) {
      if (isFamily(k) && typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= 10_000_000_000) {
        out[k] = n;
      }
    }
    return out;
  } catch {
    return {};
  }
}

/** UTC budget periods used by paid_usage_buckets. */
export function paidPeriods(now: number): { month: string; day: string } {
  const iso = new Date(now).toISOString();
  return { month: `month:${iso.slice(0, 7)}`, day: `day:${iso.slice(0, 10)}` };
}
