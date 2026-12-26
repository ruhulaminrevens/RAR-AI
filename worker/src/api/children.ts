import { autoOrder } from '../../../shared/autoModel';
import {
  CHILD_ROLES,
  isChildId,
  PUBLIC_CHILDREN,
  type ChildAskRequest,
  type ChildAskResult,
  type ChildFact,
  type ChildId,
  type ChildListDto,
  type ChildRole,
  type ChildTurn,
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
  paidChildBlocker,
  readChild,
  readChildren,
  reserveChildCall,
  reservePaidChildCall,
  settlePaidChildCall,
  sharedNoteCount,
  updateChild,
  type ChildState,
  type PaidChildCall,
} from '../repositories/children';
import { knowledgeForQuestion } from '../repositories/knowledge';
import { releaseLease } from '../repositories/leases';
import { dayAttempts } from '../repositories/usage';
import { childPrompt } from '../services/childAnswer';
import {
  childAiConfig,
  childAiPrompt,
  readChildAiAnswer,
  reportedMicroUsd,
  utcMonthStart,
  worstCaseMicroUsd,
  type ChildAiConfig,
} from '../services/childAi';
import type { KnowledgeNote } from '../services/knowledge';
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

function parseTurns(value: unknown): ChildTurn[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > LIMITS.childTurnsMax) return null;
  const out: ChildTurn[] = [];
  for (const t of value as unknown[]) {
    if (!isPlainObject(t) || !hasOnlyKeys(t, ['who', 'text']) || !isOneOf(t.who, ['user', 'bot'] as const))
      return null;
    const text = normalizeMemoryText(t.text, LIMITS.childTurnMaxChars);
    if (text === null) return null;
    out.push({ who: t.who, text });
  }
  return out;
}

function parseFacts(value: unknown): ChildFact[] | null {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > LIMITS.childFactsMax) return null;
  const out: ChildFact[] = [];
  let total = 0;
  for (const f of value as unknown[]) {
    if (!isPlainObject(f) || !hasOnlyKeys(f, ['id', 'text'])) return null;
    if (
      f.id !== undefined &&
      !(typeof f.id === 'number' && Number.isSafeInteger(f.id) && f.id >= 0 && f.id <= 2_147_483_647)
    )
      return null;
    const text = normalizeMemoryText(f.text, LIMITS.childFactMaxChars);
    if (text === null) return null;
    total += [...text].length;
    if (total > LIMITS.childFactsTotalMaxChars) return null;
    out.push({ ...(typeof f.id === 'number' ? { id: f.id } : {}), text });
  }
  return out;
}

export function parseChildAsk(body: unknown): Parsed<ChildAskRequest> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['question', 'lang', 'role', 'turns', 'facts']))
    return { ok: false };
  const question = normalizeMemoryText(body.question, LIMITS.childQuestionMaxChars);
  if (question === null || !isOneOf(body.lang, ['bn', 'en'] as const)) return { ok: false };
  if (body.role !== undefined && !isOneOf(body.role, CHILD_ROLES)) return { ok: false };
  const turns = parseTurns(body.turns);
  const facts = parseFacts(body.facts);
  if (turns === null || facts === null) return { ok: false };
  return {
    ok: true,
    value: {
      question,
      lang: body.lang,
      ...(body.role !== undefined ? { role: body.role as ChildRole } : {}),
      ...(turns.length > 0 ? { turns } : {}),
      ...(facts.length > 0 ? { facts } : {}),
    },
  };
}

/** A person's own contact details (an email address or a phone-like run of digits): never sent from a public child. */
export function hasContactData(text: string): boolean {
  const plain = text.normalize('NFC').replace(/[০-৯]/g, (d) => String('০১২৩৪৫৬৭৮৯'.indexOf(d)));
  return /[^\s@]+@[^\s@]+\.[^\s@]+/.test(plain) || /\d(?:[\s.()-]?\d){7,}/.test(plain);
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
  const turns = parsed.value.turns ?? [];
  const facts = parsed.value.facts ?? [];
  const isPublic = PUBLIC_CHILDREN.includes(child);
  const state = await readChild(db, child, now());
  if (!state.enabled) throw new ApiError('FORBIDDEN');
  // Secrets never leave (rule 27, P3); the child has checked this already, RAR-AI does not rely on it.
  if (
    [question, ...turns.map((t) => t.text), ...facts.map((f) => f.text)].some(
      (t) => detectSecrets(t).length > 0,
    )
  )
    throw new ApiError('P3_BLOCKED');
  // A customer's own phone number or email address stays in the shop.
  if (
    isPublic &&
    [question, ...turns.filter((t) => t.who === 'user').map((t) => t.text)].some(hasContactData)
  )
    throw new ApiError('P3_BLOCKED');

  const cfg = childAiConfig(env, now());
  if (cfg) {
    const ownerId = await accountOwnerId(db);
    const notes = await knowledgeForQuestion(db, ownerId, question, '', 'shared');
    return paidAsk(request, env, services, requestId, now, child, state, cfg, ownerId, {
      question,
      lang,
      role: parsed.value.role ?? (isPublic ? 'customer' : 'staff'),
      turns,
      facts,
      notes,
    });
  }
  // Without the paid child model a public child gets no AI (the owner chose a paid, no-training model for
  // customers), and the others keep T152: the question alone, notes only, free models. Facts and
  // conversation lines never go to a free model.
  if (isPublic) return { answer: null, notes: [], model: null };
  if (hasPrivateData(question)) throw new ApiError('P3_BLOCKED');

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
 * T163 (ADR18): one call to the owner's paid child model with the facts the child read for this person's
 * role and the last lines of the conversation. The month's worst-case cost is reserved before the call and
 * settled with the provider's own token counts after it. No retry and no second model.
 */
async function paidAsk(
  request: Request,
  env: Env,
  services: Services,
  requestId: string,
  now: () => number,
  child: ChildId,
  state: ChildState,
  cfg: ChildAiConfig,
  ownerId: string,
  input: {
    question: string;
    lang: 'bn' | 'en';
    role: ChildRole;
    turns: ChildTurn[];
    facts: ChildFact[];
    notes: KnowledgeNote[];
  },
): Promise<ChildAskResult> {
  const db = env.DB;
  if (state.used_today >= state.daily_limit) throw new ApiError('LOCAL_QUOTA');
  const prompt = childAiPrompt({ child, ...input });
  const call: PaidChildCall = {
    ownerId,
    child,
    callId: crypto.randomUUID(),
    estimateMicroUsd: worstCaseMicroUsd(cfg, prompt.messages),
    capMicroUsd: cfg.monthlyCapMicroUsd,
    month: utcMonthStart(now()),
    now: now(),
  };
  if (!(await reservePaidChildCall(db, call))) throw new ApiError(await paidChildBlocker(db, call));
  let outcome;
  try {
    outcome = await callProvider(
      ADAPTERS.gemini,
      { modelId: cfg.model, messages: prompt.messages, maxTokens: LIMITS.childAiMaxOutputTokens },
      {
        fetcher: services.upstream,
        apiKey: cfg.apiKey,
        deadlineMs: LIMITS.childAiDeadlineMs,
        maxOutputChars: LIMITS.childAnswerMaxChars + 1_000,
        signal: request.signal,
      },
    );
  } finally {
    await releaseLease(db, ownerId, call.callId)
      .run()
      .catch(() => undefined);
  }
  // A failed settlement only keeps the (larger) reservation.
  await settlePaidChildCall(db, call, reportedMicroUsd(cfg, outcome.tokens)).catch(() => undefined);
  logEvent({
    event: 'generation',
    request_id: requestId,
    provider: 'gemini',
    billing: 'paid',
    turn_status: outcome.kind,
    ...(outcome.kind === 'failed' ? { code: outcome.code } : {}),
  });
  if (outcome.kind === 'aborted') throw new ApiError('PROVIDER_ERROR');
  if (outcome.kind === 'failed') throw new ApiError(outcome.code as ErrorCode);
  const answer = readChildAiAnswer(outcome.text, prompt.ids);
  if (answer.text === '') throw new ApiError('PROVIDER_EMPTY');
  return {
    answer: answer.text,
    notes: prompt.notes,
    model: outcome.actualModel ?? cfg.model,
    picks: answer.picks,
  };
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
