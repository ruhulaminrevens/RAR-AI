import type { UsageDto } from '../../../shared/contracts/usage';
import { json } from '../http';
import { dayAttempts, pruneUsage } from '../repositories/usage';
import { dailyLimit, utcDayLabel } from '../services/quota';
import type { RouteHandler } from './router';

/** GET /api/v1/usage -> {utc_day, attempts, local_limit, provider_limit_known:false}. */
export const getUsage: RouteHandler = async ({ env, ownerId, now }) => {
  const t = now();
  await pruneUsage(env.DB, ownerId, t);
  const usage: UsageDto = {
    utc_day: utcDayLabel(t),
    attempts: await dayAttempts(env.DB, ownerId, t),
    local_limit: dailyLimit(env.DAILY_ATTEMPT_LIMIT),
    provider_limit_known: false,
  };
  return json(usage);
};
