/**
 * Owner-only admin key API (docs/04_TRD.md ADR10 Key vault, T84). Keys are
 * write-only: responses carry the last four characters and provider limits,
 * never the key, ciphertext or IV. Bodies and keys are never logged.
 */
import type {
  ApprovedPaidModelDto,
  PaidBlocker,
  PaidModelList,
  PaidPolicyDto,
  PaidProviderId,
  ProviderKeyList,
} from '../../../shared/contracts/admin';
import { ApiError } from '../errors';
import { json } from '../http';
import {
  deleteProviderKey,
  existingKeyRecord,
  listProviderKeys,
  readKeyMaterial,
  saveProviderKey,
  updateKeyLimits,
} from '../repositories/providerKeys';
import { additionalData, decryptSecret, encryptSecret, importKek } from '../services/keyVault';
import { checkOpenRouterKey, isOpenRouterKeyShape } from '../services/providers/openrouterKey';
import {
  hasProviderKey,
  readPaidPolicy,
  readPaidUsage,
  writePaidPolicy,
  type PaidPolicy,
} from '../repositories/paidPolicy';
import {
  isFamily,
  isPaidModelId,
  MAX_APPROVED_MODELS,
  MAX_PROVIDER_CAP_FAMILIES,
  MAX_DAILY_PAID_CALLS,
  MAX_MONTHLY_BUDGET_MICRO_USD,
  paidShortlist,
  type PaidRegistryEntry,
} from '../services/paid/pricing';
import { hasOnlyKeys, isOneOf, isPlainObject, isRevision } from '../validation/common';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

const PROVIDERS: readonly PaidProviderId[] = ['openrouter'];

function providerParam(value: string | undefined): PaidProviderId {
  if (!value || !(PROVIDERS as readonly string[]).includes(value)) throw new ApiError('NOT_FOUND');
  return value as PaidProviderId;
}

async function vaultReady(secret: string | undefined): Promise<boolean> {
  try {
    await importKek(secret);
    return true;
  } catch {
    return false;
  }
}

/** GET /api/v1/admin/provider-keys -> {keys, vault_ready}. */
export const getProviderKeys: RouteHandler = async ({ env, ownerId }) => {
  const body: ProviderKeyList = {
    keys: await listProviderKeys(env.DB, ownerId),
    vault_ready: await vaultReady(env.KEY_ENCRYPTION_KEY),
  };
  return json(body);
};

/**
 * PUT /api/v1/admin/provider-keys/:provider {key, expected_revision}. Order:
 * vault first (fail closed before contacting the provider), then the provider's
 * key check, then encrypt and store. Nothing is stored on any failure.
 */
export const putProviderKey: RouteHandler = async ({ request, env, ownerId, params, upstream, now }) => {
  const provider = providerParam(params.provider);
  const body = await readJsonBody(request);
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['key', 'expected_revision']))
    throw new ApiError('VALIDATION');
  const { key, expected_revision } = body;
  if (typeof key !== 'string' || !isRevision(expected_revision)) throw new ApiError('VALIDATION');
  const trimmed = key.trim();
  if (!isOpenRouterKeyShape(trimmed)) throw new ApiError('KEY_INVALID');

  const kek = await importKek(env.KEY_ENCRYPTION_KEY);
  const existing = await existingKeyRecord(env.DB, ownerId, provider);
  // A create must find no record (expected_revision 0); a replace must name the current revision.
  const current = existing ? existing.revision : 0;
  if ((existing === null && expected_revision !== 0) || expected_revision !== current) {
    throw new ApiError('REVISION_CONFLICT');
  }
  const limits = await checkOpenRouterKey(upstream, trimmed);
  const id = existing?.id ?? crypto.randomUUID();
  const sealed = await encryptSecret(kek, trimmed, additionalData(ownerId, provider, id));
  const saved = await saveProviderKey(
    env.DB,
    ownerId,
    provider,
    {
      id,
      ciphertext: sealed.ciphertext,
      iv: sealed.iv,
      last4: trimmed.slice(-4),
      limitMicroUsd: limits.limitMicroUsd,
      remainingMicroUsd: limits.remainingMicroUsd,
      reset: limits.reset,
    },
    existing ? { create: false, expectedRevision: expected_revision } : { create: true },
    now(),
  );
  return json(saved, existing ? 200 : 201);
};

/** DELETE /api/v1/admin/provider-keys/:provider {expected_revision} -> {deleted: true}. */
export const removeProviderKey: RouteHandler = async ({ request, env, ownerId, params }) => {
  const provider = providerParam(params.provider);
  const body = await readJsonBody(request);
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['expected_revision']) ||
    !isRevision(body.expected_revision)
  ) {
    throw new ApiError('VALIDATION');
  }
  await deleteProviderKey(env.DB, ownerId, provider, body.expected_revision);
  return json({ deleted: true });
};

const PAID_MODES = ['off', 'ask', 'auto'] as const;
const POLICY_KEYS = [
  'mode',
  'monthly_budget_micro_usd',
  'daily_paid_call_cap',
  'approved_models',
  'expected_revision',
  'provider_caps',
] as const;

/** Everything that keeps paid answers from being sent, in a stable order for the panel. */
export async function paidBlockers(
  env: { DB: D1Database; KEY_ENCRYPTION_KEY?: string },
  ownerId: string,
  policy: PaidPolicy,
): Promise<PaidBlocker[]> {
  const blockers: PaidBlocker[] = [];
  if (policy.mode === 'off') blockers.push('mode_off');
  if (!(await hasProviderKey(env.DB, ownerId, 'openrouter'))) blockers.push('no_key');
  if (!(await vaultReady(env.KEY_ENCRYPTION_KEY))) blockers.push('vault');
  if (policy.approved.length === 0) blockers.push('no_model');
  if (policy.monthlyBudget <= 0) blockers.push('no_budget');
  if (policy.dailyCap <= 0) blockers.push('no_daily_cap');
  return blockers;
}

async function policyDto(
  env: { DB: D1Database; KEY_ENCRYPTION_KEY?: string },
  ownerId: string,
  policy: PaidPolicy,
  now: number,
): Promise<PaidPolicyDto> {
  const blockers = await paidBlockers(env, ownerId, policy);
  return {
    mode: policy.mode,
    monthly_budget_micro_usd: policy.monthlyBudget,
    daily_paid_call_cap: policy.dailyCap,
    approved_models: policy.approved,
    provider_caps: policy.providerCaps,
    usage: await readPaidUsage(env.DB, ownerId, now),
    ready: blockers.length === 0,
    blockers,
    updated_at: policy.updatedAt,
    revision: policy.revision,
  };
}

/** GET /api/v1/admin/paid-policy -> PaidPolicyDto (defaults when never saved: mode off, revision 0). */
export const getPaidPolicy: RouteHandler = async ({ env, ownerId, now }) => {
  const t = now();
  return json(await policyDto(env, ownerId, await readPaidPolicy(env.DB, ownerId), t));
};

/**
 * PATCH /api/v1/admin/paid-policy. Strict fields; at least one change besides
 * expected_revision. approved_models is the full ordered list of model IDs
 * (owner preference order). An already-approved model keeps its approval price
 * snapshot; a newly added one must be listed now as an approvable paid model
 * (text in/out, only prompt and completion priced, no overrides) and its current
 * prices become its snapshot. Unknown or unapprovable models: MODEL_UNAVAILABLE.
 */
export const patchPaidPolicy: RouteHandler = async ({ request, env, ownerId, registry, now }) => {
  const body = await readJsonBody(request);
  if (!isPlainObject(body) || !hasOnlyKeys(body, POLICY_KEYS) || !isRevision(body.expected_revision)) {
    throw new ApiError('VALIDATION');
  }
  if (Object.keys(body).length < 2) throw new ApiError('VALIDATION');
  const {
    mode,
    monthly_budget_micro_usd: budget,
    daily_paid_call_cap: cap,
    approved_models: models,
    provider_caps: caps,
  } = body;
  if (
    caps !== undefined &&
    (!isPlainObject(caps) ||
      Object.keys(caps).length > MAX_PROVIDER_CAP_FAMILIES ||
      !Object.entries(caps).every(
        ([family, n]) =>
          isFamily(family) &&
          typeof n === 'number' &&
          Number.isSafeInteger(n) &&
          n >= 0 &&
          n <= MAX_MONTHLY_BUDGET_MICRO_USD,
      ))
  ) {
    throw new ApiError('VALIDATION');
  }
  if (mode !== undefined && !isOneOf(mode, PAID_MODES)) throw new ApiError('VALIDATION');
  if (
    budget !== undefined &&
    (typeof budget !== 'number' ||
      !Number.isSafeInteger(budget) ||
      budget < 0 ||
      budget > MAX_MONTHLY_BUDGET_MICRO_USD)
  ) {
    throw new ApiError('VALIDATION');
  }
  if (
    cap !== undefined &&
    (typeof cap !== 'number' || !Number.isSafeInteger(cap) || cap < 0 || cap > MAX_DAILY_PAID_CALLS)
  ) {
    throw new ApiError('VALIDATION');
  }
  if (
    models !== undefined &&
    (!Array.isArray(models) ||
      models.length > MAX_APPROVED_MODELS ||
      !models.every(isPaidModelId) ||
      new Set(models).size !== models.length)
  ) {
    throw new ApiError('VALIDATION');
  }

  const t = now();
  const current = await readPaidPolicy(env.DB, ownerId);
  if (body.expected_revision !== current.revision) throw new ApiError('REVISION_CONFLICT');

  let approved: ApprovedPaidModelDto[] = current.approved;
  if (models !== undefined) {
    const ids = models as string[];
    const kept = new Map(current.approved.map((m) => [m.model_id, m]));
    const fresh = ids.filter((id) => !kept.has(id));
    const prices = fresh.length > 0 ? (await registry.get(env, t)).paidPrices : undefined;
    // T158: a new approval must be on the current short list; earlier approvals stay as they are.
    const offered = new Set(paidShortlist(prices?.values() ?? []).map((m) => m.id));
    approved = ids.map((id) => {
      const existing = kept.get(id);
      if (existing) return existing;
      const price = prices?.get(id);
      if (!price) throw new ApiError('MODEL_UNAVAILABLE');
      if (!offered.has(id)) throw new ApiError('VALIDATION');
      return {
        provider_id: 'openrouter' as const,
        model_id: id,
        prompt_price: price.prompt,
        completion_price: price.completion,
        approved_at: t,
      };
    });
  }

  const saved = await writePaidPolicy(
    env.DB,
    ownerId,
    {
      mode: (mode as PaidPolicy['mode'] | undefined) ?? current.mode,
      monthlyBudget: (budget as number | undefined) ?? current.monthlyBudget,
      dailyCap: (cap as number | undefined) ?? current.dailyCap,
      approved,
      providerCaps: (caps as Record<string, number> | undefined) ?? current.providerCaps,
    },
    body.expected_revision,
    current.exists,
    t,
  );
  return json(await policyDto(env, ownerId, saved, t));
};

/**
 * GET /api/v1/admin/paid-models -> the approvable paid models (text in/out, only
 * prompt and completion priced, no overrides) from the live registry snapshot,
 * so the owner can choose which to approve (T86 PaidModelList). T158: only the short list
 * (paidShortlist, newest and cheapest per well-known maker, at most 15) plus already approved models.
 * Read-only; no registry = MODEL_UNAVAILABLE.
 */
export const getPaidModels: RouteHandler = async ({ env, ownerId, registry, now }) => {
  const t = now();
  const snapshot = await registry.get(env, t);
  const all = snapshot.paidPrices ?? new Map<string, PaidRegistryEntry>();
  // T158: the short list (at most 15), plus any model already approved so it stays visible and checked.
  const shortlist = paidShortlist(all.values());
  const approved = (await readPaidPolicy(env.DB, ownerId)).approved
    .map((m) => all.get(m.model_id))
    .filter((m): m is PaidRegistryEntry => m !== undefined && !shortlist.some((s) => s.id === m.id));
  const models = [...approved, ...shortlist].map((m) => ({
    model_id: m.id,
    label: m.label,
    prompt_price: m.prompt,
    completion_price: m.completion,
  }));
  const body: PaidModelList = { models, checked_at: snapshot.fetchedAt };
  return json(body);
};

/**
 * POST /api/v1/admin/provider-keys/:provider/refresh {} -> ProviderKeyDto (T87).
 * Re-reads the provider-side limit, remaining credit and reset period for the
 * saved key (decrypted for this one call) and stores them; nothing else changes.
 * No key: NOT_FOUND. Vault missing: PAID_UNAVAILABLE. Key revoked at the
 * provider: KEY_INVALID (the saved key stays until the owner replaces or deletes it).
 */
export const refreshProviderKey: RouteHandler = async ({ request, env, ownerId, params, upstream, now }) => {
  const provider = providerParam(params.provider);
  const body = await readJsonBody(request);
  if (!isPlainObject(body) || Object.keys(body).length > 0) throw new ApiError('VALIDATION');
  const kek = await importKek(env.KEY_ENCRYPTION_KEY);
  const material = await readKeyMaterial(env.DB, ownerId, provider);
  if (!material) throw new ApiError('NOT_FOUND');
  const key = await decryptSecret(
    kek,
    material.ciphertext,
    material.iv,
    additionalData(ownerId, provider, material.id),
  );
  const limits = await checkOpenRouterKey(upstream, key);
  return json(await updateKeyLimits(env.DB, ownerId, provider, material.id, limits, now()));
};
