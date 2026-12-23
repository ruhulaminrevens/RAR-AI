import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../../worker/src/index';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER_ID = '55555555-5555-4555-8555-555555555555';
const HOST = 'https://rar-ai.example.workers.dev';
// Must equal APP_ORIGIN in wrangler.jsonc (local development value).
const APP_ORIGIN = 'http://localhost:8787';

let signer: TestSigner;

interface ApiBody {
  data?: Record<string, unknown>;
  error?: { code: string; retryable: boolean };
}

interface CallOpts {
  method?: string;
  body?: unknown;
  rawBody?: string;
  token?: string | null;
  headers?: Record<string, string>;
}

async function call(path: string, opts: CallOpts = {}) {
  const method = opts.method ?? 'GET';
  const headers = new Headers();
  const token = opts.token === undefined ? await signer.sign({}) : opts.token;
  if (token !== null) headers.set('cf-access-jwt-assertion', token);
  if (method !== 'GET') {
    headers.set('origin', APP_ORIGIN);
    headers.set('content-type', 'application/json');
    headers.set('sec-fetch-site', 'same-origin');
  }
  // An empty override removes the header entirely (e.g. "missing Origin").
  for (const [name, value] of Object.entries(opts.headers ?? {})) {
    if (value === '') headers.delete(name);
    else headers.set(name, value);
  }
  const init: RequestInit = { method, headers };
  if (opts.rawBody !== undefined) init.body = opts.rawBody;
  else if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const res = await handleRequest(new Request(`${HOST}${path}`, init), env, { getKey: signer.getKey });
  const text = await res.text();
  return { status: res.status, res, body: JSON.parse(text) as ApiBody };
}

const patch = (body: unknown, extra: Omit<CallOpts, 'method' | 'body'> = {}) =>
  call('/api/v1/settings', { method: 'PATCH', body, ...extra });

async function storedSettings() {
  return env.DB.prepare('SELECT theme, locale, revision FROM settings WHERE owner_id = ?1')
    .bind(OWNER_ID)
    .first();
}

describe('/me and settings persistence (T06)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER_ID, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER_ID),
    ]);
  });

  describe('GET /api/v1/me', () => {
    it('returns the sanitized bootstrap only', async () => {
      const { status, res, body } = await call('/api/v1/me');
      expect(status).toBe(200);
      expect(body).toEqual({
        data: { owner: true, role: 'owner', display_name: 'Owner', photo_version: null },
      });
      expect(res.headers.get('cache-control')).toBe('no-store');
      const serialized = JSON.stringify(body);
      expect(serialized).not.toContain(OWNER_SUB);
      expect(serialized).not.toContain(OWNER_ID);
    });

    it('requires a verified Access JWT', async () => {
      expect((await call('/api/v1/me', { token: null })).status).toBe(401);
      expect((await call('/api/v1/me', { token: 'not.a.jwt' })).status).toBe(401);
      const other = await call('/api/v1/me', { token: await signer.sign({}, { subject: 'someone-else' }) });
      expect(other.status).toBe(403);
      expect(other.body.error?.code).toBe('FORBIDDEN');
    });
  });

  describe('GET /api/v1/settings', () => {
    it('returns provisioning defaults (system theme, Bengali, revision 0)', async () => {
      const { status, body } = await call('/api/v1/settings');
      expect(status).toBe(200);
      expect(body).toEqual({ data: { theme: 'system', locale: 'bn', memory_enabled: true, revision: 0 } });
    });

    it('requires a verified Access JWT', async () => {
      expect((await call('/api/v1/settings', { token: null })).status).toBe(401);
    });
  });

  describe('PATCH /api/v1/settings', () => {
    it('updates both preferences and increments the revision', async () => {
      const { status, body } = await patch({ theme: 'dark', locale: 'en', expected_revision: 0 });
      expect(status).toBe(200);
      expect(body).toEqual({ data: { theme: 'dark', locale: 'en', memory_enabled: true, revision: 1 } });
      expect((await call('/api/v1/settings')).body.data).toEqual({
        theme: 'dark',
        locale: 'en',
        memory_enabled: true,
        revision: 1,
      });

      const second = await patch({ theme: 'light', locale: 'bn', expected_revision: 1 });
      expect(second.body.data).toEqual({ theme: 'light', locale: 'bn', memory_enabled: true, revision: 2 });
    });

    it('turns memory off and on without changing other fields; omitting it keeps the value (T77)', async () => {
      const off = await patch({ theme: 'system', locale: 'bn', memory_enabled: false, expected_revision: 0 });
      expect(off.body.data).toEqual({ theme: 'system', locale: 'bn', memory_enabled: false, revision: 1 });
      const keep = await patch({ theme: 'dark', locale: 'bn', expected_revision: 1 });
      expect(keep.body.data).toMatchObject({ theme: 'dark', memory_enabled: false, revision: 2 });
    });

    it('rejects a stale revision with 409 and writes nothing', async () => {
      await patch({ theme: 'dark', locale: 'en', expected_revision: 0 });
      const stale = await patch({ theme: 'light', locale: 'bn', expected_revision: 0 });
      expect(stale.status).toBe(409);
      expect(stale.body.error).toMatchObject({ code: 'REVISION_CONFLICT', retryable: false });
      expect(await storedSettings()).toEqual({ theme: 'dark', locale: 'en', revision: 1 });
    });

    it('lets exactly one of two concurrent writers with the same revision win', async () => {
      const results = await Promise.all([
        patch({ theme: 'dark', locale: 'bn', expected_revision: 0 }),
        patch({ theme: 'light', locale: 'en', expected_revision: 0 }),
      ]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const winner = results.find((r) => r.status === 200);
      const { memory_enabled: _memory, ...stored } = (winner?.body.data ?? {}) as Record<string, unknown>;
      expect(_memory).toBe(true);
      expect(await storedSettings()).toEqual(stored);
    });

    it.each([
      ['invalid theme', { theme: 'blue', locale: 'bn', expected_revision: 0 }],
      ['invalid locale', { theme: 'dark', locale: 'fr', expected_revision: 0 }],
      ['missing expected_revision', { theme: 'dark', locale: 'bn' }],
      ['unknown field', { theme: 'dark', locale: 'bn', expected_revision: 0, revision: 9 }],
      ['owner field from client', { theme: 'dark', locale: 'bn', expected_revision: 0, owner_id: OWNER_ID }],
      [
        'non-boolean memory_enabled (T77)',
        { theme: 'dark', locale: 'bn', memory_enabled: 1, expected_revision: 0 },
      ],
    ])('rejects %s with 400 VALIDATION and writes nothing', async (_name, body) => {
      const res = await patch(body);
      expect(res.status).toBe(400);
      expect(res.body.error?.code).toBe('VALIDATION');
      expect(await storedSettings()).toEqual({ theme: 'system', locale: 'bn', revision: 0 });
    });

    it('rejects malformed JSON with 400', async () => {
      const res = await call('/api/v1/settings', { method: 'PATCH', rawBody: '{"theme":' });
      expect(res.status).toBe(400);
    });

    it('rejects a non-JSON content type with 415', async () => {
      const res = await patch(
        { theme: 'dark', locale: 'bn', expected_revision: 0 },
        { headers: { 'content-type': 'text/plain' } },
      );
      expect(res.status).toBe(415);
      expect(res.body.error?.code).toBe('UNSUPPORTED_MEDIA_TYPE');
    });

    it('rejects an oversized body with 413', async () => {
      const res = await call('/api/v1/settings', {
        method: 'PATCH',
        rawBody: JSON.stringify({
          theme: 'dark',
          locale: 'bn',
          expected_revision: 0,
          pad: 'x'.repeat(20_000),
        }),
      });
      expect(res.status).toBe(413);
      expect(res.body.error?.code).toBe('PAYLOAD_TOO_LARGE');
    });

    it.each([
      ['missing Origin', { origin: '' }],
      ['foreign Origin', { origin: 'https://evil.example' }],
      ['look-alike Origin', { origin: `${APP_ORIGIN}.evil.example` }],
      ['cross-site Fetch Metadata', { 'sec-fetch-site': 'cross-site' }],
    ])('rejects %s with 403 and writes nothing', async (_name, headers) => {
      const res = await call('/api/v1/settings', {
        method: 'PATCH',
        body: { theme: 'dark', locale: 'bn', expected_revision: 0 },
        headers,
      });
      expect(res.status).toBe(403);
      expect(res.body.error?.code).toBe('FORBIDDEN');
      expect(await storedSettings()).toEqual({ theme: 'system', locale: 'bn', revision: 0 });
    });

    it('rejects unauthenticated mutations before any other check', async () => {
      const res = await patch({ theme: 'dark', locale: 'bn', expected_revision: 0 }, { token: null });
      expect(res.status).toBe(401);
      expect(await storedSettings()).toEqual({ theme: 'system', locale: 'bn', revision: 0 });
    });
  });

  it('rejects cross-site Fetch Metadata on reads too', async () => {
    const res = await call('/api/v1/settings', { headers: { 'sec-fetch-site': 'cross-site' } });
    expect(res.status).toBe(403);
  });

  it('returns JSON 404 for unsupported methods on known paths', async () => {
    const res = await call('/api/v1/me', { method: 'DELETE', body: {} });
    expect(res.status).toBe(404);
    expect(res.body.error?.code).toBe('NOT_FOUND');
  });
});
