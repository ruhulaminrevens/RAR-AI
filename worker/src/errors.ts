import {
  ERROR_STATUS,
  type ErrorBody,
  type ErrorCode,
  type ErrorDetails,
} from '../../shared/contracts/errors';
import type { TurnErrorCode } from '../../shared/contracts/turns';

/** Safe, user-facing messages. Raw provider/database errors are never serialized. */
const MESSAGES: Record<ErrorCode, string> = {
  VALIDATION: 'The request is invalid.',
  KEY_INVALID: 'The provider did not accept this key.',
  AUTH_REQUIRED: 'Sign-in is required.',
  DEVICE_REVOKED: 'This computer was removed. Pair it again from the computer.',
  UPSTREAM_ACCOUNT_REQUIRED: 'The AI provider account needs attention.',
  PAID_BUDGET_EXHAUSTED: "This month's paid budget does not cover this answer.",
  FORBIDDEN: 'Access is denied.',
  NOT_FOUND: 'Not found.',
  REVISION_CONFLICT: 'This item changed on another device. Refresh and try again.',
  BUSY: 'Another request is in progress.',
  IDEMPOTENCY_CONFLICT: 'This request ID was already used with different content.',
  P3_BLOCKED: 'Sensitive text blocked before the model request.',
  MEMORY_SECRET: 'Remove sensitive information before saving to memory.',
  MEMORY_LIMIT: 'Memory is full. Delete or shorten a note first.',
  DECISION_LIMIT: 'Decision Memory is full. Delete a record first.',
  PAID_CONFIRMATION_REQUIRED: 'Free models are used up. Confirm to answer with a paid model.',
  PAID_CONFIRMATION_INVALID: 'This paid confirmation is no longer valid. Send again to see the current cost.',
  MEMBER_LIMIT: 'The member limit (10) has been reached.',
  MEMBER_EXISTS: 'This email address is already in use.',
  POOL_EXCEEDED: "The members' daily limits would exceed the free pool.",
  DEVICE_LIMIT: 'Three computers are already paired. Remove one first.',
  PAIRING_PENDING: 'Waiting for the owner to confirm this computer.',
  POLICY_CHANGED: 'The computer’s workspaces or local policy changed. Review them before continuing.',
  APPROVAL_REQUIRED: 'This action needs your approval first.',
  STALE_FENCE: 'This task is no longer assigned to this run. Nothing was started.',
  OUTCOME_UNKNOWN: 'An earlier action has an unknown outcome. Check it before continuing.',
  BUDGET_EXHAUSTED: 'This task has used its tool or time budget.',
  TASK_BUSY: 'Ten tasks are already waiting. Wait for one to finish or cancel one.',
  UNSUPPORTED_TOOL: 'This tool is not supported on this computer.',
  MODEL_PLAN_INVALID: 'The AI answer was not a valid plan. Nothing was run.',
  PAYLOAD_TOO_LARGE: 'The request is too large.',
  CONTEXT_LIMIT:
    'The conversation is too long for this model. Start a new chat, shorten the message or remove an attachment.',
  ATTACHMENT_TOO_LARGE: 'An attachment is too large or there are too many attachments.',
  ATTACHMENT_UNSUPPORTED: 'This attachment type is not supported.',
  EXPORT_TOO_LARGE:
    'Your history is larger than one backup file allows. Delete some conversations and try again.',
  UNSUPPORTED_MEDIA_TYPE: 'Unsupported content type.',
  LOCAL_QUOTA: 'The local usage limit has been reached.',
  PROVIDER_RATE_LIMIT: 'The AI provider is busy or its rate limit was reached.',
  PAID_DAILY_CAP: "Today's paid answer limit has been reached.",
  PAID_FAMILY_CAP: "This AI provider's monthly paid limit has been reached.",
  PROVIDER_ERROR: 'The AI provider returned an error.',
  PROVIDER_EMPTY: 'The AI provider returned an empty answer.',
  MODEL_UNAVAILABLE: 'The selected model is not available.',
  PAID_UNAVAILABLE: 'Paid models are not available right now.',
  STORAGE_UNAVAILABLE: 'Storage is temporarily unavailable.',
  PROVIDER_TIMEOUT: 'The AI provider did not respond in time.',
  STORAGE_LIMIT: 'Storage limit reached. Delete conversations to keep your history exportable.',
  SECRET_BLOCKED: 'This message contains a key or token. Remove it before sending; it was not sent or saved.',
  SECRET_CONFIRM_REQUIRED:
    'This message may contain a card, password or account number. Remove it, or confirm it is not a secret.',
};

const RETRYABLE = new Set<ErrorCode>([
  'PAIRING_PENDING',
  'PAID_UNAVAILABLE',
  'BUSY',
  'PROVIDER_RATE_LIMIT',
  'PROVIDER_ERROR',
  'PROVIDER_EMPTY',
  'STORAGE_UNAVAILABLE',
  'PROVIDER_TIMEOUT',
]);

const DETAIL_CODES = new Set<ErrorCode>([
  'PAID_CONFIRMATION_REQUIRED',
  'SECRET_BLOCKED',
  'SECRET_CONFIRM_REQUIRED',
]);

export class ApiError extends Error {
  readonly code: ErrorCode;
  /** Safe structured data for PAID_CONFIRMATION_REQUIRED and SECRET_* only. */
  readonly details: ErrorDetails | undefined;
  constructor(code: ErrorCode, details?: ErrorDetails) {
    super(code);
    this.code = code;
    this.details = details;
  }
}

export function errorResponse(code: ErrorCode, requestId: string, details?: ErrorDetails): Response {
  const body: ErrorBody = {
    error: {
      code,
      message: MESSAGES[code],
      request_id: requestId,
      retryable: RETRYABLE.has(code),
      ...(details && DETAIL_CODES.has(code) ? { details } : {}),
    },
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
