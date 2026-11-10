import { cloudflareModels } from '../services/providers/cloudflare';
import type { ModelEntry, ModelList } from '../../../shared/contracts/models';
import { ApiError } from '../errors';
import { json } from '../http';
import { geminiModels } from '../services/providers/gemini';
import { groqModels } from '../services/providers/groq';
import { agentRegistry, findAgentModel } from '../services/providers/agentRegistry';
import type { RegistrySnapshot } from '../services/providers/model-policy';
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
  let snapshot: RegistrySnapshot | null = null;
  try {
    snapshot = await registry.get(env, now());
    openrouter = snapshot.models;
    checkedAt = snapshot.fetchedAt;
  } catch {
    // Gemini may still be available on its own.
    registryFailed = true;
  }
  const agent = agentRegistry(env, snapshot, now());
  const models = [...openrouter, ...geminiModels(env), ...groqModels(env), ...cloudflareModels(env)].map(
    (m) => ({
      ...m,
      modes: findAgentModel(agent, m.provider_id, m.id)
        ? (['chat', 'agent'] as ('chat' | 'agent')[])
        : (['chat'] as ('chat' | 'agent')[]),
    }),
  );
  if (registryFailed && models.length === 0) throw new ApiError('MODEL_UNAVAILABLE');
  const body: ModelList = { models, checked_at: checkedAt };
  return json(body);
};
