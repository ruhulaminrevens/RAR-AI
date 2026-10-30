import type { ModelList } from '../../../shared/contracts/models';
import { json } from '../http';
import type { RouteHandler } from './router';

/** GET /api/v1/models -> only the verified-free registry subset; registry failure -> 503 MODEL_UNAVAILABLE. */
export const getModels: RouteHandler = async ({ env, registry, now }) => {
  const snapshot = await registry.get(env, now());
  const body: ModelList = { models: snapshot.models, checked_at: snapshot.fetchedAt };
  return json(body);
};
