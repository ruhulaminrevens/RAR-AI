/**
 * Free-only model policy (docs/04_TRD.md "Model policy and provider contract",
 * gate G4). Pure functions: no I/O, so the policy is unit-testable and cannot
 * be influenced by request data.
 *
 * A model is usable only when ALL hold:
 *  - the operator listed it in FREE_MODEL_ALLOWLIST, or listed `*:free` there (T158: every
 *    `vendor/model:free` the live registry lists, up to LIMITS.autoFreeModelsMax, after the
 *    listed ones; `openrouter/free` only when listed by name);
 *  - it is the documented free router `openrouter/free` or an ID ending `:free`;
 *  - the live /models registry lists it with text input and text output;
 *  - every string price field present is exactly zero (prompt and completion
 *    required), and no conditional pricing overrides exist.
 * Anything malformed, missing or unexpected is rejected (fail closed).
 */
import type { ModelEntry } from '../../../../shared/contracts/models';
import { LIMITS } from '../../../../shared/limits';
import type { PaidRegistryEntry } from '../paid/pricing';

export const FREE_ROUTER_ID = 'openrouter/free';
/** T158: this FREE_MODEL_ALLOWLIST entry takes every zero-priced `:free` model of the live registry. */
export const ALL_FREE_TOKEN = '*:free';

const MODEL_ID_RE = /^[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*(?::free)?$/;
const ZERO_PRICE_RE = /^0+(?:\.0+)?$/;
const LABEL_MAX = 100;

export function isFreeModelId(id: string): boolean {
  return (
    id.length <= LIMITS.modelIdMaxChars &&
    MODEL_ID_RE.test(id) &&
    (id === FREE_ROUTER_ID || id.endsWith(':free'))
  );
}

/** Operator allowlist: comma-separated IDs; anything not free-shaped is dropped. */
export function parseAllowlist(raw: string | undefined): string[] {
  if (!raw) return [];
  const ids = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '' && isFreeModelId(s));
  return [...new Set(ids)];
}

/** True when the operator allowlist holds `*:free` (T158). */
export function allowsAllFree(raw: string | undefined): boolean {
  return Boolean(raw?.split(',').some((s) => s.trim() === ALL_FREE_TOKEN));
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** True when the registry lists image input (R30); prices must still all be zero (isZeroPricing). */
function acceptsImages(architecture: unknown): boolean {
  return isObject(architecture) && Array.isArray(architecture.input_modalities)
    ? architecture.input_modalities.includes('image')
    : false;
}

function hasTextOnlyCapability(architecture: unknown): boolean {
  if (!isObject(architecture)) return false;
  const input = architecture.input_modalities;
  const output = architecture.output_modalities;
  return (
    Array.isArray(input) &&
    input.includes('text') &&
    Array.isArray(output) &&
    output.includes('text') &&
    output.every((m) => typeof m === 'string')
  );
}

/** Every present price field must be a zero string; overrides must be absent or empty. */
export function isZeroPricing(pricing: unknown): boolean {
  if (!isObject(pricing)) return false;
  if (typeof pricing.prompt !== 'string' || typeof pricing.completion !== 'string') return false;
  for (const [key, value] of Object.entries(pricing)) {
    if (key === 'discount') {
      if (typeof value !== 'number' || !Number.isFinite(value)) return false;
      continue;
    }
    if (key === 'overrides') {
      if (!Array.isArray(value) || value.length > 0) return false;
      continue;
    }
    if (typeof value !== 'string' || !ZERO_PRICE_RE.test(value.trim())) return false;
  }
  return true;
}

function sanitizeLabel(name: unknown, fallback: string): string {
  if (typeof name !== 'string') return fallback;
  const clean = Array.from(name)
    .filter((ch) => {
      const cp = ch.codePointAt(0) ?? 0;
      return cp > 0x1f && !(cp >= 0x7f && cp <= 0x9f) && !(cp >= 0xd800 && cp <= 0xdfff);
    })
    .join('')
    .trim();
  const bounded = Array.from(clean).slice(0, LABEL_MAX).join('');
  return bounded === '' ? fallback : bounded;
}

/**
 * Intersects the operator allowlist with the upstream /models payload.
 * Returns entries in allowlist order. A malformed payload yields null
 * (callers treat it as an unavailable registry, never as "all allowed").
 */
export function buildRegistry(payload: unknown, allowlist: string[], allFree = false): ModelEntry[] | null {
  if (!isObject(payload) || !Array.isArray(payload.data)) return null;
  const byId = new Map<string, Record<string, unknown>>();
  for (const item of payload.data) {
    if (isObject(item) && typeof item.id === 'string' && !byId.has(item.id)) byId.set(item.id, item);
  }
  const usable = (id: string, model: Record<string, unknown> | undefined): model is Record<string, unknown> =>
    model !== undefined &&
    isFreeModelId(id) &&
    hasTextOnlyCapability(model.architecture) &&
    isZeroPricing(model.pricing);
  const entry = (id: string, model: Record<string, unknown>): ModelEntry => ({
    id,
    label: sanitizeLabel(model.name, id),
    provider_id: 'openrouter',
    input_modalities: acceptsImages(model.architecture) ? ['text', 'image'] : ['text'],
    free: true,
  });
  const entries: ModelEntry[] = [];
  for (const id of allowlist) {
    const model = byId.get(id);
    if (usable(id, model)) entries.push(entry(id, model));
  }
  if (allFree) {
    // T158: the rest of the live `:free` models, by label, never the free router unless listed by name.
    const listed = new Set(entries.map((e) => e.id));
    const extra = [...byId.entries()]
      .filter(([id, model]) => id !== FREE_ROUTER_ID && !listed.has(id) && usable(id, model))
      .map(([id, model]) => entry(id, model))
      .sort((a, b) => a.label.localeCompare(b.label, 'en') || a.id.localeCompare(b.id, 'en'))
      .slice(0, LIMITS.autoFreeModelsMax);
    entries.push(...extra);
  }
  return entries;
}

export interface RegistrySnapshot {
  models: ModelEntry[];
  fetchedAt: number;
  /** Approvable paid models from the same payload (ADR10); absent in older test fixtures. */
  paidPrices?: ReadonlyMap<string, PaidRegistryEntry>;
}

/** True when the snapshot is fresh (<= 5 minutes) and lists the model. */
export function isModelAllowed(snapshot: RegistrySnapshot | null, modelId: string, now: number): boolean {
  if (!snapshot || now - snapshot.fetchedAt > LIMITS.modelRegistryCacheMs || now < snapshot.fetchedAt)
    return false;
  return snapshot.models.some((m) => m.id === modelId);
}

/** As isModelAllowed, and the registry lists image input for the model at zero price. */
export function isImageModelAllowed(
  snapshot: RegistrySnapshot | null,
  modelId: string,
  now: number,
): boolean {
  return (
    isModelAllowed(snapshot, modelId, now) &&
    Boolean(snapshot?.models.some((m) => m.id === modelId && m.input_modalities.includes('image')))
  );
}
