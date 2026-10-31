import { ERROR_STATUS, type ErrorBody, type ErrorCode } from '../../shared/contracts/errors';
import type { TurnErrorCode } from '../../shared/contracts/turns';

/** Safe, user-facing messages. Raw provider/database errors are never serialized. */
const MESSAGES: Record<ErrorCode, string> = {
  VALIDATION: 'The request is invalid.',
  KEY_INVALID: 'The provider did not accept this key.',
  AUTH_REQUIRED: 'Sign-in is required.',
  UPSTREAM_ACCOUNT_REQUIRED: 'The AI provider account needs attention.',
  FORBIDDEN: 'Access is denied.',
  NOT_FOUND: 'Not found.',
  REVISION_CONFLICT: 'This item changed on another device. Refresh and try again.',
  BUSY: 'Another request is in progress.',
  IDEMPOTENCY_CONFLICT: 'This request ID was already used with different content.',
  MEMORY_LIMIT: 'Memory is full. Delete or shorten a note first.',
  PAYLOAD_TOO_LARGE: 'The request is too large.',
  CONTEXT_LIMIT:
    'The conversation is too long for this model. Start a new chat, shorten the message or remove an attachment.',
  ATTACHMENT_TOO_LARGE: 'An attachment is too large or there are too many attachments.',
  ATTACHMENT_UNSUPPORTED: 'This attachment type is not supported.',
  EXPORT_TOO_LARGE:
    'Your history is larger than one backup file allows. Delete some conversations and try again.',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported content type.',
  LOCAL_QUOTA: 'The local usage limit has been reached.',
  PROVIDER_RATE_LIMIT: 'The AI provider rate limit was reached.',
  PROVIDER_ERROR: 'The AI provider returned an error.',
  PROVIDER_EMPTY: 'The AI provider returned an empty answer.',
  MODEL_UNAVAILABLE: 'The selected model is not available.',
  PAID_UNAVAILABLE: 'Paid models are not available right now.',
  STORAGE_UNAVAILABLE: 'Storage is temporarily unavailable.',
  PROVIDER_TIMEOUT: 'The AI provider did not respond in time.',
  STORAGE_LIMIT: 'Storage limit reached. Delete conversations to keep your history exportable.',
};

const RETRYABLE = new Set<ErrorCode>([
  'PAID_UNAVAILABLE',
  'BUSY',
  'PROVIDER_RATE_LIMIT',
  'PROVIDER_ERROR',
  'PROVIDER_EMPTY',
  'STORAGE_UNAVAILABLE',
  'PROVIDER_TIMEOUT',
]);

export class ApiError extends Error {
  readonly code: ErrorCode;
  constructor(code: ErrorCode) {
    super(code);
    this.code = code;
  }
}

export function errorResponse(code: ErrorCode, requestId: string): Response {
  const body: ErrorBody = {
    error: { code, message: MESSAGES[code], request_id: requestId, retryable: RETRYABLE.has(code) },
  };
  return new Response(JSON.stringify(body), {
    status: ERROR_STATUS[code],
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}

const TURN_ONLY_MESSAGES: Record<Exclude<TurnErrorCode, ErrorCode>, string> = {
  OUTPUT_LIMIT: 'The answer reached the maximum length and was stopped.',
  LEASE_EXPIRED: 'The answer was interrupted before it finished.',
  CANCELLED: 'The answer was stopped.',
  CLIENT_DISCONNECTED: 'The connection closed before the answer finished.',
};

/** Safe message for any turn error code (never the raw provider text). */
export function turnErrorMessage(code: TurnErrorCode): string {
  return code in MESSAGES
    ? MESSAGES[code as ErrorCode]
    : TURN_ONLY_MESSAGES[code as Exclude<TurnErrorCode, ErrorCode>];
}
