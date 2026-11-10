/**
 * Provider streaming adapter (docs/04_TRD.md): OpenRouter chat completions and,
 * since T95, Gemini streamGenerateContent (alt=sse). One upstream request per call:
 * no hidden retry, no fan-out, no tools. Parses SSE incrementally across chunk
 * and UTF-8 boundaries, skips `:` keep-alive comments, stops at `[DONE]`, and
 * treats mid-stream `error` events, `finish_reason: "error"`, malformed chunks
 * and truncated streams as failures. Raw upstream messages are never returned.
 */
import { LIMITS } from '../../../../shared/limits';
import { cloudflareStreamRequest, type CloudflareBody } from './cloudflare';
import { geminiStreamRequest, type GeminiBody } from './gemini';
import { groqStreamRequest, type GroqBody } from './groq';
import { OPENROUTER_API_BASE, type Fetcher } from './openrouter';

export type ProviderFailureCode =
  | 'PROVIDER_RATE_LIMIT'
  | 'UPSTREAM_ACCOUNT_REQUIRED'
  | 'PROVIDER_ERROR'
  | 'PROVIDER_EMPTY'
  | 'PROVIDER_TIMEOUT'
  | 'MODEL_UNAVAILABLE'
  | 'CONTEXT_LIMIT'
  | 'OUTPUT_LIMIT';

/**
 * usage.cost from OpenRouter's final chunk (USD credits), and token counts the provider
 * itself reported (OpenAI-style usage, Groq x_groq.usage, Gemini usageMetadata), when it
 * reported them. Never estimated here (T98: settlement uses only reported numbers).
 */
interface CostField {
  cost?: number;
  tokens?: { input: number; output: number };
}

const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

export type StreamOutcome = (
  | { kind: 'completed'; text: string; actualModel: string | null }
  | {
      kind: 'failed';
      code: ProviderFailureCode;
      text: string;
      actualModel: string | null;
      /** Safe diagnostics for logs only: HTTP status and an upstream enum such as INVALID_ARGUMENT. */
      upstream?: UpstreamDiagnostic;
    }
  /** The caller aborted (Stop or client disconnect); provider work may have continued. */
  | { kind: 'aborted'; text: string; actualModel: string | null }
) &
  CostField;

export interface StreamOptions {
  fetcher: Fetcher;
  apiKey: string;
  body: object;
  /** Defaults to openrouter. Gemini also needs `model` for its URL path. */
  provider?: 'openrouter' | 'gemini' | 'groq' | 'cloudflare';
  model?: string;
  /** Cloudflare Workers AI only: the account in the fixed REST path (T96b). */
  accountId?: string;
  onDelta?: (text: string) => void | Promise<void>;
  signal?: AbortSignal;
  deadlineMs?: number;
  idleTimeoutMs?: number;
  /** Time allowed until the provider's response headers arrive (T95b). */
  headersTimeoutMs?: number;
  maxOutputChars?: number;
}

const MAX_EVENT_BYTES = 1024 * 1024;

/** Never message text: only a numeric status and an upper-case enum token. */
export interface UpstreamDiagnostic {
  status?: number;
  reason?: string;
}

/** Keeps only enum-shaped tokens (e.g. PERMISSION_DENIED, SAFETY); anything else is dropped. */
export function safeReason(value: unknown): string | undefined {
  return typeof value === 'string' && /^[A-Z][A-Z0-9_]{0,47}$/.test(value) ? value : undefined;
}

export function mapHttpStatus(status: number, message: string): ProviderFailureCode {
  if (status === 402) return 'UPSTREAM_ACCOUNT_REQUIRED';
  // 503: the provider is overloaded or has no capacity (T95b) — busy, try later or another model.
  if (status === 429 || status === 503) return 'PROVIDER_RATE_LIMIT';
  if (status === 408 || status === 504 || status === 524) return 'PROVIDER_TIMEOUT';
  if (status === 404) return 'MODEL_UNAVAILABLE';
  if ((status === 400 || status === 413) && /context|too long|maximum.*tokens|token limit/i.test(message)) {
    return 'CONTEXT_LIMIT';
  }
  return 'PROVIDER_ERROR';
}

function errorCodeFromEvent(error: unknown): ProviderFailureCode {
  if (typeof error === 'object' && error !== null) {
    const e = error as { code?: unknown; message?: unknown };
    const message = typeof e.message === 'string' ? e.message : '';
    if (typeof e.code === 'number') return mapHttpStatus(e.code, message);
    if (/context/i.test(message)) return 'CONTEXT_LIMIT';
  }
  return 'PROVIDER_ERROR';
}

function eventDiagnostic(error: unknown): UpstreamDiagnostic {
  if (typeof error !== 'object' || error === null) return {};
  const e = error as { code?: unknown; status?: unknown };
  const reason = safeReason(e.status);
  return {
    ...(typeof e.code === 'number' && Number.isInteger(e.code) ? { status: e.code } : {}),
    ...(reason ? { reason } : {}),
  };
}

function sanitizeModel(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0 || value.length > LIMITS.modelIdMaxChars) return null;
  return /^[A-Za-z0-9][A-Za-z0-9._:/-]*$/.test(value) ? value : null;
}

async function safeJson(res: Response): Promise<{ message: string; reason?: string }> {
  try {
    const text = (await res.text()).slice(0, 4096);
    const parsed = JSON.parse(text) as { error?: { message?: unknown; status?: unknown } };
    const reason = safeReason(parsed.error?.status);
    return {
      message: typeof parsed.error?.message === 'string' ? parsed.error.message : '',
      ...(reason ? { reason } : {}),
    };
  } catch {
    return { message: '' };
  }
}

class Timeout extends Error {}

export async function streamCompletion(opts: StreamOptions): Promise<StreamOutcome> {
  const deadlineMs = opts.deadlineMs ?? LIMITS.providerDeadlineMs;
  const idleMs = opts.idleTimeoutMs ?? LIMITS.providerIdleTimeoutMs;
  const headersMs = Math.min(opts.headersTimeoutMs ?? LIMITS.providerHeadersTimeoutMs, deadlineMs);
  const maxChars = opts.maxOutputChars ?? LIMITS.outputMaxChars;

  const upstream = new AbortController();
  let timedOut = false;
  /** Which limit fired, for logs only. */
  let timeoutReason: 'DEADLINE' | 'IDLE_TIMEOUT' = 'DEADLINE';
  // Rejects when the overall deadline passes or the caller aborts, so a body
  // stream that ignores the abort signal still cannot hold the request open.
  let stop: (reason: Error) => void = () => undefined;
  const stopped = new Promise<never>((_, reject) => {
    stop = reject;
  });
  stopped.catch(() => undefined);
  const deadline = setTimeout(() => {
    timedOut = true;
    upstream.abort(new Timeout());
    stop(new Timeout());
  }, deadlineMs);
  const onCallerAbort = () => {
    upstream.abort(opts.signal?.reason);
    stop(new Error('aborted'));
  };
  opts.signal?.addEventListener('abort', onCallerAbort, { once: true });

  let text = '';
  let chars = 0;
  let actualModel: string | null = null;
  let cost: number | undefined;
  let tokens: { input: number; output: number } | undefined;
  const reported = () => ({ ...(cost !== undefined ? { cost } : {}), ...(tokens ? { tokens } : {}) });
  const result = (kind: 'completed' | 'aborted') =>
    ({ kind, text, actualModel, ...reported() }) as StreamOutcome;
  const fail = (code: ProviderFailureCode, upstreamInfo?: UpstreamDiagnostic): StreamOutcome => ({
    kind: 'failed',
    code,
    text,
    actualModel,
    ...(upstreamInfo ? { upstream: upstreamInfo } : {}),
    ...reported(),
  });

  const gemini = opts.provider === 'gemini';

  try {
    if (opts.signal?.aborted) return result('aborted');
    let res: Response;
    // A provider that sends no headers at all (seen with an overloaded model: 0 bytes for 90 s)
    // fails after headersMs instead of holding the turn for the whole deadline.
    let headersTimer: ReturnType<typeof setTimeout> | null = null;
    const headersLate = new Promise<never>((_, reject) => {
      headersTimer = setTimeout(() => {
        timedOut = true;
        upstream.abort(new Timeout());
        reject(new Timeout());
      }, headersMs);
    });
    headersLate.catch(() => undefined);
    try {
      res = await Promise.race([
        stopped,
        headersLate,
        opts.fetcher(
          gemini
            ? geminiStreamRequest(opts.apiKey, opts.model ?? '', opts.body as GeminiBody, upstream.signal)
            : opts.provider === 'groq'
              ? groqStreamRequest(opts.apiKey, opts.body as GroqBody, upstream.signal)
              : opts.provider === 'cloudflare'
                ? cloudflareStreamRequest(
                    opts.accountId ?? '',
                    opts.apiKey,
                    opts.body as CloudflareBody,
                    upstream.signal,
                  )
                : new Request(`${OPENROUTER_API_BASE}/chat/completions`, {
                    method: 'POST',
                    headers: {
                      authorization: `Bearer ${opts.apiKey}`,
                      'content-type': 'application/json',
                      accept: 'text/event-stream',
                    },
                    body: JSON.stringify(opts.body),
                    redirect: 'manual',
                    signal: upstream.signal,
                  }),
        ),
      ]);
    } catch {
      if (opts.signal?.aborted) return result('aborted');
      return timedOut ? fail('PROVIDER_TIMEOUT', { reason: 'HEADERS_TIMEOUT' }) : fail('PROVIDER_ERROR');
    } finally {
      if (headersTimer !== null) clearTimeout(headersTimer);
    }
    if (!res.ok) {
      const { message, reason } = await safeJson(res);
      return fail(mapHttpStatus(res.status, message), { status: res.status, ...(reason ? { reason } : {}) });
    }
    if (!res.body) return fail('PROVIDER_EMPTY');
    // Workers AI's OpenAI-compatible endpoint is not documented to stream (T96b gate): accept a
    // single chat.completion JSON as one delta; anything else in JSON is a provider error.
    if (
      opts.provider === 'cloudflare' &&
      (res.headers.get('content-type') ?? '').includes('application/json')
    ) {
      let doc: unknown;
      try {
        doc = await res.json();
      } catch {
        return fail('PROVIDER_ERROR');
      }
      const d = doc as {
        model?: unknown;
        choices?: { message?: { content?: unknown }; finish_reason?: unknown }[];
        usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
      };
      const content = d?.choices?.[0]?.message?.content;
      if (typeof content !== 'string') return fail('PROVIDER_ERROR');
      if (content.trim() === '') return fail('PROVIDER_EMPTY');
      actualModel = sanitizeModel(d.model) ?? actualModel;
      const u = d.usage;
      if (u && isCount(u.prompt_tokens) && isCount(u.completion_tokens))
        tokens = { input: u.prompt_tokens, output: u.completion_tokens };
      const all = Array.from(content);
      text = all.slice(0, maxChars).join('');
      chars = Math.min(all.length, maxChars);
      await opts.onDelta?.(text);
      return all.length > maxChars ? fail('OUTPUT_LIMIT') : result('completed');
    }

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let dataLines: string[] = [];
    let done = false;
    let finishReason: string | null = null;

    // Returns a failure outcome, or null to continue.
    const dispatchEvent = async (): Promise<StreamOutcome | null> => {
      if (dataLines.length === 0) return null;
      const data = dataLines.join('\n');
      dataLines = [];
      if (data === '[DONE]') {
        done = true;
        return null;
      }
      let chunk: Record<string, unknown>;
      try {
        const parsed: unknown = JSON.parse(data);
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed))
          return fail('PROVIDER_ERROR');
        chunk = parsed as Record<string, unknown>;
      } catch {
        return fail('PROVIDER_ERROR');
      }
      const emit = async (content: string): Promise<StreamOutcome | null> => {
        if (content === '') return null;
        let piece = content;
        const pieceChars = Array.from(piece).length;
        if (chars + pieceChars > maxChars) {
          piece = Array.from(piece)
            .slice(0, maxChars - chars)
            .join('');
          text += piece;
          chars = maxChars;
          if (piece) await opts.onDelta?.(piece);
          return fail('OUTPUT_LIMIT');
        }
        text += piece;
        chars += pieceChars;
        await opts.onDelta?.(piece);
        return null;
      };

      if (gemini) {
        actualModel = sanitizeModel(chunk.modelVersion) ?? actualModel;
        const meta = chunk.usageMetadata as
          { promptTokenCount?: unknown; candidatesTokenCount?: unknown } | undefined;
        if (meta && isCount(meta.promptTokenCount) && isCount(meta.candidatesTokenCount))
          tokens = { input: meta.promptTokenCount, output: meta.candidatesTokenCount };
        if (chunk.error !== undefined)
          return fail(errorCodeFromEvent(chunk.error), eventDiagnostic(chunk.error));
        const feedback = chunk.promptFeedback as { blockReason?: unknown } | undefined;
        if (typeof feedback?.blockReason === 'string' && feedback.blockReason !== 'BLOCK_REASON_UNSPECIFIED')
          return fail('PROVIDER_ERROR', { reason: safeReason(feedback.blockReason) ?? 'BLOCKED' });
        const candidate = Array.isArray(chunk.candidates)
          ? (chunk.candidates[0] as Record<string, unknown> | undefined)
          : undefined;
        const content = candidate?.content as { parts?: unknown } | undefined;
        const parts = Array.isArray(content?.parts) ? content.parts : [];
        const piece = parts
          .map((p) => {
            const part = p as { text?: unknown; thought?: unknown };
            return part.thought !== true && typeof part.text === 'string' ? part.text : '';
          })
          .join('');
        const failed = await emit(piece);
        if (failed) return failed;
        const reason = candidate?.finishReason;
        if (typeof reason === 'string' && reason !== 'FINISH_REASON_UNSPECIFIED') {
          finishReason = reason === 'STOP' ? 'stop' : reason === 'MAX_TOKENS' ? 'length' : 'error';
          if (finishReason === 'error')
            return fail('PROVIDER_ERROR', { reason: safeReason(reason) ?? 'FINISH' });
        }
        return null;
      }

      actualModel = sanitizeModel(chunk.model) ?? actualModel;
      // OpenRouter always reports usage in the last chunk (T83 gate); keep only a sane number.
      const usage = chunk.usage as { cost?: unknown } | undefined;
      if (
        typeof usage === 'object' &&
        usage !== null &&
        typeof usage.cost === 'number' &&
        Number.isFinite(usage.cost) &&
        usage.cost >= 0
      ) {
        cost = usage.cost;
      }
      const counted = (usage ?? (chunk.x_groq as { usage?: unknown } | undefined)?.usage) as
        { prompt_tokens?: unknown; completion_tokens?: unknown } | undefined;
      if (counted && isCount(counted.prompt_tokens) && isCount(counted.completion_tokens))
        tokens = { input: counted.prompt_tokens, output: counted.completion_tokens };
      if (chunk.error !== undefined) return fail(errorCodeFromEvent(chunk.error));
      const choice = Array.isArray(chunk.choices)
        ? (chunk.choices[0] as Record<string, unknown> | undefined)
        : undefined;
      if (choice && typeof choice.finish_reason === 'string') finishReason = choice.finish_reason;
      if (finishReason === 'error') return fail('PROVIDER_ERROR');
      const delta = choice?.delta as { content?: unknown } | undefined;
      if (typeof delta?.content === 'string') {
        const failed = await emit(delta.content);
        if (failed) return failed;
      }
      return null;
    };

    const handleLine = async (line: string): Promise<StreamOutcome | null> => {
      if (line === '') return dispatchEvent();
      if (line.startsWith(':')) return null;
      const colon = line.indexOf(':');
      const field = colon === -1 ? line : line.slice(0, colon);
      let value = colon === -1 ? '' : line.slice(colon + 1);
      if (value.startsWith(' ')) value = value.slice(1);
      if (field === 'data') dataLines.push(value);
      return null;
    };

    while (!done) {
      let idle: ReturnType<typeof setTimeout> | null = null;
      let chunk: Awaited<ReturnType<typeof reader.read>>;
      try {
        chunk = await Promise.race([
          reader.read(),
          stopped,
          new Promise<never>((_, reject) => {
            idle = setTimeout(() => {
              timedOut = true;
              timeoutReason = 'IDLE_TIMEOUT';
              reject(new Timeout());
            }, idleMs);
          }),
        ]);
      } catch {
        reader.cancel().catch(() => undefined);
        if (opts.signal?.aborted) return result('aborted');
        return timedOut ? fail('PROVIDER_TIMEOUT', { reason: timeoutReason }) : fail('PROVIDER_ERROR');
      } finally {
        if (idle !== null) clearTimeout(idle);
      }
      if (chunk.done) {
        buffer += decoder.decode();
      } else {
        buffer += decoder.decode(chunk.value, { stream: true });
      }
      const lines = buffer.split(/\r\n|\r|\n/);
      buffer = chunk.done ? '' : (lines.pop() ?? '');
      if (buffer.length > MAX_EVENT_BYTES) return fail('PROVIDER_ERROR');
      for (const line of lines) {
        const outcome = await handleLine(line);
        if (outcome) return outcome;
        if (done) break;
      }
      if (chunk.done && !done) {
        const outcome = await dispatchEvent();
        if (outcome) return outcome;
        break;
      }
    }

    const finishedCleanly = done || finishReason === 'stop' || finishReason === 'length';
    if (!finishedCleanly) return fail('PROVIDER_ERROR');
    if (text.trim() === '') return fail('PROVIDER_EMPTY');
    return result('completed');
  } finally {
    clearTimeout(deadline);
    opts.signal?.removeEventListener('abort', onCallerAbort);
    // Stop provider work as soon as we are done reading (no-op if already finished).
    upstream.abort();
  }
}
