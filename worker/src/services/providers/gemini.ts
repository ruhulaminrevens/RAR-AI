/**
 * Gemini Developer API boundary (docs/04_TRD.md optional providers, T95).
 * The origin and API version are constants; the API key travels only in the
 * x-goog-api-key header (never in the URL, where it could be logged).
 *
 * Free-only rule for Gemini: the Gemini API does not publish machine-readable
 * prices, so a model is usable only when the operator listed it in
 * GEMINI_FREE_MODELS (checked against the official pricing page, which marks
 * it "Free of charge" on the Free Tier) and the key belongs to a project
 * without billing. No tools, Search grounding, code execution or URL context
 * are ever requested.
 */
import type { ModelEntry } from '../../../../shared/contracts/models';
import { LIMITS } from '../../../../shared/limits';
import type { ChatMessage } from './openrouter';

export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta';

/** Gemini model codes, e.g. gemini-3.8-flash or gemini-3.5-flash-lite. */
const GEMINI_MODEL_RE = /^gemini-[0-9][0-9a-z.]*(?:-[a-z0-9.]+)*$/;
const GEMINI_ID_MAX = 64;

export function isGeminiModelId(id: string): boolean {
  return id.length <= GEMINI_ID_MAX && GEMINI_MODEL_RE.test(id);
}

/** Operator allowlist (comma-separated); anything not Gemini-shaped is dropped. */
export function parseGeminiAllowlist(raw: string | undefined): string[] {
  if (!raw) return [];
  const ids = raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s !== '' && isGeminiModelId(s));
  return [...new Set(ids)];
}

/** gemini-3.8-flash -> "Gemini 3.8 Flash"; gemini-3.5-flash-lite -> "Gemini 3.5 Flash Lite". */
export function geminiLabel(id: string): string {
  return id
    .split('-')
    .map((part) => (/^[a-z]/.test(part) ? part.charAt(0).toUpperCase() + part.slice(1) : part))
    .join(' ');
}

export interface GeminiEnv {
  GEMINI_API_KEY?: string;
  GEMINI_FREE_MODELS?: string;
}

/** Registry entries for Gemini: empty unless both the secret and the allowlist are set. */
export function geminiModels(env: GeminiEnv): ModelEntry[] {
  if (!env.GEMINI_API_KEY) return [];
  return parseGeminiAllowlist(env.GEMINI_FREE_MODELS).map((id) => ({
    id,
    label: geminiLabel(id),
    provider_id: 'gemini',
    input_modalities: ['text'],
    free: true,
  }));
}

export function isGeminiModelAllowed(env: GeminiEnv, modelId: string): boolean {
  return Boolean(env.GEMINI_API_KEY) && parseGeminiAllowlist(env.GEMINI_FREE_MODELS).includes(modelId);
}

export interface GeminiBody {
  systemInstruction?: { parts: { text: string }[] };
  contents: { role: 'user' | 'model'; parts: { text: string }[] }[];
  generationConfig: { maxOutputTokens: number };
}

/**
 * The only body sent to streamGenerateContent. Built field by field from typed
 * values, so no caller object can add tools, safety overrides, cached content
 * or grounding.
 */
export function buildGeminiBody(input: { messages: ChatMessage[]; maxTokens: number }): GeminiBody {
  const system = input.messages
    .filter((m) => m.role === 'system')
    .map((m) => m.content)
    .join('\n\n');
  const contents = input.messages
    .filter((m) => m.role !== 'system')
    .map((m) => ({
      role: m.role === 'assistant' ? ('model' as const) : ('user' as const),
      parts: [{ text: m.content }],
    }));
  return {
    ...(system ? { systemInstruction: { parts: [{ text: system }] } } : {}),
    contents,
    generationConfig: {
      maxOutputTokens: Math.min(Math.max(1, Math.floor(input.maxTokens)), LIMITS.maxOutputTokens),
    },
  };
}

export function geminiStreamRequest(
  apiKey: string,
  model: string,
  body: GeminiBody,
  signal: AbortSignal,
): Request {
  if (!isGeminiModelId(model)) throw new Error('invalid gemini model');
  return new Request(`${GEMINI_API_BASE}/models/${model}:streamGenerateContent?alt=sse`, {
    method: 'POST',
    headers: {
      'x-goog-api-key': apiKey,
      'content-type': 'application/json',
      accept: 'text/event-stream',
    },
    body: JSON.stringify(body),
    redirect: 'manual',
    signal,
  });
}
