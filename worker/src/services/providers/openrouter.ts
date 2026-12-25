/**
 * OpenRouter boundary. The upstream origin is a constant: no environment value,
 * request field or model output can change where requests go.
 */
import { LIMITS } from '../../../../shared/limits';
import { ApiError } from '../../errors';
import { buildPaidPrices, type PaidPrice } from '../paid/pricing';
import { allowsAllFree, buildRegistry, parseAllowlist, type RegistrySnapshot } from './model-policy';

export const OPENROUTER_API_BASE = 'https://openrouter.ai/api/v1';
const MODELS_URL = `${OPENROUTER_API_BASE}/models?output_modalities=text`;
const REGISTRY_FETCH_TIMEOUT_MS = 8_000;
const REGISTRY_MAX_BYTES = 8 * 1024 * 1024;

export type Fetcher = (input: Request) => Promise<Response>;

async function readBoundedJson(res: Response, maxBytes: number): Promise<unknown> {
  if (!res.body) return null;
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    bytes.set(c, offset);
    offset += c.byteLength;
  }
  try {
    return JSON.parse(new TextDecoder().decode(bytes)) as unknown;
  } catch {
    return null;
  }
}

async function fetchRegistry(
  fetcher: Fetcher,
  apiKey: string,
  allowlist: string[],
  now: number,
  allFree = false,
): Promise<RegistrySnapshot> {
  const res = await fetcher(
    new Request(MODELS_URL, {
      method: 'GET',
      headers: { authorization: `Bearer ${apiKey}`, accept: 'application/json' },
      redirect: 'manual',
      signal: AbortSignal.timeout(REGISTRY_FETCH_TIMEOUT_MS),
    }),
  );
  if (!res.ok) throw new Error('registry http error');
  const payload = await readBoundedJson(res, REGISTRY_MAX_BYTES);
  const models = buildRegistry(payload, allowlist, allFree);
  if (models === null) throw new Error('registry malformed');
  return { models, fetchedAt: now, paidPrices: buildPaidPrices(payload) };
}

/**
 * Isolate-memory registry cache (<= 5 minutes). Concurrent callers share one
 * in-flight fetch. A fetch failure falls back only to a still-fresh snapshot;
 * a cold or expired cache fails closed with MODEL_UNAVAILABLE.
 */
export class ModelRegistry {
  private snapshot: RegistrySnapshot | null = null;
  private inflight: Promise<RegistrySnapshot> | null = null;

  constructor(
    private readonly fetcher: Fetcher,
    private readonly ttlMs: number = LIMITS.modelRegistryCacheMs,
  ) {}

  async get(
    env: { OPENROUTER_API_KEY?: string; FREE_MODEL_ALLOWLIST: string },
    now: number,
  ): Promise<RegistrySnapshot> {
    const fresh =
      this.snapshot && now >= this.snapshot.fetchedAt && now - this.snapshot.fetchedAt <= this.ttlMs;
    if (fresh && this.snapshot) return this.snapshot;
    const apiKey = env.OPENROUTER_API_KEY;
    if (!apiKey) throw new ApiError('MODEL_UNAVAILABLE');
    const allowlist = parseAllowlist(env.FREE_MODEL_ALLOWLIST);
    const allFree = allowsAllFree(env.FREE_MODEL_ALLOWLIST);
    this.inflight ??= fetchRegistry(this.fetcher, apiKey, allowlist, now, allFree).finally(() => {
      this.inflight = null;
    });
    try {
      this.snapshot = await this.inflight;
      return this.snapshot;
    } catch {
      // Expired snapshots are never reused: fail closed.
      throw new ApiError('MODEL_UNAVAILABLE');
    }
  }

  /** Test hook: forget the cached snapshot. */
  clear(): void {
    this.snapshot = null;
    this.inflight = null;
  }
}

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

/**
 * The only request body the Worker sends to /chat/completions. Built from typed
 * values field by field, so caller objects cannot smuggle `models` (fallback
 * arrays), `plugins`, `tools`, `provider`, `transforms` or endpoint URLs.
 */
/** One image for the final user message (R30): a validated JPEG data URL. */
export interface ImagePart {
  mime: 'image/jpeg';
  dataUrl: string;
}

type OpenAiContent =
  string | ({ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } })[];

export function buildCompletionBody(input: {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
  image?: ImagePart | null;
}): {
  model: string;
  messages: { role: ChatMessage['role']; content: OpenAiContent }[];
  stream: true;
  max_tokens: number;
} {
  const last = input.messages.length - 1;
  return {
    model: input.model,
    messages: input.messages.map((m, i) => ({
      role: m.role,
      content:
        input.image && i === last && m.role === 'user'
          ? [
              { type: 'text' as const, text: m.content },
              { type: 'image_url' as const, image_url: { url: input.image.dataUrl } },
            ]
          : m.content,
    })),
    stream: true,
    max_tokens: Math.min(Math.max(1, Math.floor(input.maxTokens)), LIMITS.maxOutputTokens),
  };
}

/**
 * Paid request body (ADR10, T83 gate): the free body plus provider.max_price at
 * the owner's approval snapshot, so no host may serve the model above the
 * approved price. Still exactly one model; never `models`, plugins or tools.
 */
export function buildPaidCompletionBody(input: {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
  maxPrice: PaidPrice;
}): ReturnType<typeof buildCompletionBody> & {
  provider: { max_price: { prompt: number; completion: number } };
} {
  return {
    ...buildCompletionBody({ model: input.model, messages: input.messages, maxTokens: input.maxTokens }),
    // micro-USD per million tokens -> USD per million tokens.
    provider: {
      max_price: {
        prompt: input.maxPrice.prompt / 1_000_000,
        completion: input.maxPrice.completion / 1_000_000,
      },
    },
  };
}
