import { cloudflareModels } from '../services/providers/cloudflare';
import type { UsageDto } from '../../../shared/contracts/usage';
import { json } from '../http';
import { readAllowance } from '../repositories/allowance';
import { pruneUsage } from '../repositories/usage';
import { geminiModels } from '../services/providers/gemini';
import { groqModels } from '../services/providers/groq';
import { utcDayLabel } from '../services/quota';
import type { RouteHandler } from './router';

/**
 * GET /api/v1/usage -> app-local attempt estimates per enabled provider (not
 * provider quota) for the signed-in person. local_limit already accounts for the
 * account pool, a member's share and the owner's remainder (T90).
 */
export const getUsage: RouteHandler = async ({ env, ownerId, now }) => {
  const t = now();
  await pruneUsage(env.DB, ownerId, t);
  const allowance = await readAllowance(env.DB, env, ownerId, t);
  const entry = (provider_id: 'openrouter' | 'gemini' | 'groq' | 'cloudflare') => {
    const { used, remaining } = allowance.providers[provider_id];
    return { provider_id, attempts: used, local_limit: used + remaining };
  };
  const providers: UsageDto['providers'] = [entry('openrouter')];
  if (geminiModels(env).length > 0) providers.push(entry('gemini'));
  if (groqModels(env).length > 0) providers.push(entry('groq'));
  if (cloudflareModels(env).length > 0) providers.push(entry('cloudflare'));
  const openrouter = providers[0] ?? entry('openrouter');
  const usage: UsageDto = {
    utc_day: utcDayLabel(t),
    attempts: openrouter.attempts,
    local_limit: openrouter.local_limit,
    provider_limit_known: false,
    providers,
    share: allowance.share,
  };
  return json(usage);
};
