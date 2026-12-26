/** Canonical safe error codes from docs/04_TRD.md "Common API rules". */
export const ERROR_STATUS = {
  VALIDATION: 400,
  KEY_INVALID: 400,
  AUTH_REQUIRED: 401,
  /** Machine routes (T30): the device credential was revoked by the owner. */
  DEVICE_REVOKED: 401,
  UPSTREAM_ACCOUNT_REQUIRED: 402,
  PAID_BUDGET_EXHAUSTED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  REVISION_CONFLICT: 409,
  BUSY: 409,
  IDEMPOTENCY_CONFLICT: 409,
  P3_BLOCKED: 422,
  MEMORY_SECRET: 422,
  MEMORY_LIMIT: 409,
  DECISION_LIMIT: 409,
  PAID_CONFIRMATION_REQUIRED: 409,
  PAID_CONFIRMATION_INVALID: 409,
  MEMBER_LIMIT: 409,
  MEMBER_EXISTS: 409,
  POOL_EXCEEDED: 409,
  /** T30: the user already has 3 active paired computers. */
  DEVICE_LIMIT: 409,
  /** T30: the owner has not confirmed this pairing yet (the companion keeps polling). */
  PAIRING_PENDING: 409,
  /** T30/T31: the companion's manifest or local policy changed and needs review. */
  POLICY_CHANGED: 409,
  /** T31: this exact action needs a one-time owner approval first. */
  APPROVAL_REQUIRED: 409,
  /** T31/T33: the claim (fence or lease) is no longer current; nothing was authorized. */
  STALE_FENCE: 409,
  /** T31: the task has an action with an unknown outcome; reconcile before continuing. */
  OUTCOME_UNKNOWN: 409,
  /** T31: the task's tool-attempt or active-time budget is used up. */
  BUDGET_EXHAUSTED: 409,
  /** T33: ten tasks already wait in the queue. */
  TASK_BUSY: 409,
  PAYLOAD_TOO_LARGE: 413,
  CONTEXT_LIMIT: 413,
  ATTACHMENT_TOO_LARGE: 413,
  EXPORT_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  ATTACHMENT_UNSUPPORTED: 422,
  /** T128a: the message contains an API key, private key or login token; it is never sent. */
  SECRET_BLOCKED: 422,
  /** T128a: a possible card, password or account number; send again with a matching confirmation. */
  SECRET_CONFIRM_REQUIRED: 422,
  /** T31: the tool is not in the registry or not offered by this computer. */
  UNSUPPORTED_TOOL: 422,
  /** T32/T34: the model's answer is not a valid final answer or plan; nothing runs. */
  MODEL_PLAN_INVALID: 422,
  LOCAL_QUOTA: 429,
  PROVIDER_RATE_LIMIT: 429,
  PAID_DAILY_CAP: 429,
  PAID_FAMILY_CAP: 402,
  PROVIDER_ERROR: 502,
  PROVIDER_EMPTY: 502,
  MODEL_UNAVAILABLE: 503,
  PAID_UNAVAILABLE: 503,
  STORAGE_UNAVAILABLE: 503,
  PROVIDER_TIMEOUT: 504,
  STORAGE_LIMIT: 507,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

/**
 * Ask-mode paid fallback (docs/04_TRD.md ADR10): the free path is ruled out and
 * the owner must confirm this paid model and worst-case estimate. Resending the
 * same request with `paid_confirmation` set to the token proceeds; the token is
 * bound to the request ID, conversation revision, model, estimate and expiry and
 * works once.
 */
export interface PaidConfirmationDetails {
  model_id: string;
  estimate_micro_usd: number;
  /** Monthly budget minus this month's committed paid spending, in micro-USD. */
  budget_remaining: number;
  confirmation_token: string;
  expires_at: number;
}

/**
 * SECRET_BLOCKED / SECRET_CONFIRM_REQUIRED (T128a): what was found, never where or what it was.
 * `kinds[i]` was found `counts[i]` times in the message and its attachment texts together.
 */
export interface SecretFindingDetails {
  kinds: ('api_key' | 'private_key' | 'bearer_token' | 'card_number' | 'password' | 'account_number')[];
  counts: number[];
}

export type ErrorDetails = PaidConfirmationDetails | SecretFindingDetails;

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    request_id: string;
    retryable: boolean;
    /** PaidConfirmationDetails on PAID_CONFIRMATION_REQUIRED; SecretFindingDetails on SECRET_*. */
    details?: ErrorDetails;
  };
}
