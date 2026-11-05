import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../../worker/src/index';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;

async function call(path: string, authenticated: boolean) {
  const headers: Record<string, string> = {};
  if (authenticated) headers['cf-access-jwt-assertion'] = await signer.sign({});
  return handleRequest(new Request(`https://rar-ai.example.workers.dev${path}`, { headers }), env, {
    getKey: signer.getKey,
  });
}

describe('worker routing (T01/T02/T04 foundation)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES ('44444444-4444-4444-8444-444444444444', ?1, 'owner', 1)",
      ).bind(OWNER_SUB),
    ]);
  });

  it('authenticates before routing: unknown API paths return 401 to anonymous callers', async () => {
    const res = await call('/api/v1/does-not-exist', false);
    expect(res.status).toBe(401);
    expect(res.headers.get('content-type')).toContain('application/json');
  });

  it('returns a JSON 404 envelope for unknown API paths, never HTML', async () => {
    const res = await call('/api/v1/does-not-exist', true);
    expect(res.status).toBe(404);
    expect(res.headers.get('content-type')).toContain('application/json');
    expect(res.headers.get('cache-control')).toBe('no-store');
    const body = (await res.json()) as { error: { code: string; request_id: string; retryable: boolean } };
    expect(body.error.code).toBe('NOT_FOUND');
    expect(body.error.retryable).toBe(false);
    expect(body.error.request_id).toBe(res.headers.get('x-request-id'));
  });

  it('applies security headers to API responses', async () => {
    const res = await call('/api', false);
    const csp = res.headers.get('content-security-policy') ?? '';
    expect(csp).toContain("default-src 'self'");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toContain("object-src 'none'");
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
  });
});
