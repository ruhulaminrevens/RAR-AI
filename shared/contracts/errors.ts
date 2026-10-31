/** Canonical safe error codes from docs/04_TRD.md "Common API rules". */
export const ERROR_STATUS = {
  VALIDATION: 400,
  AUTH_REQUIRED: 401,
  UPSTREAM_ACCOUNT_REQUIRED: 402,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  REVISION_CONFLICT: 409,
  BUSY: 409,
  IDEMPOTENCY_CONFLICT: 409,
  MEMORY_LIMIT: 409,
  PAYLOAD_TOO_LARGE: 413,
  EXPORT_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  LOCAL_QUOTA: 429,
  PROVIDER_RATE_LIMIT: 429,
  PROVIDER_ERROR: 502,
  PROVIDER_EMPTY: 502,
  MODEL_UNAVAILABLE: 503,
  STORAGE_UNAVAILABLE: 503,
  PROVIDER_TIMEOUT: 504,
  STORAGE_LIMIT: 507,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export interface ErrorBody {
  error: {
    code: ErrorCode;
    message: string;
    request_id: string;
    retryable: boolean;
  };
}
