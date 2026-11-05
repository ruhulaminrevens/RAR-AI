import type { UsageDto } from '../../../shared/contracts/usage';
import { json } from '../http';
import { dayAttempts, pruneUsage } from '../repositories/usage';
import { geminiModels } from '../services/providers/gemini';
import { groqModels } from '../services/providers/groq';
import { personDailyLimit, utcDayLabel } from '../services/quota';
import type { RouteHandler } from './router';

/** GET /api/v1/usage -> app-local attempt estimates per enabled provider (not provider quota). */
export const getUsage: RouteHandler = async (ctx) => {
  const { env, ownerId, now } = ctx;
  const t = now();
  // The signed-in person's own caps (a member's are bounded by the owner-set share).
  const limit = (provider: string) => personDailyLimit(env, provider, ctx);
  await pruneUsage(env.DB, ownerId, t);
  const openrouter = await dayAttempts(env.DB, ownerId, t, 'openrouter');
  const providers: UsageDto['providers'] = [
    { provider_id: 'openrouter', attempts: openrouter, local_limit: limit('openrouter') },
  ];
  if (geminiModels(env).length > 0) {
    providers.push({
      provider_id: 'gemini',
      attempts: await dayAttempts(env.DB, ownerId, t, 'gemini'),
      local_limit: limit('gemini'),
    });
  }
  if (groqModels(env).length > 0) {
    providers.push({
      provider_id: 'groq',
      attempts: await dayAttempts(env.DB, ownerId, t, 'groq'),
      local_limit: limit('groq'),
    });
  }
  const usage: UsageDto = {
    utc_day: utcDayLabel(t),
    attempts: openrouter,
    local_limit: limit('openrouter'),
    provider_limit_known: false,
    providers,
  };
  return json(usage);
};
