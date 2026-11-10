/**
 * Cloudflare Workers AI boundary (docs/04_TRD.md "T96b Workers AI"). The
 * OpenAI-compatible REST endpoint at the fixed origin api.cloudflare.com,
 * account in the path, a scoped API token (permission "Workers AI") only in
 * the Authorization header. Chosen over the env.AI binding so the call goes
 * through the same single-request stream path and mocked upstream as the
 * other providers.
 *
 * Free-only rule: Workers AI gives 10,000 neurons per day free (resets 00:00
 * UTC; on the Workers Free plan further calls fail, on Workers Paid they are
 * billed). The app keeps every day below that allocation: only models whose
 * neuron prices were read on the official pricing page are allowed, the
 * context is capped at WORKERS_AI_CONTEXT_MAX_CHARS with no attachments, and
 * the account-wide daily call cap never exceeds floor(9,000 / worst-case
 * neurons of one call) for the most expensive allowed model.
 */
import type { ModelEntry } from '../../../../shared/contracts/models';
import { LIMITS } from '../../../../shared/limits';
import type { ChatMessage } from './openrouter';

export const CLOUDFLARE_API_BASE = 'https://api.cloudflare.com/client/v4/accounts';

/**
 * Neurons per 1M tokens (input, output) from
 * https://developers.cloudflare.com/workers-ai/platform/pricing/ read 2026-11-09/10,
 * only for models also listed on the official models page that day.
 */
export const WORKERS_AI_NEURONS: Readonly<Record<string, { input: number; output: number }>> = Object.freeze({
  '@cf/openai/gpt-oss-20b': { input: 18_182, output: 27_273 },
  '@cf/meta/llama-3.3-70b-instruct-fp8-fast': { input: 26_668, output: 204_805 },
});

/** Daily neurons the app may plan for: below the 10,000 free allocation. */
export const WORKERS_AI_NEURON_BUDGET = 9_000;
/**
 * Whole context (system, memory, history, new text) for one Workers AI call. Attachments are
 * refused, so the parts that are never trimmed (system < 3,000, memory block ≤ 8,000 plus labels,
 * input ≤ 12,000) always fit; history is trimmed to the rest (unit-tested bound).
 */
export const WORKERS_AI_CONTEXT_MAX_CHARS = 24_000;

const ACCOUNT_RE = /^[0-9a-f]{32}$/;
const MODEL_RE = /^@cf\/[a-z0-9][a-z0-9._-]*\/[a-z0-9][a-z0-9._-]*$/;

export const isWorkersAiAccount = (id: string | undefined): id is string =>
  typeof id === 'string' && ACCOUNT_RE.test(id);

export function parseWorkersAiAllowlist(raw: string | undefined): string[] {
  if (!raw) return [];
  const ids = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => MODEL_RE.test(s) && s.length <= 100 && Object.hasOwn(WORKERS_AI_NEURONS, s));
  return [...new Set(ids)];
}

/** Worst-case neurons of one call: every context character counted as a token, full output. */
export function worstCaseNeurons(modelId: string): number {
  const price = WORKERS_AI_NEURONS[modelId];
  if (!price) return Number.POSITIVE_INFINITY;
  return Math.ceil(
    (WORKERS_AI_CONTEXT_MAX_CHARS * price.input + LIMITS.maxOutputTokens * price.output) / 1_000_000,
  );
}

export interface WorkersAiEnv {
  WORKERS_AI_API_TOKEN?: string;
  WORKERS_AI_ACCOUNT_ID?: string;
  WORKERS_AI_FREE_MODELS?: string;
  WORKERS_AI_DAILY_LIMIT?: string;
}

const configured = (env: WorkersAiEnv) =>
  Boolean(env.WORKERS_AI_API_TOKEN) && isWorkersAiAccount(env.WORKERS_AI_ACCOUNT_ID);

/**
 * Account-wide calls per UTC day: the operator's WORKERS_AI_DAILY_LIMIT
 * (default 20), never above what the neuron budget allows for the most
 * expensive allowed model. 0 when nothing is allowed.
 */
export function workersAiDailyLimit(env: WorkersAiEnv): number {
  const models = parseWorkersAiAllowlist(env.WORKERS_AI_FREE_MODELS);
  if (models.length === 0) return 0;
  const worst = Math.max(...models.map(worstCaseNeurons));
  const ceiling = Math.floor(WORKERS_AI_NEURON_BUDGET / worst);
  const n = Number(env.WORKERS_AI_DAILY_LIMIT);
  const wanted =
    env.WORKERS_AI_DAILY_LIMIT === undefined ||
    env.WORKERS_AI_DAILY_LIMIT === '' ||
    !Number.isSafeInteger(n) ||
    n < 1
      ? LIMITS.workersAiDailyAttemptDefault
      : n;
  return Math.max(0, Math.min(wanted, ceiling));
}

export function cloudflareModels(env: WorkersAiEnv): ModelEntry[] {
  if (!configured(env)) return [];
  return parseWorkersAiAllowlist(env.WORKERS_AI_FREE_MODELS).map((id) => ({
    id,
    label: id.split('/').at(-1) ?? id,
    provider_id: 'cloudflare',
    input_modalities: ['text'],
    free: true,
  }));
}

export function isCloudflareModelAllowed(env: WorkersAiEnv, modelId: string): boolean {
  return configured(env) && parseWorkersAiAllowlist(env.WORKERS_AI_FREE_MODELS).includes(modelId);
}

export interface CloudflareBody {
  model: string;
  messages: ChatMessage[];
  stream: true;
  max_tokens: number;
}

/** Field-by-field body: no tools, response formats, reasoning or gateway options. */
export function buildCloudflareBody(input: {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
}): CloudflareBody {
  return {
    model: input.model,
    messages: input.messages.map((m) => ({ role: m.role, content: m.content })),
    stream: true,
    max_tokens: Math.min(Math.max(1, Math.floor(input.maxTokens)), LIMITS.maxOutputTokens),
  };
}

export function cloudflareStreamRequest(
  accountId: string,
  apiToken: string,
  body: CloudflareBody,
  signal: AbortSignal,
): Request {
  if (!isWorkersAiAccount(accountId)) throw new Error('invalid workers ai account');
  if (!MODEL_RE.test(body.model)) throw new Error('invalid workers ai model');
  return new Request(`${CLOUDFLARE_API_BASE}/${accountId}/ai/v1/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiToken}`,
      'content-type': 'application/json',
      accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    redirect: 'manual',
    signal,
  });
}
