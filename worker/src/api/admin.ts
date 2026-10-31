/**
 * Owner-only admin key API (docs/04_TRD.md ADR10 Key vault, T84). Keys are
 * write-only: responses carry the last four characters and provider limits,
 * never the key, ciphertext or IV. Bodies and keys are never logged.
 */
import type { PaidProviderId, ProviderKeyList } from '../../../shared/contracts/admin';
import { ApiError } from '../errors';
import { json } from '../http';
import {
  deleteProviderKey,
  existingKeyRecord,
  listProviderKeys,
  saveProviderKey,
} from '../repositories/providerKeys';
import { additionalData, encryptSecret, importKek } from '../services/keyVault';
import { checkOpenRouterKey, isOpenRouterKeyShape } from '../services/providers/openrouterKey';
import { hasOnlyKeys, isPlainObject, isRevision } from '../validation/common';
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
