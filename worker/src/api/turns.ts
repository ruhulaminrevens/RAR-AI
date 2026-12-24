import type { TurnStatusDto } from '../../../shared/contracts/turns';
import { ApiError } from '../errors';
import { json } from '../http';
import { recordConfirmation, readPaidPolicy } from '../repositories/paidPolicy';
import {
  cancelTurn,
  lookupReplay,
  reservePaidSwitch,
  reserveTurn,
  turnStatus,
  type TurnState,
} from '../repositories/turns';
import {
  CONFIRMATION_TTL_MS,
  confirmationKey,
  issueConfirmation,
  readConfirmation,
  tokenHash,
} from '../services/paid/confirmation';
import {
  checkPaidHeadroom,
  choosePaidModel,
  choosePaidModelById,
  freeProviderStates,
  minuteCapReached,
  otherFreeAvailable,
  paidConsidered,
  providerCooling,
  unlockPaidKey,
  type PaidDispatch,
  type PaidPlan,
} from '../services/paid/routing';
import { createSseStream, runGeneration } from '../services/generation';
import { isGeminiImageModel, isGeminiModelAllowed } from '../services/providers/gemini';
import { isGroqModelAllowed } from '../services/providers/groq';
import { isImageModelAllowed, isModelAllowed } from '../services/providers/model-policy';
import { dailyLimit, providerDailyLimit } from '../services/quota';
import { ATTACHMENT_TEXT_MIMES, LIMITS } from '../../../shared/limits';
import { decodeJpegDataUrl, imageAttachment, turnInputChars } from '../validation/attachments';
import { isCloudflareModelAllowed } from '../services/providers/cloudflare';
import { isOneOf, isPlainObject } from '../validation/common';
import { isUuid } from '../validation/text';
import { parseTurnRequest, type TurnRequest } from '../validation/turns';
import { evaluateSecrets } from '../../../shared/router/secretGuard';
import { logEvent } from '../log';
import { readJsonBody, readJsonBodySized } from './guards';
import type { RouteContext, RouteHandler } from './router';

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Prompt plus extracted attachment text: 256 KiB (32,000 code points; JSON
 * escaping can multiply bytes). A turn with its one image may use 2.5 MiB.
 */
const TURN_BODY_MAX_BYTES = LIMITS.turnBodyMaxBytes;
const TURN_IMAGE_BODY_MAX_BYTES = LIMITS.turnImageBodyMaxBytes;

/**
 * Specific reasons before strict parsing: too many or too large attachments
 * (413) and unsupported kinds or types (422). Anything else malformed is 400.
 */
function precheckAttachments(body: unknown): void {
  if (!isPlainObject(body) || !Array.isArray(body.attachments)) return;
  const list: unknown[] = body.attachments;
  if (list.length > LIMITS.attachmentsPerTurn) throw new ApiError('ATTACHMENT_TOO_LARGE');
  if (list.filter((i) => isPlainObject(i) && i.kind === 'image').length > LIMITS.imagesPerTurn) {
    throw new ApiError('ATTACHMENT_TOO_LARGE');
  }
  for (const item of list) {
    if (!isPlainObject(item)) return;
    if (item.kind === 'image') {
      if (item.mime !== 'image/jpeg') throw new ApiError('ATTACHMENT_UNSUPPORTED');
      if (typeof item.bytes === 'number' && item.bytes > LIMITS.imageMaxBytes) {
        throw new ApiError('ATTACHMENT_TOO_LARGE');
      }
      continue;
    }
    if (item.kind !== 'text' || !isOneOf(item.mime, ATTACHMENT_TEXT_MIMES)) {
      throw new ApiError('ATTACHMENT_UNSUPPORTED');
    }
    if (typeof item.bytes === 'number' && item.bytes > LIMITS.attachmentFileMaxBytes) {
      throw new ApiError('ATTACHMENT_TOO_LARGE');
    }
  }
}

/**
 * Free-only policy: OpenRouter against a fresh (<= 5 min) registry snapshot;
 * Gemini and Groq against the operator's verified-free allowlists with their
 * secret present. An image goes only to a model verified free and image-capable
 * (R30); Groq models here are text-only. Returns the provider key or throws the
 * free error (MODEL_UNAVAILABLE).
 */
async function freeModelKey(
  ctx: RouteContext,
  providerId: TurnRequest['providerId'],
  modelId: string,
  hasImage: boolean,
  hasAttachments = hasImage,
): Promise<string> {
  const { env, now } = ctx;
  if (providerId === 'cloudflare') {
    // T96b: no attachments, so one call's context (and neurons) stays bounded.
    if (!env.WORKERS_AI_API_TOKEN || !isCloudflareModelAllowed(env, modelId) || hasAttachments)
      throw new ApiError('MODEL_UNAVAILABLE');
    return env.WORKERS_AI_API_TOKEN;
  }
  if (providerId === 'gemini') {
    if (!env.GEMINI_API_KEY || !isGeminiModelAllowed(env, modelId)) throw new ApiError('MODEL_UNAVAILABLE');
    if (hasImage && !isGeminiImageModel(env, modelId)) throw new ApiError('MODEL_UNAVAILABLE');
    return env.GEMINI_API_KEY;
  }
  if (providerId === 'groq') {
    if (!env.GROQ_API_KEY || !isGroqModelAllowed(env, modelId) || hasImage)
      throw new ApiError('MODEL_UNAVAILABLE');
    return env.GROQ_API_KEY;
  }
  if (providerId === 'openrouter' && env.OPENROUTER_API_KEY) {
    const snapshot = await ctx.registry.get(env, now());
    if (!isModelAllowed(snapshot, modelId, now())) throw new ApiError('MODEL_UNAVAILABLE');
    if (hasImage && !isImageModelAllowed(snapshot, modelId, now())) throw new ApiError('MODEL_UNAVAILABLE');
    return env.OPENROUTER_API_KEY;
  }
  throw new ApiError('MODEL_UNAVAILABLE');
}

/**
 * Ask mode (ADR10 step 4). Without a token: record a new single-use token and
 * answer 409 PAID_CONFIRMATION_REQUIRED with the model, estimate and budget
 * left; nothing is reserved or dispatched. With a token: it must verify and
 * match this request ID, conversation, expected revision, the model and
 * estimate the server chose now, and be unexpired; otherwise
 * PAID_CONFIRMATION_INVALID. Returns the token hash consumed by the acceptance batch.
 */
async function askConfirmation(
  ctx: RouteContext,
  conversationId: string,
  req: TurnRequest,
  plan: PaidPlan,
  budgetRemaining: number,
  now: number,
): Promise<string> {
  const key = await confirmationKey(ctx.env.KEY_ENCRYPTION_KEY);
  if (!req.paidConfirmation) {
    const expiresAt = now + CONFIRMATION_TTL_MS;
    const token = await issueConfirmation(key, {
      requestId: req.requestId,
      conversationId,
      revision: req.expectedRevision,
      modelId: plan.modelId,
      estimate: plan.estimate,
      expiresAt,
    });
    await recordConfirmation(ctx.env.DB, ctx.ownerId, await tokenHash(token), req.requestId, expiresAt, now);
    throw new ApiError('PAID_CONFIRMATION_REQUIRED', {
      model_id: plan.modelId,
      estimate_micro_usd: plan.estimate,
      budget_remaining: budgetRemaining,
      confirmation_token: token,
      expires_at: expiresAt,
    });
  }
  const claims = await readConfirmation(key, req.paidConfirmation);
  if (
    !claims ||
    claims.requestId !== req.requestId ||
    claims.conversationId !== conversationId ||
    claims.revision !== req.expectedRevision ||
    claims.modelId !== plan.modelId ||
    claims.estimate !== plan.estimate ||
    claims.expiresAt <= now
  ) {
    throw new ApiError('PAID_CONFIRMATION_INVALID');
  }
  return tokenHash(req.paidConfirmation);
}

/**
 * Auto-mode same-turn switch preparation, run only after a definitive free
 * failure: the policy must still be auto, no other free provider may be
 * available, and a paid model, budget, daily cap and key must all be in place.
 * Any refusal returns null and the free failure is reported unchanged.
 */
async function prepareSwitch(
  ctx: RouteContext,
  req: TurnRequest,
  turnId: string,
): Promise<PaidDispatch | null> {
  const { env, ownerId } = ctx;
  if (ctx.role !== 'owner') return null;
  try {
    const t = ctx.now();
    const policy = await readPaidPolicy(env.DB, ownerId);
    if (policy.mode !== 'auto' || !paidConsidered(policy, false)) return null;
    const states = await freeProviderStates(env, ctx.registry, ownerId, t);
    if (otherFreeAvailable(states, req.providerId)) return null;
    const plan = await choosePaidModel(env, ctx.registry, policy, t);
    await checkPaidHeadroom(env.DB, ownerId, policy, plan, t);
    const apiKey = await unlockPaidKey(env, ownerId);
    const reserved = await reservePaidSwitch(env.DB, ownerId, turnId, req.requestId, plan, t);
    return reserved ? { ...plan, apiKey } : null;
  } catch {
    return null;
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
  const { value: body, byteLength } = await readJsonBodySized(request, TURN_IMAGE_BODY_MAX_BYTES);
  precheckAttachments(body);
  const parsed = parseTurnRequest(body);
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const turnReq = parsed.value;
  const image = imageAttachment(turnReq.attachments);
  // Only a turn carrying an image may use the larger body cap.
  if (!image && byteLength > TURN_BODY_MAX_BYTES) throw new ApiError('PAYLOAD_TOO_LARGE');
  if (image) {
    const decoded = decodeJpegDataUrl(image.data_url);
    if (!decoded || (await sha256Hex(decoded)) !== image.sha256) throw new ApiError('VALIDATION');
  }
  // Revision5 per-turn budget: prompt plus attachment text, refused before any acceptance or quota.
  if (turnInputChars(turnReq.text, turnReq.attachments) > LIMITS.turnInputMaxChars) {
    throw new ApiError('CONTEXT_LIMIT');
  }

  // T128a: secrets are checked before anything is read for replay, reserved, stored or sent.
  // The error carries kinds and counts only; the person's draft stays in their composer.
  const secrets = await evaluateSecrets(
    turnReq.text,
    turnReq.attachments.map((a) => (a.kind === 'text' ? a.text : '')),
    turnReq.secretOverride ?? null,
  );
  if (secrets.action === 'block' || secrets.action === 'confirm') {
    throw new ApiError(secrets.action === 'block' ? 'SECRET_BLOCKED' : 'SECRET_CONFIRM_REQUIRED', {
      kinds: secrets.findings.map((f) => f.kind),
      counts: secrets.findings.map((f) => f.count),
    });
  }
  const secretOverride = secrets.action === 'allow_override' ? secrets.kinds : null;
  if (secrets.action === 'allow_override') {
    logEvent({
      event: 'secret_override',
      request_id: ctx.requestId,
      code: 'SECRET_OVERRIDE_ACCEPTED',
      secrets: secrets.findings.map((f) => `${f.kind}:${f.count}`).join(','),
    });
  }

  const replay = await lookupReplay(env.DB, ownerId, conversationId, turnReq);
  if (replay) return json({ turn: replay.turn, conversation_revision: replay.conversationRevision });

  // T87c paid on request: the owner picked an approved paid model. Owner only, never an image,
  // always the ask-mode confirmation (even in auto mode), same budget, daily and family caps.
  const policy = await readPaidPolicy(env.DB, ownerId);
  let paid: PaidDispatch | null = null;
  let tokenHash: string | null = null;
  if (turnReq.paidOnRequest) {
    if (ctx.role !== 'owner') throw new ApiError('FORBIDDEN');
    if (!paidConsidered(policy, image !== null)) throw new ApiError('PAID_UNAVAILABLE');
    const t = now();
    const plan = await choosePaidModelById(env, ctx.registry, policy, turnReq.modelId, t);
    const { budgetRemaining } = await checkPaidHeadroom(env.DB, ownerId, policy, plan, t);
    tokenHash = await askConfirmation(ctx, conversationId, turnReq, plan, budgetRemaining, t);
    paid = { ...plan, apiKey: await unlockPaidKey(env, ownerId) };
  }

  // Free model policy first (unchanged): its key, or the free error it would return.
  let freeKey: string | null = null;
  let freeError: ApiError | null = null;
  if (!paid)
    try {
      freeKey = await freeModelKey(
        ctx,
        turnReq.providerId,
        turnReq.modelId,
        image !== null,
        turnReq.attachments.length > 0,
      );
    } catch (err) {
      if (!(err instanceof ApiError)) throw err;
      freeError = err;
    }

  // Free-first routing (ADR10): paid only when the owner opted in and every free provider is ruled out.
  // Paid fallback stays owner-only (R34): a member's turn never considers it.
  const paidOn = !paid && ctx.role === 'owner' && paidConsidered(policy, image !== null);
  if (paidOn) {
    const t = now();
    const states = await freeProviderStates(env, ctx.registry, ownerId, t);
    const requestedOk = freeKey !== null && states[turnReq.providerId] === 'available';
    const freeLeft = requestedOk || otherFreeAvailable(states, turnReq.providerId);
    if (!freeLeft && !(await minuteCapReached(env.DB, t))) {
      const plan = await choosePaidModel(env, ctx.registry, policy, t);
      const { budgetRemaining } = await checkPaidHeadroom(env.DB, ownerId, policy, plan, t);
      if (policy.mode === 'ask') {
        tokenHash = await askConfirmation(ctx, conversationId, turnReq, plan, budgetRemaining, t);
      }
      paid = { ...plan, apiKey: await unlockPaidKey(env, ownerId) };
    }
  }
  if (!paid && (freeError || freeKey === null)) throw freeError ?? new ApiError('MODEL_UNAVAILABLE');
  // T153 Auto: a provider that answered 429 within the last minute is refused here, before anything is
  // reserved or sent, so the person's device moves on to its next Auto choice. Picked models are unchanged.
  if (!paid && turnReq.auto && (await providerCooling(env.DB, ownerId, turnReq.providerId, now()))) {
    throw new ApiError('PROVIDER_RATE_LIMIT');
  }

  const acceptance = await reserveTurn(env.DB, ownerId, conversationId, turnReq, {
    now: now(),
    limits: {
      providerCap: providerDailyLimit(env, turnReq.providerId),
      poolCap: dailyLimit(env.DAILY_ATTEMPT_LIMIT),
    },
    secretOverride,
    ...(paid
      ? { paid: { modelId: paid.modelId, estimate: paid.estimate, periods: paid.periods, tokenHash } }
      : {}),
  });
  if (acceptance.replay) {
    return json({ turn: acceptance.turn, conversation_revision: acceptance.conversationRevision });
  }
  const apiKey = paid ? paid.apiKey : (freeKey ?? '');
  const autoSwitch =
    !paid && policy.mode === 'auto' && paidOn ? () => prepareSwitch(ctx, turnReq, acceptance.turn.id) : null;

  const { readable, sink } = createSseStream();
  const generation = runGeneration({
    db: env.DB,
    apiKey,
    upstream: ctx.upstream,
    ownerId,
    role: ctx.role === 'owner' ? 'owner' : 'member',
    ...(turnReq.providerId === 'cloudflare' && !paid ? { accountId: env.WORKERS_AI_ACCOUNT_ID ?? '' } : {}),
    conversationId,
    request: turnReq,
    acceptance,
    apiRequestId: ctx.requestId,
    sink,
    now,
    paid,
    switchToPaid: autoSwitch,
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
