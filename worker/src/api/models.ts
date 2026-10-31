import type { ModelEntry, ModelList } from '../../../shared/contracts/models';
import { ApiError } from '../errors';
import { json } from '../http';
import { geminiModels } from '../services/providers/gemini';
import { groqModels } from '../services/providers/groq';
import type { RouteHandler } from './router';

/**
 * GET /api/v1/models -> the verified-free OpenRouter registry subset followed by
 * any configured Gemini free-tier models. Either source may be unavailable on
 * its own; a failed OpenRouter registry with no Gemini models is 503 MODEL_UNAVAILABLE.
 */
export const getModels: RouteHandler = async ({ env, registry, now }) => {
  let openrouter: ModelEntry[] = [];
  let checkedAt = now();
  let registryFailed = false;
  try {
    const snapshot = await registry.get(env, now());
    openrouter = snapshot.models;
    checkedAt = snapshot.fetchedAt;
  } catch {
    // Gemini may still be available on its own.
    registryFailed = true;
  }
  const models = [...openrouter, ...geminiModels(env), ...groqModels(env)];
  if (registryFailed && models.length === 0) throw new ApiError('MODEL_UNAVAILABLE');
  const body: ModelList = { models, checked_at: checkedAt };
  return json(body);
};
