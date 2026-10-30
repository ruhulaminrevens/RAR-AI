import { exports } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';

describe('worker routing (T01/T02 foundation)', () => {
  it('returns a JSON 404 envelope for unknown API paths, never HTML', async () => {
    const res = await exports.default.fetch('http://localhost/api/v1/does-not-exist');
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { error: { code: string; request_id: string; retryable: boolean } };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.retryable).toBe(false);
    expect(body.error.request_id).toBe(res.headers.get('x-request-id'));
  });

  it('applies security headers to API responses', async () => {
    const res = await exports.default.fetch('http://localhost/api');
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
