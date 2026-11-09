/**
 * Groq boundary (docs/04_TRD.md optional providers, T96). OpenAI-compatible
 * chat completions at a constant origin; the key travels only in the
 * Authorization header.
 *
 * Free-only rule for Groq: Groq publishes no machine-readable prices, so a
 * model is usable only when the operator listed it in GROQ_FREE_MODELS (from
 * the official models and rate-limit pages) and the key belongs to an
 * organization on the free plan (no paid Developer plan). No tools, browser
 * search or code execution are ever requested.
 */
import type { ModelEntry } from '../../../../shared/contracts/models';
import { LIMITS } from '../../../../shared/limits';
import type { ChatMessage } from './openrouter';

export const GROQ_API_BASE = 'https://api.groq.com/openai/v1';

/** e.g. openai/gpt-oss-120b (llama-3.3-70b-versatile was retired by Groq on 2026-08-16). */
const GROQ_MODEL_RE = /^[a-z0-9][a-z0-9._-]*(?:\/[a-z0-9][a-z0-9._-]*)?$/;
const GROQ_ID_MAX = 64;

export function isGroqModelId(id: string): boolean {
  return id.length <= GROQ_ID_MAX && GROQ_MODEL_RE.test(id) && !id.includes('..');
}

export function parseGroqAllowlist(raw: string | undefined): string[] {
  if (!raw) return [];
  const ids = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '' && isGroqModelId(s));
  return [...new Set(ids)];
}

export interface GroqEnv {
  GROQ_API_KEY?: string;
  GROQ_FREE_MODELS?: string;
}

export function groqModels(env: GroqEnv): ModelEntry[] {
  if (!env.GROQ_API_KEY) return [];
  return parseGroqAllowlist(env.GROQ_FREE_MODELS).map((id) => ({
    id,
    label: id,
    provider_id: 'groq',
    input_modalities: ['text'],
    free: true,
  }));
}

export function isGroqModelAllowed(env: GroqEnv, modelId: string): boolean {
  return Boolean(env.GROQ_API_KEY) && parseGroqAllowlist(env.GROQ_FREE_MODELS).includes(modelId);
}

export interface GroqBody {
  model: string;
  messages: ChatMessage[];
  stream: true;
  max_completion_tokens: number;
}

/** Field-by-field body: no tools, response formats, search or reasoning overrides. */
export function buildGroqBody(input: {
  model: string;
  messages: ChatMessage[];
  maxTokens: number;
}): GroqBody {
  return {
    model: input.model,
    messages: input.messages.map((m) => ({ role: m.role, content: m.content })),
    stream: true,
    max_completion_tokens: Math.min(Math.max(1, Math.floor(input.maxTokens)), LIMITS.maxOutputTokens),
  };
}

export function groqStreamRequest(apiKey: string, body: GroqBody, signal: AbortSignal): Request {
  if (!isGroqModelId(body.model)) throw new Error('invalid groq model');
  return new Request(`${GROQ_API_BASE}/chat/completions`, {
    method: 'POST',
    headers: {
      authorization: `Bearer ${apiKey}`,
      'content-type': 'application/json',
      accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    redirect: 'manual',
    signal,
  });
}
