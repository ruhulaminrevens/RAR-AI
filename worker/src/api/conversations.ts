import type { ConversationDetail, ConversationPage, Turn } from '../../../shared/contracts/conversations';
import { ApiError } from '../errors';
import { json } from '../http';
import {
  createConversation,
  deleteConversation,
  listConversations,
  readConversationPage,
  renameConversation,
} from '../repositories/conversations';
import {
  likeContains,
  listCursor,
  parseCreateConversation,
  parseDelete,
  parseListQuery,
  parseRename,
  parseTurnPageQuery,
  turnCursor,
} from '../validation/conversations';
import { isUuid } from '../validation/text';
import { readJsonBody } from './guards';
import { billingOf } from '../repositories/turnBilling';
import type { RouteHandler } from './router';

/** POST /api/v1/conversations -> 201 new, 200 existing owned ID. */
export const postConversation: RouteHandler = async ({ request, env, ownerId, now }) => {
  const parsed = parseCreateConversation(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const outcome = await createConversation(env.DB, ownerId, parsed.value, now());
  return json(outcome.conversation, outcome.created ? 201 : 200);
};

/** GET /api/v1/conversations?query&limit&cursor -> {items, next_cursor}. */
export const getConversations: RouteHandler = async ({ request, env, ownerId }) => {
  const parsed = parseListQuery(new URL(request.url).searchParams);
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const { query, limit, after } = parsed.value;
  const rows = await listConversations(env.DB, ownerId, {
    pattern: query === '' ? null : likeContains(query),
    limit,
    after,
  });
  const items = rows.slice(0, limit);
  const last = items[items.length - 1];
  const page: ConversationPage = {
    items,
    next_cursor: rows.length > limit && last ? listCursor(query, last.updated_at, last.id) : null,
  };
  return json(page);
};

/** GET /api/v1/conversations/:id?cursor&limit -> latest turns in display order; cursor walks older. */
export const getConversation: RouteHandler = async ({ request, env, ownerId, params }) => {
  const id = params.id;
  if (!isUuid(id)) throw new ApiError('NOT_FOUND');
  const parsed = parseTurnPageQuery(new URL(request.url).searchParams, id);
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const result = await readConversationPage(env.DB, ownerId, id, parsed.value);
  if (!result) throw new ApiError('NOT_FOUND');
  const pageDesc = result.turnsDesc.slice(0, parsed.value.limit);
  const oldest = pageDesc[pageDesc.length - 1];
  const turns: Turn[] = pageDesc.reverse().map((t) => {
    const attachments = result.attachments.get(t.id);
    return {
      id: t.id,
      conversation_id: t.conversation_id,
      input_text: t.input_text,
      output_text: t.output_text,
      requested_model: t.requested_model,
      provider_id: t.provider_id,
      actual_model: t.actual_model,
      status: t.status,
      error_code: t.error_code,
      created_at: t.created_at,
      finished_at: t.finished_at,
      retry_of: t.retry_of,
      ...(attachments ? { attachments } : {}),
      ...billingOf(t),
    };
  });
  const detail: ConversationDetail = {
    conversation: result.conversation,
    turns,
    next_cursor:
      result.turnsDesc.length > parsed.value.limit && oldest ? turnCursor(id, oldest.ordinal) : null,
  };
  return json(detail);
};

/** PATCH /api/v1/conversations/:id {title, expected_revision} -> summary with revision + 1. */
export const patchConversation: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const id = params.id;
  if (!isUuid(id)) throw new ApiError('NOT_FOUND');
  const parsed = parseRename(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  return json(await renameConversation(env.DB, ownerId, id, parsed.value, now()));
};

/** DELETE /api/v1/conversations/:id {expected_revision} -> {deleted:true}; 409 BUSY while generating. */
export const removeConversation: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const id = params.id;
  if (!isUuid(id)) throw new ApiError('NOT_FOUND');
  const parsed = parseDelete(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  await deleteConversation(env.DB, ownerId, id, parsed.value.expectedRevision, now());
  return json({ deleted: true });
};
