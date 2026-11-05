/**
 * T84 key vault and admin key API. Keys here are synthetic strings shaped like
 * provider keys; the provider is always mocked, no real key or paid call.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { readKeyMaterial } from '../../worker/src/repositories/providerKeys';
import { additionalData, decryptSecret, importKek } from '../../worker/src/services/keyVault';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'cdcdcdcd-cdcd-4dcd-8dcd-cdcdcdcdcdcd';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const KEK = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 7 + 3) % 256)));
const FAKE_KEY = `sk-or-test-${'q'.repeat(40)}WXYZ`;
const OTHER_KEY = `sk-or-test-${'r'.repeat(40)}ABCD`;

let signer: TestSigner;
let testEnv: typeof env;
let keyChecks: Request[];
let keyResponse: () => Response;
let deps: HandlerDeps;

async function call(method: string, path: string, body?: unknown) {
  const h = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleRequest(new Request(`${HOST}${path}`, init), testEnv, deps);
  const text = await res.text();
  return {
    status: res.status,
    text,
    body: JSON.parse(text) as { data?: Record<string, unknown>; error?: { code: string } },
  };
}

const put = (body: unknown) => call('PUT', '/api/v1/admin/provider-keys/openrouter', body);
const keyOk = (data: Record<string, unknown> = { limit: 5, limit_remaining: 4.25, limit_reset: 'monthly' }) =>
  new Response(JSON.stringify({ data: { label: 'x', usage: 0.75, is_free_tier: false, ...data } }), {
    status: 200,
    headers: { 'content-type': 'application/json' },
  });

describe('provider-key vault and admin key API (T84)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    keyChecks = [];
    keyResponse = () => keyOk();
    testEnv = { ...env, OPENROUTER_API_KEY: 'mock-free-key', KEY_ENCRYPTION_KEY: KEK };
    deps = {
      getKey: signer.getKey,
      registry: new ModelRegistry(async () => new Response('{"data":[]}')),
      upstream: vi.fn(async (req: Request) => {
        keyChecks.push(req);
        return keyResponse();
      }),
      waitUntil: () => undefined,
    };
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
    ]);
  });

  it('checks the key with the provider, stores only AES-GCM ciphertext and returns last four characters', async () => {
    const res = await put({ key: `  ${FAKE_KEY}  `, expected_revision: 0 });
    expect(res.status).toBe(201);
    expect(res.body.data).toEqual({
      provider_id: 'openrouter',
      last4: 'WXYZ',
      created_at: expect.any(Number),
      updated_at: expect.any(Number),
      limit_usd: 5,
      limit_remaining_usd: 4.25,
      limit_reset: 'monthly',
      checked_at: expect.any(Number),
      revision: 0,
    });
    expect(res.text).not.toContain(FAKE_KEY.slice(0, 20));
    const check = keyChecks[0] as Request;
    expect(check.url).toBe('https://openrouter.ai/api/v1/key');
    expect(check.method).toBe('GET');
    expect(check.headers.get('authorization')).toBe(`Bearer ${FAKE_KEY}`);

    const row = await env.DB.prepare(
      'SELECT hex(ciphertext) AS c, length(iv) AS ivlen, last4, provider_limit_micro_usd AS lim FROM provider_keys',
    ).first<{ c: string; ivlen: number; last4: string; lim: number }>();
    expect(row?.ivlen).toBe(12);
    expect(row?.last4).toBe('WXYZ');
    expect(row?.lim).toBe(5_000_000);
    const plainHex = Array.from(new TextEncoder().encode(FAKE_KEY), (b) =>
      b.toString(16).padStart(2, '0'),
    ).join('');
    expect(row?.c.toLowerCase()).not.toContain(plainHex.slice(0, 24));

    // Round trip with the right additional data; any other owner/provider/record fails closed.
    const material = await readKeyMaterial(env.DB, OWNER, 'openrouter');
    if (!material) throw new Error('no key record');
    const kek = await importKek(KEK);
    expect(
      await decryptSecret(
        kek,
        material.ciphertext,
        material.iv,
        additionalData(OWNER, 'openrouter', material.id),
      ),
    ).toBe(FAKE_KEY);
    await expect(
      decryptSecret(
        kek,
        material.ciphertext,
        material.iv,
        additionalData('another-owner', 'openrouter', material.id),
      ),
    ).rejects.toMatchObject({ code: 'PAID_UNAVAILABLE' });
    await expect(
      decryptSecret(
        kek,
        material.ciphertext,
        material.iv,
        additionalData(OWNER, 'openrouter', crypto.randomUUID()),
      ),
    ).rejects.toMatchObject({ code: 'PAID_UNAVAILABLE' });
    const otherKek = await importKek(btoa(String.fromCharCode(...new Uint8Array(32))));
    await expect(
      decryptSecret(
        otherKek,
        material.ciphertext,
        material.iv,
        additionalData(OWNER, 'openrouter', material.id),
      ),
    ).rejects.toMatchObject({ code: 'PAID_UNAVAILABLE' });
  });

  it('lists keys without key material and reports whether the vault is ready', async () => {
    await put({ key: FAKE_KEY, expected_revision: 0 });
    const list = await call('GET', '/api/v1/admin/provider-keys');
    expect(list.body.data).toMatchObject({
      vault_ready: true,
      keys: [{ provider_id: 'openrouter', last4: 'WXYZ' }],
    });
    expect(list.text).not.toMatch(/ciphertext|"iv"|sk-or-/);
    testEnv = { ...testEnv, KEY_ENCRYPTION_KEY: undefined } as unknown as typeof env;
    expect((await call('GET', '/api/v1/admin/provider-keys')).body.data).toMatchObject({
      vault_ready: false,
    });
  });

  it('replaces with the current revision, keeps the record ID bound in the encryption, and refuses stale revisions', async () => {
    expect((await put({ key: FAKE_KEY, expected_revision: 0 })).status).toBe(201);
    const before = await readKeyMaterial(env.DB, OWNER, 'openrouter');
    const replaced = await put({ key: OTHER_KEY, expected_revision: 0 });
    expect(replaced.status).toBe(200);
    expect(replaced.body.data).toMatchObject({ last4: 'ABCD', revision: 1 });
    const after = await readKeyMaterial(env.DB, OWNER, 'openrouter');
    expect(after?.id).toBe(before?.id);
    if (!after) throw new Error('no record');
    const kek = await importKek(KEK);
    expect(
      await decryptSecret(kek, after.ciphertext, after.iv, additionalData(OWNER, 'openrouter', after.id)),
    ).toBe(OTHER_KEY);
    // Another device still holding revision 0, or a guessed revision, cannot overwrite.
    for (const stale of [0, 5]) {
      const res = await put({ key: FAKE_KEY, expected_revision: stale });
      expect(res.body.error?.code).toBe('REVISION_CONFLICT');
    }
    expect(keyChecks).toHaveLength(2); // stale writes are refused before contacting the provider
    expect(await env.DB.prepare('SELECT last4 FROM provider_keys').first()).toEqual({ last4: 'ABCD' });
  });

  it('a revision for a key that does not exist is a conflict', async () => {
    expect((await put({ key: FAKE_KEY, expected_revision: 2 })).body.error?.code).toBe('REVISION_CONFLICT');
    expect(keyChecks).toHaveLength(0);
  });

  it.each([
    [
      'a key the provider rejects (401)',
      () => new Response('{"error":{"code":401}}', { status: 401 }),
      400,
      'KEY_INVALID',
    ],
    ['a key the provider forbids (403)', () => new Response('{}', { status: 403 }), 400, 'KEY_INVALID'],
    ['a provider outage', () => new Response('down', { status: 502 }), 503, 'PAID_UNAVAILABLE'],
    ['a malformed provider reply', () => new Response('not json', { status: 200 }), 503, 'PAID_UNAVAILABLE'],
    [
      'a redirect',
      () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
      503,
      'PAID_UNAVAILABLE',
    ],
  ])('stores nothing for %s', async (_n, reply, status, code) => {
    keyResponse = reply;
    const res = await put({ key: FAKE_KEY, expected_revision: 0 });
    expect(res.status).toBe(status);
    expect(res.body.error?.code).toBe(code);
    expect(res.text).not.toContain(FAKE_KEY);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM provider_keys').first()).toEqual({ n: 0 });
  });

  it.each([
    ['a wrong shape', { key: 'hello', expected_revision: 0 }, 400, 'KEY_INVALID'],
    [
      'a key with spaces inside',
      { key: 'sk-or-v1-abc def ghi jkl mno pqr', expected_revision: 0 },
      400,
      'KEY_INVALID',
    ],
    ['an extra field', { key: FAKE_KEY, expected_revision: 0, owner_id: 'x' }, 400, 'VALIDATION'],
    ['a missing revision', { key: FAKE_KEY }, 400, 'VALIDATION'],
  ])('refuses %s before contacting the provider', async (_n, body, status, code) => {
    const res = await put(body);
    expect(res.status).toBe(status);
    expect(res.body.error?.code).toBe(code);
    expect(keyChecks).toHaveLength(0);
    expect(res.text).not.toContain('sk-or-');
  });

  it('fails closed without a valid KEY_ENCRYPTION_KEY and never contacts the provider', async () => {
    for (const kek of [undefined, 'not-base64!!', btoa('too short')]) {
      testEnv = { ...testEnv, KEY_ENCRYPTION_KEY: kek } as unknown as typeof env;
      const res = await put({ key: FAKE_KEY, expected_revision: 0 });
      expect(res.status).toBe(503);
      expect(res.body.error?.code).toBe('PAID_UNAVAILABLE');
    }
    expect(keyChecks).toHaveLength(0);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM provider_keys').first()).toEqual({ n: 0 });
  });

  it('deletes with the current revision; unknown providers are 404; nothing appears in export or logs', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      await put({ key: FAKE_KEY, expected_revision: 0 });
      const exported = await call('GET', '/api/v1/export');
      expect(exported.text).not.toMatch(/sk-or-|WXYZ|provider_keys|ciphertext/);
      expect(
        (await call('PUT', '/api/v1/admin/provider-keys/groq', { key: FAKE_KEY, expected_revision: 0 }))
          .status,
      ).toBe(404);
      expect(
        (await call('DELETE', '/api/v1/admin/provider-keys/openrouter', { expected_revision: 9 })).body.error
          ?.code,
      ).toBe('REVISION_CONFLICT');
      expect(
        (await call('DELETE', '/api/v1/admin/provider-keys/openrouter', { expected_revision: 0 })).body.data,
      ).toEqual({
        deleted: true,
      });
      expect(
        (await call('DELETE', '/api/v1/admin/provider-keys/openrouter', { expected_revision: 0 })).status,
      ).toBe(404);
      const all = [...log.mock.calls, ...error.mock.calls].flat().map(String).join('\n');
      expect(all).not.toContain(FAKE_KEY);
      expect(all).not.toContain('sk-or-');
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });

  it('admin routes need the verified owner and same-origin requests', async () => {
    const res = await handleRequest(
      new Request(`${HOST}/api/v1/admin/provider-keys/openrouter`, {
        method: 'PUT',
        headers: {
          'cf-access-jwt-assertion': await signer.sign({}),
          'content-type': 'application/json',
          origin: 'https://evil.example',
        },
        body: JSON.stringify({ key: FAKE_KEY, expected_revision: 0 }),
      }),
      testEnv,
      deps,
    );
    expect(res.status).toBe(403);
    const anon = await handleRequest(new Request(`${HOST}/api/v1/admin/provider-keys`), testEnv, deps);
    expect(anon.status).toBe(401);
    expect(keyChecks).toHaveLength(0);
  });
});
