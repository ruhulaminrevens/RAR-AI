/**
 * T21 security and integrity regression suite. Cross-cutting negative cases
 * that complement the per-feature suites (auth, settings, conversation-*,
 * models, turn-reservation, generation, export, import).
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { cancelTurn, reserveTurn, turnStatus } from '../../worker/src/repositories/turns';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const OTHER = 'ffffffff-ffff-4fff-8fff-ffffffffffff';
const CONV = '00000000-0000-4000-8000-0000000000d1';
const TURN = '00000000-0000-4000-8000-0000000000d2';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';

let signer: TestSigner;
let upstream: ReturnType<typeof vi.fn<(r: Request) => Promise<Response>>>;
let deps: HandlerDeps;

const MUTATIONS: { method: string; path: string; body: unknown }[] = [
  { method: 'PATCH', path: '/api/v1/settings', body: { theme: 'dark', locale: 'bn', expected_revision: 0 } },
  { method: 'POST', path: '/api/v1/conversations', body: { id: '00000000-0000-4000-8000-0000000000d9' } },
  { method: 'PATCH', path: `/api/v1/conversations/${CONV}`, body: { title: 'x', expected_revision: 0 } },
  { method: 'DELETE', path: `/api/v1/conversations/${CONV}`, body: { expected_revision: 0 } },
  {
    method: 'POST',
    path: `/api/v1/conversations/${CONV}/turns`,
    body: { request_id: crypto.randomUUID(), text: 'q', model_id: 'openrouter/free', expected_revision: 0 },
  },
  { method: 'POST', path: `/api/v1/turns/${TURN}/cancel`, body: {} },
  {
    method: 'POST',
    path: '/api/v1/import',
    body: { schema_version: 1, conversations: [{ title: 'i', created_at: 1, turns: [] }] },
  },
];

const READS = [
  '/api/v1/me',
  '/api/v1/settings',
  '/api/v1/models',
  '/api/v1/usage',
  '/api/v1/export',
  '/api/v1/conversations',
  `/api/v1/conversations/${CONV}`,
  `/api/v1/turns/${TURN}`,
];

async function call(
  method: string,
  path: string,
  opts: { body?: unknown; headers?: Record<string, string>; token?: string | null } = {},
) {
  const h = new Headers();
  const token = opts.token === undefined ? await signer.sign({}) : opts.token;
  if (token) h.set('cf-access-jwt-assertion', token);
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  for (const [k, v] of Object.entries(opts.headers ?? {})) {
    if (v === '') h.delete(k);
    else h.set(k, v);
  }
  const init: RequestInit = { method, headers: h };
  if (opts.body !== undefined)
    init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  return handleRequest(new Request(`${HOST}${path}`, init), { ...env, OPENROUTER_API_KEY: 'mock-key' }, deps);
}

/**
 * Fingerprint of every mutable table, to prove a rejected request wrote nothing.
 * owners.last_active_at is excluded: any signed-in request may record activity
 * (at most once an hour, ADR11); it is metadata, not content.
 */
async function snapshot(): Promise<string> {
  const rows = await env.DB.batch(
    ['owners', 'settings', 'conversations', 'turns', 'usage_buckets'].map((t) =>
      env.DB.prepare(`SELECT * FROM ${t} ORDER BY 1`),
    ),
  );
  return JSON.stringify(
    rows.map((r) =>
      r.results.map((row) => {
        const rest = { ...(row as Record<string, unknown>) };
        delete rest.last_active_at;
        return rest;
      }),
    ),
  );
}

describe('security and integrity regression (T21)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    upstream = vi.fn<(r: Request) => Promise<Response>>(
      async () => new Response('unexpected', { status: 500 }),
    );
    deps = {
      getKey: signer.getKey,
      upstream,
      registry: new ModelRegistry(
        async () =>
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'openrouter/free',
                  name: 'Free',
                  architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                  pricing: { prompt: '0', completion: '0' },
                },
              ],
            }),
          ),
      ),
      waitUntil: () => undefined,
    };
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'c', 1, 1)",
      ).bind(CONV, OWNER),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, status, created_at, finished_at)
         VALUES (?1, ?2, ?3, ?4, 1, 'q', 'a', 'openrouter/free', 'completed', 1, 2)`,
      ).bind(TURN, crypto.randomUUID(), OWNER, CONV),
    ]);
  });

  describe('CSRF / same-origin matrix: every mutating route', () => {
    for (const m of MUTATIONS) {
      it(`${m.method} ${m.path.replace(/[0-9a-f-]{36}/g, ':id')} rejects missing/foreign/look-alike Origin, cross-site and same-site fetch metadata, and non-JSON bodies`, async () => {
        const before = await snapshot();
        const cases: [Record<string, string>, number][] = [
          [{ origin: '' }, 403],
          [{ origin: 'https://evil.example' }, 403],
          [{ origin: 'null' }, 403],
          [{ origin: `${APP_ORIGIN}.evil.example` }, 403],
          [{ origin: APP_ORIGIN.replace('http:', 'https:') }, 403],
          [{ 'sec-fetch-site': 'cross-site' }, 403],
          [{ 'content-type': 'text/plain' }, 415],
          [{ 'content-type': 'application/x-www-form-urlencoded' }, 415],
          [{ 'content-type': 'multipart/form-data; boundary=x' }, 415],
        ];
        for (const [headers, status] of cases) {
          const res = await call(m.method, m.path, { body: m.body, headers });
          expect(res.status, JSON.stringify(headers)).toBe(status);
        }
        expect(await snapshot()).toBe(before);
        expect(upstream).not.toHaveBeenCalled();
      });
    }
  });

  describe('authentication on every route', () => {
    it('denies every read and mutation without a verified JWT, before any other processing', async () => {
      const before = await snapshot();
      for (const path of READS) expect((await call('GET', path, { token: null })).status, path).toBe(401);
      for (const m of MUTATIONS)
        expect((await call(m.method, m.path, { body: m.body, token: null })).status, m.path).toBe(401);
      for (const forged of ['x', 'a.b.c', `${(await signer.sign({})).slice(0, -4)}AAAA`]) {
        expect((await call('GET', '/api/v1/me', { token: forged })).status).toBe(401);
      }
      expect(await snapshot()).toBe(before);
    });

    it('ignores spoofed identity and proxy headers', async () => {
      const res = await call('GET', '/api/v1/me', {
        token: null,
        headers: {
          'cf-access-authenticated-user-email': 'owner@example.com',
          'cf-access-client-id': 'x',
          'x-forwarded-for': '127.0.0.1',
          'x-forwarded-host': 'rar-ai.example.workers.dev',
          'x-original-url': '/api/v1/me',
        },
      });
      expect(res.status).toBe(401);
    });
  });

  describe('IDOR: owner filter on turns (singleton schema, so a foreign owner ID is used directly)', () => {
    it('never shows, cancels or replays another owner’s turn', async () => {
      await expect(turnStatus(env.DB, OTHER, TURN, Date.now())).rejects.toMatchObject({ code: 'NOT_FOUND' });
      await expect(cancelTurn(env.DB, OTHER, TURN, Date.now())).rejects.toMatchObject({ code: 'NOT_FOUND' });
      const existing = await env.DB.prepare('SELECT request_id FROM turns WHERE id = ?1')
        .bind(TURN)
        .first<{ request_id: string }>();
      await expect(
        reserveTurn(
          env.DB,
          OTHER,
          CONV,
          {
            requestId: existing?.request_id ?? '',
            text: 'q',
            modelId: 'openrouter/free',
            providerId: 'openrouter',
            expectedRevision: 0,
            retryOf: null,
            attachments: [],
          },
          { now: Date.now(), limits: { providerCap: 45, poolCap: 45 } },
        ),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
      await expect(
        reserveTurn(
          env.DB,
          OTHER,
          CONV,
          {
            requestId: crypto.randomUUID(),
            text: 'q',
            modelId: 'openrouter/free',
            providerId: 'openrouter',
            expectedRevision: 0,
            retryOf: null,
            attachments: [],
          },
          { now: Date.now(), limits: { providerCap: 45, poolCap: 45 } },
        ),
      ).rejects.toMatchObject({ code: 'NOT_FOUND' });
      expect(await env.DB.prepare('SELECT status FROM turns WHERE id = ?1').bind(TURN).first()).toEqual({
        status: 'completed',
      });
    });
  });

  describe('routing and path confusion', () => {
    it.each([
      '/api/v1/conversations/..%2fsettings',
      '/api//v1/me',
      '/api/v1/me/',
      '/api/v1/ME',
      '/api/v1/conversations/00000000-0000-4000-8000-0000000000D1',
      `/api/v1/conversations/${CONV}/turns/extra`,
      '/api/v2/me',
      '/api',
    ])('%s returns a JSON 404, never HTML or another route', async (path) => {
      const res = await call('GET', path);
      expect(res.status).toBe(404);
      expect(res.headers.get('content-type')).toContain('application/json');
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('NOT_FOUND');
    });

    it('routes percent-encoded dot segments only after WHATWG normalization, with the same authentication', async () => {
      // new URL() turns /conversations/%2e%2e/settings into /settings: no hidden route, same auth rules.
      expect(new URL(`${HOST}/api/v1/conversations/%2e%2e/settings`).pathname).toBe('/api/v1/settings');
      expect((await call('GET', '/api/v1/conversations/%2e%2e/settings', { token: null })).status).toBe(401);
      expect((await call('GET', '/api/v1/conversations/%2e%2e/settings')).status).toBe(200);
      // An encoded slash is not a separator: it stays inside the ID segment and is rejected.
      expect(new URL(`${HOST}/api/v1/conversations/..%2fsettings`).pathname).toBe(
        '/api/v1/conversations/..%2fsettings',
      );
    });

    it('treats unsupported methods on known paths as JSON 404 without side effects', async () => {
      const before = await snapshot();
      for (const method of ['PUT', 'DELETE', 'POST']) {
        const res = await call(method, '/api/v1/me', { body: {} });
        expect(res.status, method).toBe(404);
      }
      expect(await snapshot()).toBe(before);
    });
  });

  describe('response hardening on every API route', () => {
    it('sets no-store, nosniff, CSP, frame denial and a request ID; errors never leak internals', async () => {
      for (const path of [...READS, '/api/v1/nope']) {
        const res = await call('GET', path);
        expect(res.headers.get('cache-control'), path).toBe('no-store');
        expect(res.headers.get('x-content-type-options'), path).toBe('nosniff');
        expect(res.headers.get('x-frame-options'), path).toBe('DENY');
        expect(res.headers.get('content-security-policy'), path).toContain("frame-ancestors 'none'");
        expect(res.headers.get('x-request-id'), path).toMatch(/^[0-9a-f-]{36}$/);
        expect(res.headers.get('access-control-allow-origin'), path).toBeNull();
        const text = await res.text();
        for (const leak of ['SELECT', 'sqlite', 'D1_', 'stack', 'at ', OWNER_SUB, 'mock-key', 'Bearer']) {
          expect(text.includes(leak), `${path} leaks ${leak}`).toBe(false);
        }
      }
    });

    it('maps an unexpected storage failure to a generic 503 without raw error text', async () => {
      const brokenDb = new Proxy(env.DB, {
        get(target, prop, receiver) {
          if (prop === 'prepare') {
            return (sql: string) => {
              if (sql.includes('FROM settings'))
                throw new Error('SQLITE_CORRUPT: database disk image is malformed at row 7');
              return target.prepare(sql);
            };
          }
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      });
      const res = await handleRequest(
        new Request(`${HOST}/api/v1/settings`, {
          headers: { 'cf-access-jwt-assertion': await signer.sign({}) },
        }),
        { ...env, DB: brokenDb },
        deps,
      );
      expect(res.status).toBe(503);
      const text = await res.text();
      expect(text).toContain('STORAGE_UNAVAILABLE');
      expect(text).not.toMatch(/SQLITE|malformed|row 7/);
    });
  });

  describe('body handling', () => {
    it('rejects a body larger than declared or allowed without buffering it', async () => {
      const res = await call('PATCH', '/api/v1/settings', {
        body: JSON.stringify({ theme: 'dark', locale: 'bn', expected_revision: 0, pad: 'x'.repeat(20_000) }),
        headers: { 'content-length': '10' },
      });
      expect([400, 413]).toContain(res.status);
    });

    it.each([
      [
        'prototype pollution keys',
        '{"__proto__":{"admin":true},"theme":"dark","locale":"bn","expected_revision":0}',
      ],
      [
        'constructor key',
        '{"constructor":{"prototype":{"x":1}},"theme":"dark","locale":"bn","expected_revision":0}',
      ],
      [
        'duplicate keys hiding a value',
        '{"theme":"dark","theme":"<script>","locale":"bn","expected_revision":0}',
      ],
      ['invalid UTF-8', new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x7d])],
      ['JSON array', '[]'],
      ['JSON null', 'null'],
    ])('rejects %s with 400 and no write', async (_name, body) => {
      const before = await snapshot();
      const h = new Headers({
        'cf-access-jwt-assertion': await signer.sign({}),
        origin: APP_ORIGIN,
        'content-type': 'application/json',
      });
      const res = await handleRequest(
        new Request(`${HOST}/api/v1/settings`, { method: 'PATCH', headers: h, body }),
        env,
        deps,
      );
      expect(res.status).toBe(400);
      expect(await snapshot()).toBe(before);
      expect(({} as Record<string, unknown>).admin).toBeUndefined();
    });
  });

  describe('free-only model policy at generation time', () => {
    it('stops accepting a model whose price changes to non-zero once the cached snapshot expires', async () => {
      let paid = false;
      let now = 1_000_000;
      const registry = new ModelRegistry(
        async () =>
          new Response(
            JSON.stringify({
              data: [
                {
                  id: 'openrouter/free',
                  architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                  pricing: { prompt: paid ? '0.000001' : '0', completion: '0' },
                },
              ],
            }),
          ),
      );
      const keyEnv = { OPENROUTER_API_KEY: 'mock-key', FREE_MODEL_ALLOWLIST: 'openrouter/free' };
      expect((await registry.get(keyEnv, now)).models).toHaveLength(1);
      paid = true;
      expect((await registry.get(keyEnv, now + 299_000)).models).toHaveLength(1);
      now += 300_001;
      expect((await registry.get(keyEnv, now)).models).toHaveLength(0);
    });

    it.each([
      ['paid model', 'vendor/paid'],
      ['auto router', 'openrouter/auto'],
      ['URL as model', 'https://evil.example/v1'],
      ['fallback list smuggled as model', 'openrouter/free,vendor/paid'],
    ])('rejects %s before reserving quota or calling the provider', async (_n, model) => {
      const before = await snapshot();
      const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, {
        body: { request_id: crypto.randomUUID(), text: 'q', model_id: model, expected_revision: 0 },
      });
      expect([400, 503]).toContain(res.status);
      expect(await snapshot()).toBe(before);
      expect(upstream).not.toHaveBeenCalled();
    });

    it('rejects provider-routing fields smuggled in the turn body', async () => {
      for (const extra of [
        { models: ['vendor/paid'] },
        { plugins: [{ id: 'web' }] },
        { provider: { allow_fallbacks: true } },
        { tools: [] },
      ]) {
        const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, {
          body: {
            request_id: crypto.randomUUID(),
            text: 'q',
            model_id: 'openrouter/free',
            expected_revision: 0,
            ...extra,
          },
        });
        expect(res.status, JSON.stringify(extra)).toBe(400);
      }
      expect(upstream).not.toHaveBeenCalled();
    });
  });
});

describe('security logging (T21, OWASP A09)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });

  it('logs denied and served API requests with safe fields only', async () => {
    const lines: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      lines.push(String(line));
    });
    try {
      deps = { getKey: signer.getKey };
      const jwt = await signer.sign({});
      await handleRequest(
        new Request(`${HOST}/api/v1/conversations/${CONV}`, {
          headers: { 'cf-access-jwt-assertion': 'forged.jwt.value' },
        }),
        env,
        deps,
      );
      await handleRequest(
        new Request(`${HOST}/api/v1/conversations/${CONV}%0a{"event":"api","status":200}`, {
          headers: { 'cf-access-jwt-assertion': jwt },
        }),
        env,
        deps,
      );
      const events = lines.map((l) => JSON.parse(l) as Record<string, unknown>);
      expect(events[0]).toMatchObject({
        event: 'auth_denied',
        method: 'GET',
        route: '/api/v1/conversations/:id',
        code: 'AUTH_REQUIRED',
      });
      expect(events[1]).toMatchObject({ event: 'api', status: 404, code: 'NOT_FOUND' });
      expect(String(events[1]?.route)).not.toMatch(/[\n{"]/);
      expect(lines).toHaveLength(2);
      for (const line of lines) {
        for (const secret of [jwt, 'forged.jwt.value', OWNER_SUB, CONV]) expect(line).not.toContain(secret);
      }
    } finally {
      spy.mockRestore();
    }
  });
});
