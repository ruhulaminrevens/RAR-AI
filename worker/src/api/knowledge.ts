import type { KnowledgeSaveResult } from '../../../shared/contracts/knowledge';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { json } from '../http';
import { deleteKnowledge, listKnowledge, saveKnowledge } from '../repositories/knowledge';
import { parseKnowledgeSave } from '../validation/knowledge';
import { isUuid } from '../validation/text';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/** GET /api/v1/knowledge -> the person's own notes by title, with usage. */
export const getKnowledge: RouteHandler = async ({ env, ownerId }) =>
  json(await listKnowledge(env.DB, ownerId));

/** POST /api/v1/knowledge {notes: [{title, body}]} -> {saved}; an existing title is replaced. */
export const postKnowledge: RouteHandler = async ({ request, env, ownerId, now }) => {
  const parsed = parseKnowledgeSave(await readJsonBody(request, LIMITS.knowledgeBodyMaxBytes));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const body: KnowledgeSaveResult = { saved: await saveKnowledge(env.DB, ownerId, parsed.value, now()) };
  return json(body);
};

/** DELETE /api/v1/knowledge/:id -> {deleted: true}. */
export const removeKnowledge: RouteHandler = async ({ env, ownerId, params }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  await deleteKnowledge(env.DB, ownerId, params.id);
  return json({ deleted: true });
};
