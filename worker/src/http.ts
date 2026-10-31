/** Response hardening shared by API and static asset responses (docs/04_TRD.md). */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self'",
  // blob: only for thumbnails of images the owner picked (object URLs created by this app, T81).
  "img-src 'self' blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "manifest-src 'self'",
  "worker-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

export const REQUEST_ID_HEADER = 'x-request-id';

export function withSecurityHeaders(
  response: Response,
  requestId: string,
  privateResponse: boolean,
): Response {
  const secured = new Response(response.body, response);
  const h = secured.headers;
  h.set('content-security-policy', CONTENT_SECURITY_POLICY);
  h.set('x-content-type-options', 'nosniff');
  h.set('x-frame-options', 'DENY');
  h.set('referrer-policy', 'no-referrer');
  h.set('cross-origin-opener-policy', 'same-origin');
  h.set(REQUEST_ID_HEADER, requestId);
  if (privateResponse) {
    h.set('cache-control', 'no-store');
  }
  return secured;
}

export function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify({ data }), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8' },
  });
}
