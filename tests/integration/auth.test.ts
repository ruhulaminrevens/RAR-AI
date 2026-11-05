import { env, exports } from 'cloudflare:workers';
import { generateKeyPair } from 'jose';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { authenticateUser, certsUrl } from '../../worker/src/auth/access';
import { handleRequest } from '../../worker/src/index';
import { resetDb } from './helpers';
import { AUD, makeSigner, OWNER_SUB, signWith, TEAM, type TestSigner, unsignedToken } from './jwt';

const OWNER_ID = '33333333-3333-4333-8333-333333333333';
let signer: TestSigner & { privateKey: CryptoKey };

async function provisionOwner(sub = OWNER_SUB) {
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER_ID,
      sub,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER_ID),
  ]);
}

function apiRequest(token?: string, extra: Record<string, string> = {}) {
  const headers: Record<string, string> = { ...extra };
  if (token !== undefined) headers['cf-access-jwt-assertion'] = token;
  return new Request('https://rar-ai.example.workers.dev/api/v1/anything', { headers });
}

async function status(token?: string, extra?: Record<string, string>) {
  const res = await handleRequest(apiRequest(token, extra), env, { getKey: signer.getKey });
  const body = (await res.json()) as { error: { code: string } };
  return { status: res.status, code: body.error.code };
}

describe('Access JWT validation (T04)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await provisionOwner();
  });

  it('builds the JWKS URL only from the configured team domain', () => {
    expect(certsUrl(TEAM).href).toBe('https://example-team.cloudflareaccess.com/cdn-cgi/access/certs');
  });

  it('accepts a valid owner token (then routes: no handlers yet -> 404)', async () => {
    const result = await authenticateUser(apiRequest(await signer.sign({})), env, { getKey: signer.getKey });
    expect(result).toEqual({
      ok: true,
      ownerId: OWNER_ID,
      sub: OWNER_SUB,
      role: 'owner',
      displayName: '',
      dailyFreeLimit: 0,
    });
    expect(await status(await signer.sign({}))).toEqual({ status: 404, code: 'NOT_FOUND' });
  });

  it('rejects a missing token with 401', async () => {
    expect(await status()).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
  });

  it('ignores identity headers without a verified JWT', async () => {
    expect(
      await status(undefined, {
        'cf-access-authenticated-user-email': 'owner@example.com',
        'x-forwarded-user': OWNER_SUB,
      }),
    ).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
  });

  it('rejects expired and not-yet-valid tokens', async () => {
    expect(await status(await signer.sign({}, { expiresIn: -60 }))).toEqual({
      status: 401,
      code: 'AUTH_REQUIRED',
    });
    expect(await status(await signer.sign({}, { notBeforeIn: 600 }))).toEqual({
      status: 401,
      code: 'AUTH_REQUIRED',
    });
  });

  it('rejects wrong audience and wrong issuer', async () => {
    expect(await status(await signer.sign({}, { audience: 'another-app' }))).toEqual({
      status: 401,
      code: 'AUTH_REQUIRED',
    });
    expect(await status(await signer.sign({}, { issuer: 'https://evil.cloudflareaccess.com' }))).toEqual({
      status: 401,
      code: 'AUTH_REQUIRED',
    });
  });

  it('rejects a forged token signed by an unknown key reusing the trusted kid', async () => {
    const { privateKey } = await generateKeyPair('RS256');
    const forged = await signWith(privateKey, 'test-key-1', {});
    expect(await status(forged)).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
  });

  it('rejects alg=none and HS256 tokens (RS256 only)', async () => {
    expect(await status(unsignedToken('none', {}))).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
    expect(await status(unsignedToken('HS256', {}))).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
  });

  it('rejects a tampered payload', async () => {
    const [h, , s] = (await signer.sign({})).split('.');
    const payload = btoa(JSON.stringify({ iss: TEAM, aud: AUD, sub: OWNER_SUB, exp: 9_999_999_999 }))
      .replace(/=+$/, '')
      .replace(/\+/g, '-')
      .replace(/\//g, '_');
    expect(await status(`${h}.${payload}.${s}`)).toEqual({ status: 401, code: 'AUTH_REQUIRED' });
  });

  it('returns 403 for a different valid Access identity', async () => {
    expect(await status(await signer.sign({}, { subject: 'someone-else' }))).toEqual({
      status: 403,
      code: 'FORBIDDEN',
    });
  });

  it('returns 403 when the configured owner has not been provisioned (no first-user signup)', async () => {
    await resetDb(env.DB);
    expect(await status(await signer.sign({}))).toEqual({ status: 403, code: 'FORBIDDEN' });
  });

  it('fails closed on misconfiguration or key-resolution failure', async () => {
    const token = await signer.sign({});
    const badEnv = { ...env, ACCESS_TEAM_DOMAIN: 'https://attacker.example.com' };
    const r1 = await authenticateUser(apiRequest(token), badEnv, { getKey: signer.getKey });
    expect(r1).toEqual({ ok: false, code: 'AUTH_REQUIRED' });
    const r2 = await authenticateUser(apiRequest(token), env, {
      getKey: () => Promise.reject(new Error('JWKS unavailable')),
    });
    expect(r2).toEqual({ ok: false, code: 'AUTH_REQUIRED' });
  });

  it('production entry denies requests whose keys cannot be verified against the configured team', async () => {
    // The default export always uses the remote JWKS for ACCESS_TEAM_DOMAIN; a
    // token signed by a test key (or none) can never authenticate through it.
    const noToken = await exports.default.fetch('https://rar-ai.example.workers.dev/api/v1/anything');
    expect(noToken.status).toBe(401);
    const withToken = await exports.default.fetch(apiRequest(await signer.sign({})));
    expect(withToken.status).toBe(401);
    expect(withToken.headers.get('cache-control')).toBe('no-store');
  });
});
