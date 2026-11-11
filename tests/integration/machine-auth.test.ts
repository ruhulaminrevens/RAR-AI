/**
 * T44a — machine identity on the companion's routes (docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md
 * section 5, gate tests G-M1–G-M4, G-M6, G-M7; owner decision 2026-11-11, Option B). The Worker
 * itself verifies the Access Service Auth JWT on /api/v1/pairing/start,
 * /api/v1/pairing/:handle/exchange and /api/v1/device/*, before any body is read or any row is
 * touched; a service-token JWT never works as a person on human routes. Synthetic keys only.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { resetDb } from './helpers';
import {
  AUD,
  machineJwt,
  makeSigner,
  MACHINE_AUD,
  OWNER_SUB,
  SERVICE_TOKEN_ID,
  type TestSigner,
} from './jwt';

const OWNER = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const START_BODY = {
  device_name: 'অফিস PC',
  public_fingerprint: 'ABCDEFGH',
  workspace_manifest_hash: 'a'.repeat(64),
};

let signer: TestSigner;
let other: TestSigner;
const logs: string[] = [];
const deps = (): HandlerDeps => ({ getKey: signer.getKey });

async function call(
  path: string,
  headers: Record<string, string>,
  opts: { method?: string; body?: unknown; envOver?: Record<string, string> } = {},
) {
  const method = opts.method ?? 'POST';
  const res = await handleRequest(
    new Request(`${HOST}${path}`, {
      method,
      headers: { 'content-type': 'application/json', ...headers },
      ...(method === 'GET' ? {} : { body: JSON.stringify(opts.body ?? START_BODY) }),
    }),
    { ...env, ...(opts.envOver ?? {}) } as typeof env,
    deps(),
  );
  const text = await res.text();
  let code: string | undefined;
  try {
    code = (JSON.parse(text) as { error?: { code?: string } }).error?.code;
  } catch {
    code = undefined;
  }
  return { status: res.status, code, text };
}

const pairingRows = async () =>
  (await env.DB.prepare('SELECT COUNT(*) AS n FROM pairing_requests').first<{ n: number }>())?.n ?? 0;

beforeAll(async () => {
  signer = await makeSigner();
  other = await makeSigner('other-key');
});

beforeEach(async () => {
  logs.length = 0;
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
  ]);
});

describe('T44a machine identity (G-M1)', () => {
  it('a valid service-token JWT reaches pairing start', async () => {
    const r = await call('/api/v1/pairing/start', { 'cf-access-jwt-assertion': await machineJwt(signer) });
    expect(r.status).toBe(201);
    expect(await pairingRows()).toBe(1);
  });

  it('refuses no JWT, a person, wrong audience, unknown token, expired, forged and malformed tokens — with no row written', async () => {
    const now = Math.floor(Date.now() / 1000);
    const cases: [string, Record<string, string>][] = [
      ['no header', {}],
      [
        'client headers only',
        { 'cf-access-client-id': SERVICE_TOKEN_ID, 'cf-access-client-secret': 'x'.repeat(30) },
      ],
      ['owner JWT', { 'cf-access-jwt-assertion': await signer.sign({ email: 'owner@example.com' }) }],
      [
        'person on the machine audience',
        {
          'cf-access-jwt-assertion': await signer.sign(
            { email: 'owner@example.com' },
            { audience: MACHINE_AUD, subject: OWNER_SUB },
          ),
        },
      ],
      [
        'service token with a sub',
        {
          'cf-access-jwt-assertion': await signer.sign(
            { common_name: SERVICE_TOKEN_ID },
            { audience: MACHINE_AUD, subject: 'someone' },
          ),
        },
      ],
      [
        'service token on the human audience',
        { 'cf-access-jwt-assertion': await machineJwt(signer, SERVICE_TOKEN_ID, { audience: AUD }) },
      ],
      ['unknown token', { 'cf-access-jwt-assertion': await machineJwt(signer, 'not-allowed.access') }],
      [
        'expired',
        { 'cf-access-jwt-assertion': await machineJwt(signer, SERVICE_TOKEN_ID, { expiresIn: -60 }) },
      ],
      ['other key', { 'cf-access-jwt-assertion': await machineJwt(other) }],
      [
        'wrong issuer',
        {
          'cf-access-jwt-assertion': await machineJwt(signer, SERVICE_TOKEN_ID, {
            issuer: 'https://evil.cloudflareaccess.com',
          }),
        },
      ],
      ['garbage', { 'cf-access-jwt-assertion': 'a.b.c' }],
      ['oversized', { 'cf-access-jwt-assertion': 'a'.repeat(9000) }],
    ];
    expect(now).toBeGreaterThan(0);
    for (const [name, headers] of cases) {
      const r = await call('/api/v1/pairing/start', headers);
      expect(r.status, name).toBe(401);
      expect(r.code, name).toBe('AUTH_REQUIRED');
    }
    expect(await pairingRows()).toBe(0);
  });

  it('a service-token JWT with an email claim is refused', async () => {
    const jwt = await signer.sign(
      { common_name: SERVICE_TOKEN_ID, email: 'x@example.com' },
      { audience: MACHINE_AUD, subject: '' },
    );
    expect((await call('/api/v1/pairing/start', { 'cf-access-jwt-assertion': jwt })).status).toBe(401);
  });

  it('exchange and device routes need the machine identity before anything else', async () => {
    const handle = 'ABCDEFGHJKMNPQRSTVWXYZ2345';
    expect((await call(`/api/v1/pairing/${handle}/exchange`, {})).status).toBe(401);
    expect(
      (await call('/api/v1/device/heartbeat', { authorization: `Bearer rard_${'b'.repeat(43)}` })).status,
    ).toBe(401);
    // With the machine identity, the old checks still decide: an unknown device token is refused.
    const r = await call('/api/v1/device/heartbeat', {
      'cf-access-jwt-assertion': await machineJwt(signer),
      authorization: `Bearer rard_${'b'.repeat(43)}`,
    });
    expect(r.status).toBe(401);
    expect(r.code).not.toBe(undefined);
  });

  it('the browser refusal still holds behind the machine identity (Origin header → 403)', async () => {
    const r = await call('/api/v1/pairing/start', {
      'cf-access-jwt-assertion': await machineJwt(signer),
      origin: APP_ORIGIN,
    });
    expect(r.status).toBe(403);
    expect(await pairingRows()).toBe(0);
  });
});

describe('T44a human routes refuse service tokens (G-M2)', () => {
  it('a service-token JWT gets no data from any human route', async () => {
    const routes: [string, string][] = [
      ['GET', '/api/v1/me'],
      ['GET', '/api/v1/conversations'],
      ['GET', '/api/v1/settings'],
      ['GET', '/api/v1/devices'],
      ['GET', '/api/v1/tasks'],
      ['GET', '/api/v1/admin/usage'],
    ];
    const tokens = [
      await machineJwt(signer), // machine audience
      await machineJwt(signer, SERVICE_TOKEN_ID, { audience: AUD }), // human audience, empty sub
      await signer.sign({ common_name: SERVICE_TOKEN_ID }, { subject: OWNER_SUB }), // owner sub + common_name
    ];
    for (const jwt of tokens) {
      for (const [method, path] of routes) {
        const r = await call(path, { 'cf-access-jwt-assertion': jwt }, { method });
        expect([401, 403], `${method} ${path}`).toContain(r.status);
        expect(r.text).not.toContain('"data"');
      }
    }
  });
});

describe('T44a exact path matching (G-M4)', () => {
  it('near-miss paths are not machine routes and fall to the human check', async () => {
    const jwt = await machineJwt(signer);
    for (const path of [
      '/api/v1/pairing/start/x',
      '/api/v1/pairingX/start',
      '/api/v1/devicex/heartbeat',
      '/api/v2/pairing/start',
      '/api/v1/pairing//exchange',
    ]) {
      const r = await call(path, { 'cf-access-jwt-assertion': jwt });
      expect([401, 403, 404], path).toContain(r.status);
      expect(r.status, path).not.toBe(201);
    }
    expect(await pairingRows()).toBe(0);
  });
});

describe('T44a fail closed (G-M6)', () => {
  it('missing, empty or unsafe configuration closes every machine route', async () => {
    const jwt = await machineJwt(signer);
    const configs: Record<string, string>[] = [
      { ACCESS_MACHINE_AUD: '' },
      { MACHINE_SERVICE_TOKEN_IDS: '' },
      { MACHINE_SERVICE_TOKEN_IDS: ' , ' },
      { ACCESS_MACHINE_AUD: AUD }, // same audience as the human app: refused
      { MACHINE_SERVICE_TOKEN_IDS: 'bad id with spaces' },
    ];
    for (const over of configs) {
      // With the machine audience set to the human one, sign for that audience too, so only the
      // configuration check (not an audience mismatch) can refuse it.
      const token =
        over.ACCESS_MACHINE_AUD === AUD ? await machineJwt(signer, SERVICE_TOKEN_ID, { audience: AUD }) : jwt;
      const r = await call('/api/v1/pairing/start', { 'cf-access-jwt-assertion': token }, { envOver: over });
      expect(r.status, JSON.stringify(over)).toBe(401);
    }
    expect(await pairingRows()).toBe(0);
  });
});

describe('T44a logs and error bodies (G-M7)', () => {
  it('never contain the JWT or a secret; only the Client ID tail', async () => {
    const jwt = await machineJwt(signer);
    const secret = 'synthetic-secret-that-must-not-appear-0123';
    const ok = await call('/api/v1/pairing/start', {
      'cf-access-jwt-assertion': jwt,
      'cf-access-client-secret': secret,
    });
    const bad = await call('/api/v1/pairing/start', {
      'cf-access-jwt-assertion': await machineJwt(signer, 'not-allowed.access'),
    });
    const all = [...logs, ok.text, bad.text].join('\n');
    expect(all).not.toContain(jwt);
    expect(all).not.toContain(secret);
    expect(all).not.toContain('not-allowed');
    const line = logs.map((l) => JSON.parse(l) as Record<string, unknown>).find((l) => l.status === 201);
    expect(line?.token).toBe('oken'); // "local-test-token.access" → tail of "local-test-token"
  });
});
