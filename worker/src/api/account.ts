/**
 * Owner-only account settings (docs/04_TRD.md ADR11, T90): the free pool for
 * everyone together and the account concurrency cap. The router rejects members.
 */
import type { AccountSettingsPatch } from '../../../shared/contracts/admin';
import { ApiError } from '../errors';
import { json } from '../http';
import { readAccountSettings, updateAccountSettings } from '../repositories/accountSettings';
import { dailyLimit } from '../services/quota';
import { hasOnlyKeys, isPlainObject, isRevision } from '../validation/common';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

const MAX_CONCURRENT = 3;

function isIntIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= min && value <= max;
}

/** GET /api/v1/admin/account-settings. */
export const getAccountSettings: RouteHandler = async ({ env }) =>
  json(await readAccountSettings(env.DB, dailyLimit(env.DAILY_ATTEMPT_LIMIT)));

/** PATCH /api/v1/admin/account-settings {free_daily_pool?, max_concurrent_generations?, expected_revision}. */
export const patchAccountSettings: RouteHandler = async ({ request, env, now }) => {
  const poolMax = dailyLimit(env.DAILY_ATTEMPT_LIMIT);
  const body = await readJsonBody(request);
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['free_daily_pool', 'max_concurrent_generations', 'expected_revision']) ||
    !isRevision(body.expected_revision) ||
    (body.free_daily_pool === undefined && body.max_concurrent_generations === undefined)
  ) {
    throw new ApiError('VALIDATION');
  }
  const patch: AccountSettingsPatch = { expected_revision: body.expected_revision };
  if (body.free_daily_pool !== undefined) {
    // Never above the verified provider ceiling configured for this deployment.
    if (!isIntIn(body.free_daily_pool, 1, poolMax)) throw new ApiError('VALIDATION');
    patch.free_daily_pool = body.free_daily_pool;
  }
  if (body.max_concurrent_generations !== undefined) {
    if (!isIntIn(body.max_concurrent_generations, 1, MAX_CONCURRENT)) throw new ApiError('VALIDATION');
    patch.max_concurrent_generations = body.max_concurrent_generations;
  }
  return json(await updateAccountSettings(env.DB, patch, poolMax, now()));
};
