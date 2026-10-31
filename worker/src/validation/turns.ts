import type { TextAttachmentInput } from '../../../shared/contracts/conversations';
import { LIMITS } from '../../../shared/limits';
import { parseAttachments } from './attachments';
import { hasOnlyKeys, isOneOf, isPlainObject, isRevision, type Parsed } from './common';
import { codePointLength, isUuid, isWellFormedText } from './text';

export const PROVIDER_IDS = ['openrouter', 'gemini', 'groq'] as const;

export interface TurnRequest {
  requestId: string;
  text: string;
  modelId: string;
  providerId: (typeof PROVIDER_IDS)[number];
  expectedRevision: number;
  retryOf: string | null;
  attachments: TextAttachmentInput[];
}

const KEYS = [
  'request_id',
  'text',
  'model_id',
  'provider_id',
  'expected_revision',
  'retry_of',
  'attachments',
] as const;

/**
 * POST /api/v1/conversations/:id/turns body. Text is stored as typed (not
 * trimmed) but must contain non-whitespace and be <= 12,000 code points.
 * Model policy (free registry) is checked separately against a fresh snapshot.
 */
export function parseTurnRequest(body: unknown): Parsed<TurnRequest> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, KEYS)) return { ok: false };
  const { request_id, text, model_id, provider_id, expected_revision, retry_of, attachments } = body;
  if (!isUuid(request_id) || !isRevision(expected_revision)) return { ok: false };
  if (typeof text !== 'string' || text.trim() === '' || codePointLength(text) > LIMITS.promptMaxChars) {
    return { ok: false };
  }
  if (!isWellFormedText(text)) return { ok: false };
  if (typeof model_id !== 'string' || model_id === '' || model_id.length > LIMITS.modelIdMaxChars)
    return { ok: false };
  const providerId = provider_id === undefined ? 'openrouter' : provider_id;
  if (!isOneOf(providerId, PROVIDER_IDS)) return { ok: false };
  if (retry_of !== undefined && retry_of !== null && !isUuid(retry_of)) return { ok: false };
  const parsedAttachments = parseAttachments(attachments);
  if (!parsedAttachments.ok) return { ok: false };
  return {
    ok: true,
    value: {
      requestId: request_id,
      text,
      modelId: model_id,
      providerId,
      expectedRevision: expected_revision,
      retryOf: retry_of ?? null,
      attachments: parsedAttachments.value,
    },
  };
}
