import type { TurnStatusDto } from '../../../shared/contracts/turns';
import { ApiError } from '../errors';
import { json } from '../http';
import { cancelTurn, lookupReplay, reserveTurn, turnStatus, type TurnState } from '../repositories/turns';
import { createSseStream, runGeneration } from '../services/generation';
import { isGeminiModelAllowed } from '../services/providers/gemini';
import { isGroqModelAllowed } from '../services/providers/groq';
import { isModelAllowed } from '../services/providers/model-policy';
import { providerDailyLimit } from '../services/quota';
import { ATTACHMENT_TEXT_MIMES, LIMITS } from '../../../shared/limits';
import { turnInputChars } from '../validation/attachments';
import { isOneOf, isPlainObject } from '../validation/common';
import { isUuid } from '../validation/text';
import { parseTurnRequest } from '../validation/turns';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/** Prompt plus extracted attachment text (32,000 code points; JSON escaping can multiply bytes). */
const TURN_BODY_MAX_BYTES = LIMITS.turnBodyMaxBytes;

/**
 * Specific reasons before strict parsing: too many or too large attachments
 * (413) and unsupported kinds or types (422). Anything else malformed is 400.
 */
function precheckAttachments(body: unknown): void {
  if (!isPlainObject(body) || !Array.isArray(body.attachments)) return;
  const list: unknown[] = body.attachments;
  if (list.length > LIMITS.attachmentsPerTurn) throw new ApiError('ATTACHMENT_TOO_LARGE');
  for (const item of list) {
    if (!isPlainObject(item)) return;
    if (item.kind !== 'text' || !isOneOf(item.mime, ATTACHMENT_TEXT_MIMES)) {
      throw new ApiError('ATTACHMENT_UNSUPPORTED');
    }
    if (typeof item.bytes === 'number' && item.bytes > LIMITS.attachmentFileMaxBytes) {
      throw new ApiError('ATTACHMENT_TOO_LARGE');
    }
  }
}

function statusDto(state: TurnState): TurnStatusDto {
  return { turn: state.turn, conversation_revision: state.conversationRevision };
}

/**
 * POST /api/v1/conversations/:id/turns. Errors before acceptance are HTTP JSON;
 * after acceptance they are SSE `error` events. A duplicate identical request_id
 * returns the stored turn as JSON and never calls the provider again.
 */
export const postTurn: RouteHandler = async (ctx) => {
  const { request, env, ownerId, params, now } = ctx;
  const conversationId = params.id;
  if (!isUuid(conversationId)) throw new ApiError('NOT_FOUND');
  const body = await readJsonBody(request, TURN_BODY_MAX_BYTES);
  precheckAttachments(body);
  const parsed = parseTurnRequest(body);
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const turnReq = parsed.value;
  // Revision5 per-turn budget: prompt plus attachment text, refused before any acceptance or quota.
  if (turnInputChars(turnReq.text, turnReq.attachments) > LIMITS.turnInputMaxChars) {
    throw new ApiError('CONTEXT_LIMIT');
  }

  const replay = await lookupReplay(env.DB, ownerId, conversationId, turnReq);
  if (replay) return json({ turn: replay.turn, conversation_revision: replay.conversationRevision });

  // Free-only policy: OpenRouter against a fresh (<= 5 min) registry snapshot;
  // Gemini and Groq against the operator's verified-free allowlists with their secret present.
  let apiKey: string;
  if (turnReq.providerId === 'gemini') {
    if (!env.GEMINI_API_KEY || !isGeminiModelAllowed(env, turnReq.modelId))
      throw new ApiError('MODEL_UNAVAILABLE');
    apiKey = env.GEMINI_API_KEY;
  } else if (turnReq.providerId === 'groq') {
    if (!env.GROQ_API_KEY || !isGroqModelAllowed(env, turnReq.modelId))
      throw new ApiError('MODEL_UNAVAILABLE');
    apiKey = env.GROQ_API_KEY;
  } else if (turnReq.providerId === 'openrouter' && env.OPENROUTER_API_KEY) {
    const snapshot = await ctx.registry.get(env, now());
    if (!isModelAllowed(snapshot, turnReq.modelId, now())) throw new ApiError('MODEL_UNAVAILABLE');
    apiKey = env.OPENROUTER_API_KEY;
  } else {
    throw new ApiError('MODEL_UNAVAILABLE');
  }

  const acceptance = await reserveTurn(env.DB, ownerId, conversationId, turnReq, {
    now: now(),
    dailyLimit: providerDailyLimit(env, turnReq.providerId),
  });
  if (acceptance.replay) {
    return json({ turn: acceptance.turn, conversation_revision: acceptance.conversationRevision });
  }

  const { readable, sink } = createSseStream();
  const generation = runGeneration({
    db: env.DB,
    apiKey,
    upstream: ctx.upstream,
    ownerId,
    conversationId,
    request: turnReq,
    acceptance,
    apiRequestId: ctx.requestId,
    sink,
    now,
  });
  // Finalization must complete even if the client disconnects mid-stream.
  ctx.waitUntil(generation);
  return new Response(readable, {
    status: 200,
    headers: { 'content-type': 'text/event-stream; charset=utf-8', 'cache-control': 'no-cache, no-store' },
  });
};

/** GET /api/v1/turns/:id -> {turn, conversation_revision} after stale-lease reconciliation. */
export const getTurn: RouteHandler = async ({ env, ownerId, params, now }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  return json(statusDto(await turnStatus(env.DB, ownerId, params.id, now())));
};

/** POST /api/v1/turns/:id/cancel {} -> winning state; idempotent for terminal turns. */
export const postCancel: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  const body = await readJsonBody(request);
  if (!isPlainObject(body) || Object.keys(body).length > 0) throw new ApiError('VALIDATION');
  return json(statusDto(await cancelTurn(env.DB, ownerId, params.id, now())));
};
