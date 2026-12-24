import { autoOrder } from '../../../shared/autoModel';
import {
  isChildId,
  type ChildAskRequest,
  type ChildAskResult,
  type ChildId,
  type ChildListDto,
} from '../../../shared/contracts/children';
import type { ErrorCode } from '../../../shared/contracts/errors';
import type { ProviderId } from '../../../shared/contracts/conversations';
import { LIMITS } from '../../../shared/limits';
import { hasPrivateData } from '../../../shared/privateData';
import { detectSecrets } from '../../../shared/router/dataClass';
import type { AuthDeps } from '../auth/access';
import { authenticateChild, childAccessConfig, tokenIdTail } from '../auth/machine';
import type { Env } from '../env';
import { ApiError, errorResponse } from '../errors';
import { json } from '../http';
import { logEvent } from '../log';
import {
  accountOwnerId,
  childBlocker,
  readChild,
  readChildren,
  reserveChildCall,
  sharedNoteCount,
  updateChild,
} from '../repositories/children';
import { knowledgeForQuestion } from '../repositories/knowledge';
import { releaseLease } from '../repositories/leases';
import { dayAttempts } from '../repositories/usage';
import { childPrompt } from '../services/childAnswer';
import { ADAPTERS, callProvider } from '../services/providers/adapter';
import type { Fetcher, ModelRegistry } from '../services/providers/openrouter';
import { providerCooling } from '../services/paid/routing';
import { dailyLimit, providerDailyLimit } from '../services/quota';
import { hasOnlyKeys, isOneOf, isPlainObject, isRevision, type Parsed } from '../validation/common';
import { normalizeMemoryText } from '../validation/memory';
import { readJsonBody } from './guards';
import type { MachineResult } from './machine';
import { freeModels } from './models';
import type { RouteHandler } from './router';

/** GET /api/v1/admin/children: the site bots, their switches and today's counts (owner only). */
export const getChildren: RouteHandler = async ({ env, ownerId, now }) => {
  const connected = new Set(childAccessConfig(env)?.childOf.values() ?? []);
  const [children, shared] = await Promise.all([
    readChildren(env.DB, now()),
    sharedNoteCount(env.DB, ownerId),
  ]);
  const body: ChildListDto = {
    children: children.map((c) => ({ ...c, connected: connected.has(c.id) })),
    shared_notes: shared,
  };
  return json(body);
};

/** PATCH /api/v1/admin/children/:id {enabled?, daily_limit?, expected_revision} -> the list (owner only). */
export const patchChild: RouteHandler = async (ctx) => {
  const { request, env, now, params } = ctx;
  if (!isChildId(params.id)) throw new ApiError('NOT_FOUND');
  const body = await readJsonBody(request);
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['enabled', 'daily_limit', 'expected_revision']) ||
    !isRevision(body.expected_revision) ||
    (body.enabled === undefined && body.daily_limit === undefined) ||
    (body.enabled !== undefined && typeof body.enabled !== 'boolean') ||
    (body.daily_limit !== undefined &&
      !(
        typeof body.daily_limit === 'number' &&
        Number.isSafeInteger(body.daily_limit) &&
        body.daily_limit >= 1 &&
        body.daily_limit <= LIMITS.childDailyMax
      ))
  )
    throw new ApiError('VALIDATION');
  await updateChild(
    env.DB,
    params.id,
    {
      ...(typeof body.enabled === 'boolean' ? { enabled: body.enabled } : {}),
      ...(typeof body.daily_limit === 'number' ? { daily_limit: body.daily_limit } : {}),
      expected_revision: body.expected_revision,
    },
    now(),
  );
  return getChildren(ctx);
};

export function parseChildAsk(body: unknown): Parsed<ChildAskRequest> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['question', 'lang'])) return { ok: false };
  const question = normalizeMemoryText(body.question, LIMITS.childQuestionMaxChars);
  if (question === null || !isOneOf(body.lang, ['bn', 'en'] as const)) return { ok: false };
  return { ok: true, value: { question, lang: body.lang } };
}

interface Services {
  registry: ModelRegistry;
  upstream: Fetcher;
}

function keyFor(env: Env, provider: ProviderId): string | undefined {
  if (provider === 'gemini') return env.GEMINI_API_KEY;
  if (provider === 'groq') return env.GROQ_API_KEY;
  if (provider === 'cloudflare') return env.WORKERS_AI_API_TOKEN;
  return env.OPENROUTER_API_KEY;
}

/** One question, at most one free model call. No retry and no second model. */
async function ask(
  request: Request,
  env: Env,
  services: Services,
  requestId: string,
  now: () => number,
  child: ChildId,
): Promise<ChildAskResult> {
  const db = env.DB;
  const parsed = parseChildAsk(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const { question, lang } = parsed.value;
  const state = await readChild(db, child, now());
  if (!state.enabled) throw new ApiError('FORBIDDEN');
  // The child has checked this already; RAR-AI does not rely on it.
  if (hasPrivateData(question) || detectSecrets(question).length > 0) throw new ApiError('P3_BLOCKED');

  const ownerId = await accountOwnerId(db);
  const { messages, notes } = childPrompt(
    question,
    lang,
    await knowledgeForQuestion(db, ownerId, question, '', 'shared'),
  );
  if (notes.length === 0) return { answer: null, notes: [], model: null };
  if (state.used_today >= state.daily_limit) throw new ApiError('LOCAL_QUOTA');

  const { free } = await freeModels(env, services.registry, now());
  let model = null;
  let apiKey = '';
  // T153: a provider that answered 429 within the last minute is tried only when no other can answer.
  let cooled: { m: (typeof free)[number]; key: string } | null = null;
  for (const m of autoOrder(free, { text: question, hasFiles: false, hasImage: false })) {
    const key = keyFor(env, m.provider_id);
    if (!key) continue;
    if ((await dayAttempts(db, ownerId, now(), m.provider_id)) >= providerDailyLimit(env, m.provider_id))
      continue;
    if (await providerCooling(db, ownerId, m.provider_id, now())) {
      cooled ??= { m, key };
      continue;
    }
    model = m;
    apiKey = key;
    break;
  }
  if (!model && cooled) {
    model = cooled.m;
    apiKey = cooled.key;
  }
  if (!model) throw new ApiError(free.length > 0 ? 'LOCAL_QUOTA' : 'MODEL_UNAVAILABLE');

  const call = {
    ownerId,
    child,
    callId: crypto.randomUUID(),
    providerId: model.provider_id,
    providerCap: providerDailyLimit(env, model.provider_id),
    poolCap: dailyLimit(env.DAILY_ATTEMPT_LIMIT),
    now: now(),
  };
  if (!(await reserveChildCall(db, call))) throw new ApiError(await childBlocker(db, call));
  let outcome;
  try {
    outcome = await callProvider(
      ADAPTERS[model.provider_id],
      { modelId: model.id, messages, maxTokens: LIMITS.maxOutputTokens },
      {
        fetcher: services.upstream,
        apiKey,
        deadlineMs: LIMITS.childDeadlineMs,
        maxOutputChars: LIMITS.childAnswerMaxChars,
        signal: request.signal,
        ...(model.provider_id === 'cloudflare' ? { accountId: env.WORKERS_AI_ACCOUNT_ID ?? '' } : {}),
      },
    );
  } finally {
    // A failed release only keeps the lease until it expires.
    await releaseLease(db, ownerId, call.callId)
      .run()
      .catch(() => undefined);
  }
  logEvent({
    event: 'generation',
    request_id: requestId,
    provider: model.provider_id,
    billing: 'free',
    turn_status: outcome.kind,
    ...(outcome.kind === 'failed' ? { code: outcome.code } : {}),
  });
  if (outcome.kind === 'aborted') throw new ApiError('PROVIDER_ERROR');
  if (outcome.kind === 'failed') throw new ApiError(outcome.code as ErrorCode);
  return { answer: outcome.text.trim(), notes, model: outcome.actualModel ?? model.id };
}

/**
 * POST /api/v1/children/ask (T152): a site bot's server, proven by its own Access service token before any
 * body is read. A browser can never call it (no Origin, no Fetch Metadata). Null for every other path.
 */
export async function routeChildRequest(
  request: Request,
  env: Env,
  services: Services,
  requestId: string,
  now: () => number,
  authDeps: AuthDeps,
): Promise<MachineResult | null> {
  const path = new URL(request.url).pathname;
  if (path !== '/api/v1/children' && !path.startsWith('/api/v1/children/')) return null;
  const refuse = (code: ErrorCode, token?: string): MachineResult => ({
    response: errorResponse(code, requestId),
    role: 'child',
    code,
    ...(token ? { token } : {}),
  });
  const auth = await authenticateChild(request, env, authDeps);
  if (!auth.ok) return refuse('AUTH_REQUIRED');
  const token = tokenIdTail(auth.tokenId);
  try {
    if (path !== '/api/v1/children/ask' || request.method !== 'POST') throw new ApiError('NOT_FOUND');
    if (request.headers.has('origin') || request.headers.get('sec-fetch-site'))
      throw new ApiError('FORBIDDEN');
    return {
      response: json(await ask(request, env, services, requestId, now, auth.child)),
      role: 'child',
      token,
    };
  } catch (err) {
    return refuse(err instanceof ApiError ? err.code : 'STORAGE_UNAVAILABLE', token);
  }
}
