import { cloudflareModels } from '../services/providers/cloudflare';
import type { ModelEntry, ModelList, PaidModelEntry } from '../../../shared/contracts/models';
import { hasProviderKey, readPaidPolicy } from '../repositories/paidPolicy';
import { choosePaidModelById, paidConsidered } from '../services/paid/routing';
import type { Env } from '../env';
import { ApiError } from '../errors';
import { json } from '../http';
import { geminiModels } from '../services/providers/gemini';
import { groqModels } from '../services/providers/groq';
import { agentRegistry, findAgentModel } from '../services/providers/agentRegistry';
import type { RegistrySnapshot } from '../services/providers/model-policy';
import type { ModelRegistry } from '../services/providers/openrouter';
import type { RouteHandler } from './router';

/** Every verified-free model; a null snapshot means the OpenRouter registry failed and the others stand alone. */
export async function freeModels(
  env: Env,
  registry: ModelRegistry,
  now: number,
): Promise<{ free: ModelEntry[]; snapshot: RegistrySnapshot | null }> {
  let snapshot: RegistrySnapshot | null = null;
  try {
    snapshot = await registry.get(env, now);
  } catch {
    // Gemini, Groq and Workers AI may still be available on their own.
  }
  return {
    free: [...(snapshot?.models ?? []), ...geminiModels(env), ...groqModels(env), ...cloudflareModels(env)],
    snapshot,
  };
}

/**
 * GET /api/v1/models -> the verified-free OpenRouter registry subset followed by
 * any configured Gemini free-tier models. Either source may be unavailable on
 * its own; a failed OpenRouter registry with no Gemini models is 503 MODEL_UNAVAILABLE.
 */
export const getModels: RouteHandler = async (ctx) => {
  const { env, registry, now } = ctx;
  const { free, snapshot } = await freeModels(env, registry, now());
  const checkedAt = snapshot?.fetchedAt ?? now();
  const agent = agentRegistry(env, snapshot, now());
  const models = free.map((m) => ({
    ...m,
    modes: findAgentModel(agent, m.provider_id, m.id)
      ? (['chat', 'agent'] as ('chat' | 'agent')[])
      : (['chat'] as ('chat' | 'agent')[]),
  }));
  if (!snapshot && models.length === 0) throw new ApiError('MODEL_UNAVAILABLE');
  const paid = await paidModelsFor(ctx);
  const body: ModelList = {
    models,
    checked_at: checkedAt,
    ...(paid.length > 0 ? { paid_models: paid } : {}),
  };
  return json(body);
};

/**
 * T87c: the owner's approved paid models that could be sent right now (paid set up, key
 * stored, current price at or below the approval snapshot). Members get none.
 */
async function paidModelsFor(ctx: Parameters<RouteHandler>[0]): Promise<PaidModelEntry[]> {
  if (ctx.role !== 'owner') return [];
  try {
    const policy = await readPaidPolicy(ctx.env.DB, ctx.ownerId);
    if (!paidConsidered(policy, false)) return [];
    if (!(await hasProviderKey(ctx.env.DB, ctx.ownerId, 'openrouter'))) return [];
    const out: PaidModelEntry[] = [];
    for (const m of policy.approved) {
      try {
        const plan = await choosePaidModelById(ctx.env, ctx.registry, policy, m.model_id, ctx.now());
        out.push({
          id: m.model_id,
          label: m.model_id,
          provider_id: 'openrouter',
          estimate_micro_usd: plan.estimate,
        });
      } catch {
        // Price rose above the approval or the registry is down: not offered.
      }
    }
    return out;
  } catch {
    return [];
  }
}
