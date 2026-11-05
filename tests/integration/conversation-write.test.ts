import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ConversationSummary } from '../../shared/contracts/conversations';
import { handleRequest } from '../../worker/src/index';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER_ID = '88888888-8888-4888-8888-888888888888';
const CONV = '00000000-0000-4000-8000-0000000000c1';
const OTHER_CONV = '00000000-0000-4000-8000-0000000000c2';
const REQ = '00000000-0000-4000-8000-0000000000a1';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const FAR_FUTURE = 9_000_000_000_000;

let signer: TestSigner;

interface ApiBody {
  data?: unknown;
  error?: { code: string };
}

async function call(
  method: string,
  path: string,
  body?: unknown,
  headers: Record<string, string> = {},
): Promise<{ status: number; body: ApiBody }> {
  const h = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  for (const [k, v] of Object.entries(headers)) {
    if (v === '') h.delete(k);
    else h.set(k, v);
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleRequest(new Request(`${HOST}${path}`, init), env, { getKey: signer.getKey });
  return { status: res.status, body: (await res.json()) as ApiBody };
}

const rename = (title: unknown, expected_revision: unknown, id = CONV) =>
  call('PATCH', `/api/v1/conversations/${id}`, { title, expected_revision });
const remove = (expected_revision: unknown, id = CONV) =>
  call('DELETE', `/api/v1/conversations/${id}`, { expected_revision });

async function row(id = CONV) {
  return env.DB.prepare('SELECT title, revision, updated_at FROM conversations WHERE id = ?1')
    .bind(id)
    .first();
}

async function count(table: string): Promise<number> {
  const r = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
  return r?.n ?? -1;
}

async function seedTurn(conversationId: string, ordinal: number, status: string, requestId: string) {
  const terminal = status === 'completed' || status === 'failed' || status === 'interrupted';
  await env.DB.prepare(
    `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                        requested_model, status, error_code, created_at, finished_at)
     VALUES (?1, ?2, ?3, ?4, ?5, 'প্রশ্ন', ?6, 'openrouter/free', ?7, ?8, 10, ?9)`,
  )
    .bind(
      crypto.randomUUID(),
      requestId,
      OWNER_ID,
      conversationId,
      ordinal,
      status === 'completed' ? 'উত্তর' : '',
      status,
      status === 'failed' || status === 'interrupted' ? 'PROVIDER_ERROR' : null,
      terminal ? 20 : null,
    )
    .run();
}

async function setLease(requestId: string | null, expiresAt: number | null) {
  await env.DB.prepare('UPDATE owners SET lease_request_id = ?1, lease_expires_at = ?2 WHERE id = ?3')
    .bind(requestId, expiresAt, OWNER_ID)
    .run();
}

describe('conversation rename/delete with revision guards (T08)', () => {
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
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'পুরনো নাম', 5, 5)",
      ).bind(CONV, OWNER_ID),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'other', 5, 5)",
      ).bind(OTHER_CONV, OWNER_ID),
    ]);
  });

  describe('PATCH rename', () => {
    it('renames with a trimmed Unicode title, revision + 1 and a fresh updated_at', async () => {
      const res = await rename('  নতুন নাম 🙂 ', 0);
      expect(res.status).toBe(200);
      const c = res.body.data as ConversationSummary;
      expect(c).toMatchObject({ id: CONV, title: 'নতুন নাম 🙂', revision: 1, created_at: 5 });
      expect(c.updated_at).toBeGreaterThan(5);
      expect(await row()).toMatchObject({ title: 'নতুন নাম 🙂', revision: 1 });
    });

    it('rejects a stale revision with 409 REVISION_CONFLICT and keeps the winner', async () => {
      await rename('first', 0);
      const stale = await rename('second', 0);
      expect(stale.status).toBe(409);
      expect(stale.body.error?.code).toBe('REVISION_CONFLICT');
      expect(await row()).toMatchObject({ title: 'first', revision: 1 });
    });

    it('lets exactly one of two concurrent renames win', async () => {
      const results = await Promise.all([rename('A', 0), rename('B', 0)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
      const winner = results.find((r) => r.status === 200)?.body.data as ConversationSummary;
      expect(await row()).toMatchObject({ title: winner.title, revision: 1 });
    });

    it.each([
      ['blank title', '  ', 0],
      ['121 code points', 'অ'.repeat(121), 0],
      ['multi-line title', 'a\nb', 0],
      ['missing revision', 'ok', undefined],
      ['negative revision', 'ok', -1],
      ['string revision', 'ok', '0'],
    ])('rejects %s with 400 and no write', async (_n, title, rev) => {
      const res = await rename(title, rev);
      expect(res.status).toBe(400);
      expect(await row()).toMatchObject({ title: 'পুরনো নাম', revision: 0 });
    });

    it('rejects unknown fields', async () => {
      const res = await call('PATCH', `/api/v1/conversations/${CONV}`, {
        title: 'x',
        expected_revision: 0,
        revision: 9,
      });
      expect(res.status).toBe(400);
    });

    it('returns 404 for unknown or malformed IDs', async () => {
      expect((await rename('x', 0, '00000000-0000-4000-8000-0000000000ff')).status).toBe(404);
      expect((await rename('x', 0, 'nope')).status).toBe(404);
    });

    it('requires a matching Origin (CSRF)', async () => {
      const res = await call(
        'PATCH',
        `/api/v1/conversations/${CONV}`,
        { title: 'x', expected_revision: 0 },
        { origin: 'https://evil.example' },
      );
      expect(res.status).toBe(403);
      expect(await row()).toMatchObject({ revision: 0 });
    });
  });

  describe('DELETE', () => {
    it('hard-deletes the conversation and cascades its turns, keeping other data and usage', async () => {
      await seedTurn(CONV, 1, 'completed', crypto.randomUUID());
      await seedTurn(CONV, 2, 'failed', crypto.randomUUID());
      await seedTurn(OTHER_CONV, 1, 'completed', crypto.randomUUID());
      await env.DB.prepare(
        "INSERT INTO usage_buckets (owner_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'day', 0, 3, 1)",
      )
        .bind(OWNER_ID)
        .run();

      const res = await remove(0);
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ deleted: true });
      expect(await row()).toBeNull();
      expect(await count('turns')).toBe(1);
      expect(await row(OTHER_CONV)).not.toBeNull();
      expect(await count('usage_buckets')).toBe(1);
      expect(await count('settings')).toBe(1);
      expect((await call('GET', `/api/v1/conversations/${CONV}`)).status).toBe(404);
    });

    it('rejects a stale revision with 409 and deletes nothing', async () => {
      await rename('renamed elsewhere', 0);
      const res = await remove(0);
      expect(res.status).toBe(409);
      expect(res.body.error?.code).toBe('REVISION_CONFLICT');
      expect(await row()).toMatchObject({ title: 'renamed elsewhere' });
    });

    it('blocks deletion during a live generation (409 BUSY) and deletes nothing', async () => {
      await seedTurn(CONV, 1, 'completed', crypto.randomUUID());
      await seedTurn(CONV, 2, 'dispatching', REQ);
      await setLease(REQ, FAR_FUTURE);
      const res = await remove(0);
      expect(res.status).toBe(409);
      expect(res.body.error?.code).toBe('BUSY');
      expect(await row()).not.toBeNull();
      expect(await count('turns')).toBe(2);
    });

    it('does not let a live generation in another conversation block deletion', async () => {
      await seedTurn(OTHER_CONV, 1, 'accepted', REQ);
      await setLease(REQ, FAR_FUTURE);
      expect((await remove(0)).status).toBe(200);
      expect(await count('turns')).toBe(1);
    });

    it('allows deleting a conversation whose active turn has an expired (stale) lease', async () => {
      await seedTurn(CONV, 1, 'dispatching', REQ);
      await setLease(REQ, 1);
      expect((await remove(0)).status).toBe(200);
      expect(await count('turns')).toBe(0);
    });

    it('resolves a concurrent rename and delete at the same revision with one winner', async () => {
      const [r, d] = await Promise.all([rename('racing', 0), remove(0)]);
      const statuses = [r.status, d.status];
      expect(statuses.filter((s) => s === 200)).toHaveLength(1);
      if (d.status === 200) {
        expect(r.status).toBe(404);
        expect(await row()).toBeNull();
      } else {
        expect(d.status).toBe(409);
        expect(await row()).toMatchObject({ title: 'racing', revision: 1 });
      }
    });

    it('lets exactly one of two concurrent deletes succeed', async () => {
      const results = await Promise.all([remove(0), remove(0)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 404]);
    });

    it.each([
      ['missing body field', {}],
      ['unknown field', { expected_revision: 0, force: true }],
      ['fractional revision', { expected_revision: 0.5 }],
    ])('rejects %s with 400', async (_n, body) => {
      expect((await call('DELETE', `/api/v1/conversations/${CONV}`, body)).status).toBe(400);
      expect(await row()).not.toBeNull();
    });

    it('requires a JSON body, a matching Origin and rejects cross-site requests', async () => {
      expect((await call('DELETE', `/api/v1/conversations/${CONV}`)).status).toBe(400);
      expect(
        (
          await call(
            'DELETE',
            `/api/v1/conversations/${CONV}`,
            { expected_revision: 0 },
            { 'content-type': 'text/plain' },
          )
        ).status,
      ).toBe(415);
      expect(
        (await call('DELETE', `/api/v1/conversations/${CONV}`, { expected_revision: 0 }, { origin: '' }))
          .status,
      ).toBe(403);
      expect(
        (
          await call(
            'DELETE',
            `/api/v1/conversations/${CONV}`,
            { expected_revision: 0 },
            { 'sec-fetch-site': 'cross-site' },
          )
        ).status,
      ).toBe(403);
      expect(await row()).not.toBeNull();
    });

    it('returns 404 for unknown IDs', async () => {
      expect((await remove(0, '00000000-0000-4000-8000-0000000000ff')).status).toBe(404);
    });
  });
});
