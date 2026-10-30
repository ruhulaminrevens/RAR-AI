import { ERROR_STATUS, type ErrorBody, type ErrorCode } from '../../shared/contracts/errors';

/** Safe, user-facing messages. Raw provider/database errors are never serialized. */
const MESSAGES: Record<ErrorCode, string> = {
  VALIDATION: 'The request is invalid.',
  AUTH_REQUIRED: 'Sign-in is required.',
  UPSTREAM_ACCOUNT_REQUIRED: 'The AI provider account needs attention.',
  FORBIDDEN: 'Access is denied.',
  NOT_FOUND: 'Not found.',
  REVISION_CONFLICT: 'This item changed on another device. Refresh and try again.',
  BUSY: 'Another request is in progress.',
  IDEMPOTENCY_CONFLICT: 'This request ID was already used with different content.',
  PAYLOAD_TOO_LARGE: 'The request is too large.',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported content type.',
  LOCAL_QUOTA: 'The local usage limit has been reached.',
  PROVIDER_RATE_LIMIT: 'The AI provider rate limit was reached.',
  PROVIDER_ERROR: 'The AI provider returned an error.',
  PROVIDER_EMPTY: 'The AI provider returned an empty answer.',
  MODEL_UNAVAILABLE: 'The selected model is not available.',
  STORAGE_UNAVAILABLE: 'Storage is temporarily unavailable.',
  PROVIDER_TIMEOUT: 'The AI provider did not respond in time.',
};

const RETRYABLE = new Set<ErrorCode>([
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
