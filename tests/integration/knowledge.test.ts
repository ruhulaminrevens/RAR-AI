/** T151 — knowledge notes: GET/POST /api/v1/knowledge and DELETE /api/v1/knowledge/:id. Synthetic people and notes. */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { KnowledgeListDto } from '../../shared/contracts/knowledge';
import { LIMITS } from '../../shared/limits';
import { handleRequest } from '../../worker/src/index';
import { knowledgeForQuestion } from '../../worker/src/repositories/knowledge';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const HOST = 'https://rar-ai.example.workers.dev';
const OWNER = '55555555-5555-4555-8555-555555555555';
const MEMBER = '66666666-6666-4666-8666-666666666666';
const MEMBER_SUB = 'member-sub';
let signer: TestSigner;

async function call(sub: string, method: string, path = '', body?: unknown) {
  const headers = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}, { subject: sub }) });
  if (method !== 'GET') {
    headers.set('origin', 'http://localhost:8787');
    headers.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleRequest(new Request(`${HOST}/api/v1/knowledge${path}`, init), env, {
    getKey: signer.getKey,
  });
  const json = (await res.json()) as { data?: unknown; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}
const save = (sub: string, ...notes: { title: string; body: string }[]) => call(sub, 'POST', '', { notes });
const list = async (sub: string) => (await call(sub, 'GET')).data as KnowledgeListDto;

describe('knowledge notes (T151)', () => {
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
        "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, ?2, 'm@example.com', 'member', 1)",
      ).bind(MEMBER, MEMBER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1), (?2, 1)').bind(
        OWNER,
        MEMBER,
      ),
    ]);
  });

  it('saves by title, replaces the same title and keeps its id', async () => {
    expect(
      (await save(OWNER_SUB, { title: 'B note', body: 'এক' }, { title: 'A note', body: 'দুই' })).data,
    ).toEqual({ saved: 2 });
    const before = await list(OWNER_SUB);
    expect(before.notes.map((n) => n.title)).toEqual(['A note', 'B note']);
    expect(before.usage.chars).toBe(12 + 'এক'.length + 'দুই'.length);
    await save(OWNER_SUB, { title: ' B note ', body: 'নতুন' });
    const after = await list(OWNER_SUB);
    expect(after.notes).toHaveLength(2);
    expect(after.notes[1]).toMatchObject({ id: before.notes[1]?.id, body: 'নতুন' });
  });

  it("keeps one person's notes away from another's list, delete and answers", async () => {
    await save(OWNER_SUB, { title: 'Demo Shop', body: 'owner text' });
    await save(MEMBER_SUB, { title: 'Demo Shop', body: 'member text' });
    const mine = await list(OWNER_SUB);
    expect(mine.notes.map((n) => n.body)).toEqual(['owner text']);
    const id = mine.notes[0]?.id;
    expect((await call(MEMBER_SUB, 'DELETE', `/${id}`, {})).status).toBe(404);
    expect(await knowledgeForQuestion(env.DB, MEMBER, 'demo shop', '')).toEqual([
      { title: 'Demo Shop', body: 'member text' },
    ]);
    expect((await call(OWNER_SUB, 'DELETE', `/${id}`, {})).data).toEqual({ deleted: true });
    expect((await list(OWNER_SUB)).notes).toEqual([]);
    expect((await list(MEMBER_SUB)).notes).toHaveLength(1);
  });

  it('refuses malformed notes and secrets, writing nothing', async () => {
    const good = { title: 'Good', body: 'ok' };
    const bad: unknown[] = [
      {},
      { notes: [] },
      { notes: [good, good] },
      { notes: [{ ...good, extra: 1 }] },
      { notes: [{ title: 'two\nlines', body: 'x' }] },
      { notes: [{ title: '', body: 'x' }] },
      { notes: [{ title: 'x', body: ' ' }] },
      { notes: [{ title: 'x'.repeat(LIMITS.knowledgeTitleMaxChars + 1), body: 'x' }] },
      { notes: [{ title: 'x', body: 'x'.repeat(LIMITS.knowledgeBodyMaxChars + 1) }] },
      {
        notes: Array.from({ length: LIMITS.knowledgePerRequest + 1 }, (_, i) => ({
          title: `${i}`,
          body: 'x',
        })),
      },
    ];
    for (const body of bad) expect((await call(OWNER_SUB, 'POST', '', body)).status).toBe(400);
    const secret = await save(OWNER_SUB, good, { title: 'Key', body: `sk-ant-api03-${'a1B2'.repeat(12)}` });
    expect(secret.code).toBe('MEMORY_SECRET');
    expect((await list(OWNER_SUB)).notes).toEqual([]);
  });

  it('holds the count and size caps but still lets a full store replace a note', async () => {
    const fill = Array.from({ length: LIMITS.knowledgeMaxNotes }, (_, i) =>
      env.DB.prepare(
        "INSERT INTO knowledge_notes (id, owner_id, title, body, updated_at) VALUES (?1, ?2, ?3, 'x', 1)",
      ).bind(crypto.randomUUID(), OWNER, `note ${i}`),
    );
    await env.DB.batch(fill);
    expect((await save(OWNER_SUB, { title: 'one more', body: 'x' })).code).toBe('MEMORY_LIMIT');
    expect((await save(OWNER_SUB, { title: 'note 1', body: 'y' })).status).toBe(200);
    await env.DB.prepare('DELETE FROM knowledge_notes').run();
    await env.DB.batch(
      Array.from({ length: 99 }, (_, i) =>
        env.DB.prepare(
          'INSERT INTO knowledge_notes (id, owner_id, title, body, updated_at) VALUES (?1, ?2, ?3, ?4, 1)',
        ).bind(crypto.randomUUID(), OWNER, String(i).padStart(20, '0'), 'ক'.repeat(2000)),
      ),
    );
    // 99 x 2,020 = 199,980 characters: 20 more fit, 21 do not.
    expect((await save(OWNER_SUB, { title: 'z', body: 'x'.repeat(20) })).code).toBe('MEMORY_LIMIT');
    expect((await save(OWNER_SUB, { title: 'z', body: 'x'.repeat(19) })).status).toBe(200);
  });

  it('finds notes in Bangla and English, a title first, and goes on without them if the table is missing', async () => {
    await save(
      OWNER_SUB,
      { title: 'Demo Shop checkout', body: 'Plugin for the cart.' },
      { title: 'Finance app', body: 'চেক রেজিস্টার আর ক্যাশ খাতা। Demo Shop নয়।' },
      { title: 'Leave rules', body: 'শুক্রবার ছুটি।' },
    );
    const titles = async (q: string, previous = '') =>
      (await knowledgeForQuestion(env.DB, OWNER, q, previous)).map((n) => n.title);
    expect((await titles('demo shop কী?'))[0]).toBe('Demo Shop checkout');
    expect(await titles('ক্যাশ খাতার কাজ কী')).toEqual(['Finance app']);
    expect(await titles('ছুটিটা কবে')).toEqual(['Leave rules']);
    expect(await titles("zzz' or 1=1 --")).toEqual([]);
    expect(await titles('?!')).toEqual([]);
    const broken = {
      prepare: () => ({ bind: () => ({ all: () => Promise.reject(new Error('no table')) }) }),
    };
    expect(await knowledgeForQuestion(broken as unknown as D1Database, OWNER, 'demo', '')).toEqual([]);
  });
});
