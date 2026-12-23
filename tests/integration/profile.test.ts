/**
 * T149 — the signed-in person's own name and photo: GET/PATCH /api/v1/me and
 * GET/PUT/DELETE /api/v1/me/photo. Synthetic people; the "photo" is JPEG magic
 * bytes plus filler (the server checks shape and size, it never decodes pixels).
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../../worker/src/index';
import { LIMITS } from '../../shared/limits';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const OWNER = '55555555-5555-4555-8555-555555555555';
const MEMBER = '66666666-6666-4666-8666-666666666666';
const MEMBER_SUB = 'member-sub';

let signer: TestSigner;

async function call(sub: string, method: string, path: string, body?: unknown, origin = APP_ORIGIN) {
  const headers = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}, { subject: sub }) });
  if (method !== 'GET') {
    headers.set('origin', origin);
    headers.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleRequest(new Request(`${HOST}${path}`, init), env, { getKey: signer.getKey });
  const bytes = new Uint8Array(await res.arrayBuffer());
  const isJson = (res.headers.get('content-type') ?? '').includes('application/json');
  const parsed = isJson
    ? (JSON.parse(new TextDecoder().decode(bytes)) as { data?: unknown; error?: { code: string } })
    : {};
  return { status: res.status, headers: res.headers, bytes, data: parsed.data, code: parsed.error?.code };
}

function jpeg(size: number, fill = 7): { bytes: Uint8Array; data_url: string } {
  const bytes = new Uint8Array(size).fill(fill);
  bytes.set([0xff, 0xd8, 0xff, 0xe0]);
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return { bytes, data_url: `data:image/jpeg;base64,${btoa(bin)}` };
}

const names = async () =>
  (
    await env.DB.prepare('SELECT id, display_name, role, revision FROM owners ORDER BY id').all<{
      id: string;
      display_name: string;
    }>()
  ).results;

describe('own profile (T149)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, email, display_name, role, created_at) VALUES (?1, ?2, 'm@example.com', 'সদস্য', 'member', 1)",
      ).bind(MEMBER, MEMBER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1), (?2, 1)').bind(
        OWNER,
        MEMBER,
      ),
    ]);
  });

  it('changes only the own name, trimmed, and bumps the revision a Members edit checks', async () => {
    const saved = await call(MEMBER_SUB, 'PATCH', '/api/v1/me', { display_name: '  নতুন নাম ' });
    expect(saved.data).toEqual({
      owner: false,
      role: 'member',
      display_name: 'নতুন নাম',
      photo_version: null,
    });
    expect((await call(MEMBER_SUB, 'GET', '/api/v1/me')).data).toEqual(saved.data);
    expect(await names()).toEqual([
      { id: OWNER, display_name: '', role: 'owner', revision: 0 },
      { id: MEMBER, display_name: 'নতুন নাম', role: 'member', revision: 1 },
    ]);
    const stale = await call(OWNER_SUB, 'PATCH', `/api/v1/admin/members/${MEMBER}`, {
      display_name: 'পুরোনো পাতা',
      expected_revision: 0,
    });
    expect([stale.status, stale.code]).toEqual([409, 'REVISION_CONFLICT']);
  });

  it('refuses empty, long, multi-line and extra fields, and cross-origin changes', async () => {
    const before = await names();
    for (const body of [
      { display_name: '   ' },
      { display_name: 'ক'.repeat(LIMITS.memberNameMaxChars + 1) },
      { display_name: 'a\nb' },
      { display_name: 5 },
      { display_name: 'ok', role: 'owner' },
      { display_name: 'ok', daily_free_limit: 100 },
      {},
    ]) {
      expect([body, (await call(MEMBER_SUB, 'PATCH', '/api/v1/me', body)).status]).toEqual([body, 400]);
    }
    for (const [method, path, body] of [
      ['PATCH', '/api/v1/me', { display_name: 'x' }],
      ['PUT', '/api/v1/me/photo', { data_url: jpeg(100).data_url }],
      ['DELETE', '/api/v1/me/photo', undefined],
    ] as const)
      expect((await call(OWNER_SUB, method, path, body, 'https://evil.example')).status).toBe(403);
    expect(await names()).toEqual(before);
  });

  it('stores, replaces, serves and removes the own photo; nobody else can read it', async () => {
    expect((await call(OWNER_SUB, 'GET', '/api/v1/me/photo')).code).toBe('NOT_FOUND');
    const first = jpeg(20_000);
    const put = await call(OWNER_SUB, 'PUT', '/api/v1/me/photo', { data_url: first.data_url });
    expect(put.status).toBe(200);
    const v1 = (put.data as { photo_version: number }).photo_version;
    expect(v1).toBeGreaterThan(0);

    const read = await call(OWNER_SUB, 'GET', `/api/v1/me/photo?v=${v1}`);
    expect(read.headers.get('content-type')).toBe('image/jpeg');
    expect(read.headers.get('cache-control')).toBe('no-store');
    expect(read.headers.get('x-content-type-options')).toBe('nosniff');
    expect(read.bytes).toEqual(first.bytes);

    expect((await call(MEMBER_SUB, 'GET', '/api/v1/me/photo')).status).toBe(404);
    expect((await call(MEMBER_SUB, 'DELETE', '/api/v1/me/photo')).status).toBe(200);

    const second = jpeg(LIMITS.profilePhotoMaxBytes, 9);
    const again = await call(OWNER_SUB, 'PUT', '/api/v1/me/photo', { data_url: second.data_url });
    expect((again.data as { photo_version: number }).photo_version).toBeGreaterThan(v1);
    expect((await call(OWNER_SUB, 'GET', '/api/v1/me/photo')).bytes).toEqual(second.bytes);

    const removed = await call(OWNER_SUB, 'DELETE', '/api/v1/me/photo');
    expect(removed.data).toMatchObject({ photo_version: null });
    expect((await call(OWNER_SUB, 'DELETE', '/api/v1/me/photo')).status).toBe(200);
  });

  it('refuses anything that is not a small JPEG', async () => {
    const good = jpeg(100).data_url;
    for (const [body, status] of [
      [{ data_url: good.replace('image/jpeg', 'image/svg+xml') }, 400],
      [{ data_url: `data:image/jpeg;base64,${btoa('<svg onload=1>')}` }, 400],
      [{ data_url: good, owner_id: MEMBER }, 400],
      [{ data_url: 'https://example.com/a.jpg' }, 400],
      [{ data_url: jpeg(LIMITS.profilePhotoMaxBytes + 1).data_url }, 400],
      [{ data_url: jpeg(200_000).data_url }, 413],
    ] as const)
      expect((await call(OWNER_SUB, 'PUT', '/api/v1/me/photo', body)).status).toBe(status);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_photos').first()).toEqual({ n: 0 });
  });

  it('deleting the person deletes the photo, and the table itself refuses a large or text value', async () => {
    await call(MEMBER_SUB, 'PUT', '/api/v1/me/photo', { data_url: jpeg(100).data_url });
    await env.DB.prepare('DELETE FROM owners WHERE id = ?1').bind(MEMBER).run();
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM profile_photos').first()).toEqual({ n: 0 });
    const insert = (value: unknown) =>
      env.DB.prepare('INSERT INTO profile_photos (owner_id, jpeg, updated_at) VALUES (?1, ?2, 1)')
        .bind(OWNER, value)
        .run();
    await expect(insert('text value')).rejects.toThrow(/CHECK/);
    await expect(insert(new Uint8Array(65_537))).rejects.toThrow(/CHECK/);
  });
});
