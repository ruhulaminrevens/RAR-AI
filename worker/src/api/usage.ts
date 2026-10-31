import type { UsageDto } from '../../../shared/contracts/usage';
import { json } from '../http';
import { dayAttempts, pruneUsage } from '../repositories/usage';
import { geminiModels } from '../services/providers/gemini';
import { groqModels } from '../services/providers/groq';
import { dailyLimit, geminiDailyLimit, groqDailyLimit, utcDayLabel } from '../services/quota';
import type { RouteHandler } from './router';

/** GET /api/v1/usage -> app-local attempt estimates per enabled provider (not provider quota). */
export const getUsage: RouteHandler = async ({ env, ownerId, now }) => {
  const t = now();
  await pruneUsage(env.DB, ownerId, t);
  const openrouter = await dayAttempts(env.DB, ownerId, t, 'openrouter');
  const providers: UsageDto['providers'] = [
    { provider_id: 'openrouter', attempts: openrouter, local_limit: dailyLimit(env.DAILY_ATTEMPT_LIMIT) },
  ];
  if (geminiModels(env).length > 0) {
    providers.push({
      provider_id: 'gemini',
      attempts: await dayAttempts(env.DB, ownerId, t, 'gemini'),
      local_limit: geminiDailyLimit(env.GEMINI_DAILY_LIMIT),
    });
  }
  if (groqModels(env).length > 0) {
    providers.push({
      provider_id: 'groq',
      attempts: await dayAttempts(env.DB, ownerId, t, 'groq'),
      local_limit: groqDailyLimit(env.GROQ_DAILY_LIMIT),
    });
  }
  const usage: UsageDto = {
    utc_day: utcDayLabel(t),
    attempts: openrouter,
    local_limit: dailyLimit(env.DAILY_ATTEMPT_LIMIT),
    provider_limit_known: false,
    providers,
  };
  return json(usage);
};
