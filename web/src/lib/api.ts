/**
 * Same-origin API client (docs/04_TRD.md "Common API rules", docs/02_AppFlow.md F01).
 * - `redirect: 'manual'`: an expired Cloudflare Access session answers API calls
 *   with a redirect to the login page; that is reported as AUTH_REQUIRED instead
 *   of following it and parsing HTML.
 * - Anything that is not the JSON envelope is never rendered or trusted.
 * - No tokens are stored in the browser; Access owns its cookie.
 */
import type {
  ErrorCode,
  PaidConfirmationDetails,
  SecretFindingDetails,
} from '../../../shared/contracts/errors';

export type ClientErrorCode = ErrorCode | 'NETWORK' | 'UNKNOWN';

export class ApiFailure extends Error {
  constructor(
    readonly code: ClientErrorCode,
    readonly status: number,
    readonly requestId: string | null,
    readonly retryable: boolean,
    /** Only for PAID_CONFIRMATION_REQUIRED (model, estimate, budget left, one-time token). */
    readonly details: PaidConfirmationDetails | null = null,
    /** Only for SECRET_BLOCKED / SECRET_CONFIRM_REQUIRED (T128a/T128b): kinds and counts, never text. */
    readonly secret: SecretFindingDetails | null = null,
  ) {
    super(code);
  }
}

/** Accepts the server's confirmation details only when every field has the expected type. */
export function confirmationDetails(value: unknown): PaidConfirmationDetails | null {
  if (typeof value !== 'object' || value === null) return null;
  const d = value as Record<string, unknown>;
  return typeof d.model_id === 'string' &&
    typeof d.confirmation_token === 'string' &&
    typeof d.estimate_micro_usd === 'number' &&
    typeof d.budget_remaining === 'number' &&
    typeof d.expires_at === 'number'
    ? {
        model_id: d.model_id,
        confirmation_token: d.confirmation_token,
        estimate_micro_usd: d.estimate_micro_usd,
        budget_remaining: d.budget_remaining,
        expires_at: d.expires_at,
      }
    : null;
}

const SECRET_KINDS: readonly SecretFindingDetails['kinds'][number][] = [
  'api_key',
  'private_key',
  'bearer_token',
  'card_number',
  'password',
  'account_number',
];

/** Accepts SECRET_* details only as known kinds with positive whole counts, one per kind. */
export function secretFindingDetails(value: unknown): SecretFindingDetails | null {
  if (typeof value !== 'object' || value === null) return null;
  const { kinds, counts } = value as Record<string, unknown>;
  if (!Array.isArray(kinds) || !Array.isArray(counts) || kinds.length === 0) return null;
  if (kinds.length !== counts.length || kinds.length > SECRET_KINDS.length) return null;
  if (new Set(kinds).size !== kinds.length) return null;
  if (!kinds.every((k) => SECRET_KINDS.includes(k as never))) return null;
  if (!counts.every((n) => Number.isInteger(n) && (n as number) > 0 && (n as number) < 10_000)) return null;
  return { kinds: kinds as SecretFindingDetails['kinds'], counts: counts as number[] };
}

const isSecretCode = (code: string) => code === 'SECRET_BLOCKED' || code === 'SECRET_CONFIRM_REQUIRED';

interface Envelope<T> {
  data?: T;
  error?: { code: ErrorCode; request_id?: string; retryable?: boolean; details?: unknown };
}

export async function apiFetch(path: string, init: RequestInit = {}): Promise<Response> {
  if (!path.startsWith('/api/')) throw new ApiFailure('UNKNOWN', 0, null, false);
  const headers = new Headers(init.headers);
  if (init.body !== undefined && !headers.has('content-type'))
    headers.set('content-type', 'application/json');
  headers.set('accept', headers.get('accept') ?? 'application/json');
  let res: Response;
  try {
    res = await fetch(path, {
      ...init,
      headers,
      credentials: 'same-origin',
      redirect: 'manual',
      cache: 'no-store',
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    throw new ApiFailure('NETWORK', 0, null, true);
  }
  // Access session expiry: redirect to the identity provider (opaque in manual mode).
  if (res.type === 'opaqueredirect' || (res.status >= 300 && res.status < 400)) {
    throw new ApiFailure('AUTH_REQUIRED', 401, null, false);
  }
  return res;
}

export async function readEnvelope<T>(res: Response): Promise<T> {
  const contentType = res.headers.get('content-type') ?? '';
  const requestId = res.headers.get('x-request-id');
  if (!contentType.includes('application/json')) {
    // An HTML page here means the gateway intercepted the call (e.g. login page): never render it.
    throw new ApiFailure(res.status === 403 ? 'FORBIDDEN' : 'AUTH_REQUIRED', res.status, requestId, false);
  }
  let body: Envelope<T>;
  try {
    body = (await res.json()) as Envelope<T>;
  } catch {
    throw new ApiFailure('UNKNOWN', res.status, requestId, false);
  }
  if (!res.ok || body.error) {
    const code = body.error?.code ?? 'UNKNOWN';
    throw new ApiFailure(
      code,
      res.status,
      body.error?.request_id ?? requestId,
      body.error?.retryable ?? false,
      code === 'PAID_CONFIRMATION_REQUIRED' ? confirmationDetails(body.error?.details) : null,
      isSecretCode(code) ? secretFindingDetails(body.error?.details) : null,
    );
  }
  return body.data as T;
}

export async function apiJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  return readEnvelope<T>(await apiFetch(path, init));
}

export function apiSend<T>(
  path: string,
  method: 'POST' | 'PATCH' | 'PUT' | 'DELETE',
  body: unknown,
): Promise<T> {
  return apiJson<T>(path, { method, body: JSON.stringify(body) });
}

/** Fixed Access logout path (never a user-supplied redirect). */
export const ACCESS_LOGOUT_PATH = '/cdn-cgi/access/logout';
