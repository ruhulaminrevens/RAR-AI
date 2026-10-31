/**
 * Same-origin API client (docs/04_TRD.md "Common API rules", docs/02_AppFlow.md F01).
 * - `redirect: 'manual'`: an expired Cloudflare Access session answers API calls
 *   with a redirect to the login page; that is reported as AUTH_REQUIRED instead
 *   of following it and parsing HTML.
 * - Anything that is not the JSON envelope is never rendered or trusted.
 * - No tokens are stored in the browser; Access owns its cookie.
 */
import type { ErrorCode } from '../../../shared/contracts/errors';

export type ClientErrorCode = ErrorCode | 'NETWORK' | 'UNKNOWN';

export class ApiFailure extends Error {
  constructor(
    readonly code: ClientErrorCode,
    readonly status: number,
    readonly requestId: string | null,
    readonly retryable: boolean,
  ) {
    super(code);
  }
}

interface Envelope<T> {
  data?: T;
  error?: { code: ErrorCode; request_id?: string; retryable?: boolean };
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

async function readEnvelope<T>(res: Response): Promise<T> {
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
