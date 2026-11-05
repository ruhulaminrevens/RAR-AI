/**
 * T18b — Bangla NFC normalization for conversation titles and search.
 * য় ড় ঢ় arrive as one code point (U+09DF/U+09DC/U+09DD) or as letter + nukta;
 * ো ৌ as one code point or as two parts. Either form of title or query must match.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ConversationPage, ConversationSummary } from '../../shared/contracts/conversations';
import { handleRequest } from '../../worker/src/index';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER_ID = '77777777-7777-4777-8777-777777777777';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';

// "আয়ের রিপোর্ট" and "বড় বই" and "বৌভাত ও ছোটো" in both encodings.
const YA_PRE = 'আয়ের রিপোর্ট';
const YA_DEC = 'আয়ের রিপোর্ট';
const RA_PRE = 'বড় বই';
const RA_DEC = 'বড় বই';
const O_TWO = 'বৌভাত ও ছোটো';
const O_ONE = 'বৌভাত ও ছোটো';

let signer: TestSigner;

async function call(method: string, path: string, body?: unknown) {
  const headers = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}) });
  if (method !== 'GET') {
    headers.set('origin', APP_ORIGIN);
    headers.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleRequest(new Request(`${HOST}${path}`, init), env, { getKey: signer.getKey });
  return { status: res.status, body: (await res.json()) as { data?: unknown; error?: { code: string } } };
}

const id = (n: number) => `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;

/** A title as an older version stored it (not normalized), written straight to D1. */
async function seedRaw(n: number, title: string, updatedAt: number) {
  await env.DB.prepare(
    'INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4)',
  )
    .bind(id(n), OWNER_ID, title, updatedAt)
    .run();
}

async function search(query: string, cursor?: string) {
  const qs = new URLSearchParams({ query, limit: '2', ...(cursor ? { cursor } : {}) });
  const res = await call('GET', `/api/v1/conversations?${qs.toString()}`);
  expect(res.status).toBe(200);
  return res.body.data as ConversationPage;
}

const storedTitle = async (n: number) =>
  (
    await env.DB.prepare('SELECT title FROM conversations WHERE id = ?1')
      .bind(id(n))
      .first<{ title: string }>()
  )?.title;

describe('Bangla title and search normalization (T18b)', () => {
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

  it('finds old titles in either encoding with a query in either encoding', async () => {
    await seedRaw(1, YA_PRE, 10);
    await seedRaw(2, YA_DEC, 20);
    await seedRaw(3, RA_PRE, 30);
    await seedRaw(4, O_TWO, 40);
    await seedRaw(5, 'অন্য বিষয়', 50);
    for (const q of ['আয়ের', 'আয়ের']) {
      const ids = (await search(q)).items.map((c) => c.id);
      expect(ids).toEqual([id(2), id(1)]);
    }
    for (const q of ['বড়', 'বড়']) {
      expect((await search(q)).items.map((c) => c.id)).toEqual([id(3)]);
    }
    for (const q of ['বৌভাত', 'বৌভাত', 'ছোটো', 'ছোটো']) {
      expect((await search(q)).items.map((c) => c.id)).toEqual([id(4)]);
    }
    // Old rows keep their stored text: only the comparison is folded.
    expect(await storedTitle(1)).toBe(YA_PRE);
    expect(await storedTitle(4)).toBe(O_TWO);
  });

  it('keeps paging stable with a cursor bound to the normalized query', async () => {
    await seedRaw(1, `${YA_PRE} ১`, 10);
    await seedRaw(2, `${YA_DEC} ২`, 20);
    await seedRaw(3, `${YA_PRE} ৩`, 30);
    const first = await search('আয়ের');
    expect(first.items.map((c) => c.id)).toEqual([id(3), id(2)]);
    expect(first.next_cursor).not.toBeNull();
    // The same cursor works with the other encoding of the query, since both normalize to one form.
    const second = await search('আয়ের', first.next_cursor ?? '');
    expect(second.items.map((c) => c.id)).toEqual([id(1)]);
    expect(second.next_cursor).toBeNull();
    const other = await call(
      'GET',
      `/api/v1/conversations?${new URLSearchParams({ query: 'রিপোর্ট', cursor: first.next_cursor ?? '' }).toString()}`,
    );
    expect(other.status).toBe(400);
  });

  it('stores new and renamed titles as NFC, checking the limit after normalizing', async () => {
    const created = await call('POST', '/api/v1/conversations', { id: id(1), title: `  ${YA_PRE}  ` });
    expect(created.status).toBe(201);
    expect((created.body.data as ConversationSummary).title).toBe(YA_DEC);
    expect(await storedTitle(1)).toBe(YA_DEC);

    const renamed = await call('PATCH', `/api/v1/conversations/${id(1)}`, {
      title: O_TWO,
      expected_revision: 0,
    });
    expect(renamed.status).toBe(200);
    expect(await storedTitle(1)).toBe(O_ONE);

    // 120 single-code-point য় would become 240 code points: refused, nothing changes.
    const tooLong = await call('PATCH', `/api/v1/conversations/${id(1)}`, {
      title: 'য়'.repeat(120),
      expected_revision: 1,
    });
    expect(tooLong.status).toBe(400);
    expect(await storedTitle(1)).toBe(O_ONE);
    // 60 of them fit exactly after normalizing.
    const fits = await call('PATCH', `/api/v1/conversations/${id(1)}`, {
      title: 'য়'.repeat(60),
      expected_revision: 1,
    });
    expect(fits.status).toBe(200);
    expect(await storedTitle(1)).toBe('য়'.repeat(60));
  });

  it('normalizes imported titles and keeps other text as written', async () => {
    const res = await call('POST', '/api/v1/import', {
      schema_version: 1,
      conversations: [
        {
          title: RA_PRE,
          created_at: 5,
          turns: [
            {
              input_text: YA_PRE,
              output_text: 'উত্তর',
              model_id: 'openrouter/free',
              status: 'completed',
              created_at: 6,
            },
          ],
        },
      ],
    });
    expect(res.status).toBe(200);
    const row = await env.DB.prepare(
      'SELECT c.title, t.input_text FROM conversations c JOIN turns t ON t.conversation_id = c.id WHERE c.owner_id = ?1',
    )
      .bind(OWNER_ID)
      .first<{ title: string; input_text: string }>();
    expect(row).toEqual({ title: RA_DEC, input_text: YA_PRE });
    expect((await search('বড়')).items).toHaveLength(1);
  });
});
