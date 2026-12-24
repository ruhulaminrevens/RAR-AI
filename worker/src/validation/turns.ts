import type { AttachmentInput } from '../../../shared/contracts/conversations';
import { LIMITS } from '../../../shared/limits';
import { CONFIRM_KINDS, type SecretOverride } from '../../../shared/router/secretGuard';
import type { SecretKind } from '../../../shared/router/dataClass';
import { CONFIRMATION_TOKEN_MAX_CHARS } from '../services/paid/confirmation';
import { parseAttachments } from './attachments';
import { hasOnlyKeys, isOneOf, isPlainObject, isRevision, type Parsed } from './common';
import { codePointLength, isUuid, isWellFormedText } from './text';

export const PROVIDER_IDS = ['openrouter', 'gemini', 'groq', 'cloudflare'] as const;

export interface TurnRequest {
  requestId: string;
  text: string;
  modelId: string;
  providerId: (typeof PROVIDER_IDS)[number];
  expectedRevision: number;
  retryOf: string | null;
  attachments: AttachmentInput[];
  /** Ask-mode paid confirmation token (ADR10); checked only when the server routes the turn to paid. */
  paidConfirmation?: string | null;
  /** T87c: the owner chose an approved paid model; always confirmed, never for members or images. */
  paidOnRequest?: boolean;
  /** T128a: "not a secret — send" for Confirm-tier kinds, bound to the exact text hash. */
  secretOverride?: SecretOverride;
  /** T153: the person picked Auto in Chat; a provider that is cooling is refused before acceptance. */
  auto?: boolean;
}

const KEYS = [
  'request_id',
  'text',
  'model_id',
  'provider_id',
  'expected_revision',
  'retry_of',
  'attachments',
  'paid_confirmation',
  'paid_on_request',
  'secret_override',
  'auto',
] as const;

/** {kinds: 1–3 distinct Confirm-tier kinds, text_sha256: 64 lowercase hex}; anything else is invalid. */
function parseSecretOverride(value: unknown): SecretOverride | null | undefined {
  if (value === undefined || value === null) return undefined;
  if (!isPlainObject(value) || !hasOnlyKeys(value, ['kinds', 'text_sha256'] as const)) return null;
  const { kinds, text_sha256 } = value;
  if (typeof text_sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(text_sha256)) return null;
  if (!Array.isArray(kinds) || kinds.length < 1 || kinds.length > CONFIRM_KINDS.length) return null;
  if (!kinds.every((k) => isOneOf(k, CONFIRM_KINDS)) || new Set(kinds).size !== kinds.length) return null;
  return { kinds: kinds as SecretKind[], textSha256: text_sha256 };
}

/**
 * POST /api/v1/conversations/:id/turns body. Text is stored as typed (not
 * trimmed) but must contain non-whitespace and be <= 12,000 code points.
 * Model policy (free registry) is checked separately against a fresh snapshot.
 */
export function parseTurnRequest(body: unknown): Parsed<TurnRequest> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, KEYS)) return { ok: false };
  const {
    request_id,
    text,
    model_id,
    provider_id,
    expected_revision,
    retry_of,
    attachments,
    paid_confirmation,
    paid_on_request,
    secret_override,
    auto,
  } = body;
  const secretOverride = parseSecretOverride(secret_override);
  if (secretOverride === null) return { ok: false };
  if (paid_on_request !== undefined && paid_on_request !== true) return { ok: false };
  if (auto !== undefined && auto !== true) return { ok: false };
  if (auto === true && paid_on_request === true) return { ok: false };
  if (paid_on_request === true && provider_id !== undefined && provider_id !== 'openrouter')
    return { ok: false };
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
  if (
    paid_confirmation !== undefined &&
    paid_confirmation !== null &&
    (typeof paid_confirmation !== 'string' ||
      paid_confirmation === '' ||
      paid_confirmation.length > CONFIRMATION_TOKEN_MAX_CHARS)
  ) {
    return { ok: false };
  }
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
      ...(typeof paid_confirmation === 'string' ? { paidConfirmation: paid_confirmation } : {}),
      ...(paid_on_request === true ? { paidOnRequest: true } : {}),
      ...(secretOverride ? { secretOverride } : {}),
      ...(auto === true ? { auto: true } : {}),
    },
  };
}
