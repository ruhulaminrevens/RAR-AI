import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { ConversationSummary, Turn } from '../../shared/contracts/conversations';
import { handleRequest } from '../../worker/src/index';
import {
  createConversation,
  listConversations,
  readConversationPage,
} from '../../worker/src/repositories/conversations';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER_ID = '66666666-6666-4666-8666-666666666666';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const BANGLA = 'বাজেট ও বিক্রয় বিশ্লেষণ';

let signer: TestSigner;

interface ApiBody {
  data?: unknown;
  error?: { code: string };
}

async function call(
  path: string,
  opts: { method?: string; body?: unknown; token?: string | null; headers?: Record<string, string> } = {},
) {
  const method = opts.method ?? 'GET';
  const headers = new Headers();
  const token = opts.token === undefined ? await signer.sign({}) : opts.token;
  if (token !== null) headers.set('cf-access-jwt-assertion', token);
  if (method !== 'GET') {
    headers.set('origin', APP_ORIGIN);
    headers.set('content-type', 'application/json');
  }
  for (const [name, value] of Object.entries(opts.headers ?? {})) {
    if (value === '') headers.delete(name);
    else headers.set(name, value);
  }
  const init: RequestInit = { method, headers };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);
  const res = await handleRequest(new Request(`${HOST}${path}`, init), env, { getKey: signer.getKey });
  return { status: res.status, body: (await res.json()) as ApiBody };
}

const create = (body: unknown) => call('/api/v1/conversations', { method: 'POST', body });

function id(n: number): string {
  return `00000000-0000-4000-8000-${n.toString().padStart(12, '0')}`;
}

async function seedConversation(n: number, title: string, updatedAt: number) {
  await env.DB.prepare(
    'INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, 1, ?4)',
  )
    .bind(id(n), OWNER_ID, title, updatedAt)
    .run();
}

/** Inserts `count` completed turns with ordinals 1..count (synthetic, Unicode content). */
async function seedTurns(conversationId: string, count: number) {
  await env.DB.prepare(
    `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < ?3)
     INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                        requested_model, status, created_at, finished_at)
     SELECT printf('%08d-1111-4111-8111-%012d', i, i), printf('%08d-2222-4222-8222-%012d', i, i),
            ?1, ?2, i, 'প্রশ্ন ' || i || ' 🙂', 'উত্তর ' || i, 'openrouter/free', 'completed', i, i
       FROM n`,
  )
    .bind(OWNER_ID, conversationId, count)
    .run();
}

describe('conversation create/list/read (T07)', () => {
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

  describe('POST /api/v1/conversations', () => {
    it('creates with the default title and revision 0 (201)', async () => {
      const res = await create({ id: id(1) });
      expect(res.status).toBe(201);
      const c = res.body.data as ConversationSummary;
      expect(c).toMatchObject({ id: id(1), title: 'New chat', revision: 0 });
      expect(c.created_at).toBe(c.updated_at);
    });

    it('stores a trimmed Unicode title', async () => {
      const res = await create({ id: id(2), title: `  ${BANGLA} 🙂  ` });
      expect(res.status).toBe(201);
      expect((res.body.data as ConversationSummary).title).toBe(`${BANGLA} 🙂`);
    });

    it('accepts 120 code points even when that is 240 UTF-16 units', async () => {
      const title = '🙂'.repeat(120);
      expect(title.length).toBe(240);
      expect((await create({ id: id(3), title })).status).toBe(201);
      expect((await create({ id: id(4), title: '🙂'.repeat(121) })).status).toBe(400);
    });

    it('is idempotent: the same owned ID returns the existing row (200) unchanged', async () => {
      const first = await create({ id: id(5), title: 'Original' });
      const again = await create({ id: id(5), title: 'Different' });
      expect(again.status).toBe(200);
      expect(again.body.data).toEqual(first.body.data);
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM conversations').first<{ n: number }>();
      expect(count?.n).toBe(1);
    });

    it.each([
      ['missing id', { title: 'x' }],
      ['too-long UUID', { id: `${id(6)}a` }],
      ['non-canonical UUID', { id: 'ABCDEF00-0000-4000-8000-000000000000' }],
      ['blank title', { id: id(7), title: '   ' }],
      ['multi-line title', { id: id(8), title: 'line1\nline2' }],
      ['lone surrogate', { id: id(9), title: 'bad\ud800' }],
      ['non-string title', { id: id(10), title: 42 }],
      ['unknown field', { id: id(11), revision: 5 }],
      ['owner field', { id: id(12), owner_id: OWNER_ID }],
    ])('rejects %s with 400 and writes nothing', async (_name, body) => {
      const res = await create(body);
      expect(res.status).toBe(400);
      const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM conversations').first<{ n: number }>();
      expect(count?.n).toBe(0);
    });

    it('requires a matching Origin and a verified JWT', async () => {
      expect(
        (
          await call('/api/v1/conversations', {
            method: 'POST',
            body: { id: id(13) },
            headers: { origin: '' },
          })
        ).status,
      ).toBe(403);
      expect(
        (await call('/api/v1/conversations', { method: 'POST', body: { id: id(13) }, token: null })).status,
      ).toBe(401);
    });
  });

  describe('GET /api/v1/conversations', () => {
    it('orders by updated_at desc with id desc tie-break and pages without gaps or duplicates', async () => {
      await seedConversation(1, 'one', 100);
      await seedConversation(2, 'two', 300);
      await seedConversation(3, 'three', 200);
      await seedConversation(4, 'four', 200);
      await seedConversation(5, 'five', 50);
      const seen: string[] = [];
      let cursor: string | null = null;
      let pages = 0;
      do {
        const qs: string = cursor ? `&cursor=${encodeURIComponent(cursor)}` : '';
        const res = await call(`/api/v1/conversations?limit=2${qs}`);
        expect(res.status).toBe(200);
        const page = res.body.data as { items: ConversationSummary[]; next_cursor: string | null };
        seen.push(...page.items.map((c) => c.id));
        cursor = page.next_cursor;
        pages += 1;
      } while (cursor && pages < 10);
      expect(seen).toEqual([id(2), id(4), id(3), id(1), id(5)]);
      expect(pages).toBe(3);
    });

    it('defaults to 30 items per page', async () => {
      for (let n = 1; n <= 31; n += 1) await seedConversation(n, `c${n}`, n);
      const page = (await call('/api/v1/conversations')).body.data as {
        items: unknown[];
        next_cursor: string | null;
      };
      expect(page.items).toHaveLength(30);
      expect(page.next_cursor).not.toBeNull();
    });

    it('searches titles literally, escaping % _ and \\', async () => {
      await seedConversation(1, '100% done', 1);
      await seedConversation(2, '100 done', 2);
      await seedConversation(3, 'a_b', 3);
      await seedConversation(4, 'axb', 4);
      await seedConversation(5, 'path\\to', 5);
      await seedConversation(6, BANGLA, 6);
      const titles = async (q: string) =>
        (
          (await call(`/api/v1/conversations?query=${encodeURIComponent(q)}`)).body.data as {
            items: ConversationSummary[];
          }
        ).items.map((c) => c.title);
      expect(await titles('%')).toEqual(['100% done']);
      expect(await titles('_')).toEqual(['a_b']);
      expect(await titles('\\')).toEqual(['path\\to']);
      expect(await titles('বিক্রয়')).toEqual([BANGLA]);
      expect(await titles('  done ')).toEqual(['100 done', '100% done']);
    });

    it('binds the cursor to the normalized query and rejects tampering', async () => {
      for (let n = 1; n <= 3; n += 1) await seedConversation(n, `alpha ${n}`, n);
      const page = (await call('/api/v1/conversations?query=alpha&limit=1')).body.data as {
        next_cursor: string;
      };
      expect(
        (await call(`/api/v1/conversations?query=%20alpha%20&limit=1&cursor=${page.next_cursor}`)).status,
      ).toBe(200);
      expect((await call(`/api/v1/conversations?query=beta&limit=1&cursor=${page.next_cursor}`)).status).toBe(
        400,
      );
      expect((await call(`/api/v1/conversations?cursor=${page.next_cursor}x`)).status).toBe(400);
      expect((await call('/api/v1/conversations?cursor=not*base64')).status).toBe(400);
    });

    it.each(['0', '31', 'abc', '-1', '1.5'])('rejects limit=%s', async (limit) => {
      expect((await call(`/api/v1/conversations?limit=${limit}`)).status).toBe(400);
    });

    it('rejects queries over 120 code points', async () => {
      expect((await call(`/api/v1/conversations?query=${encodeURIComponent('অ'.repeat(121))}`)).status).toBe(
        400,
      );
      expect((await call(`/api/v1/conversations?query=${encodeURIComponent('অ'.repeat(120))}`)).status).toBe(
        200,
      );
    });

    it('requires a verified JWT', async () => {
      expect((await call('/api/v1/conversations', { token: null })).status).toBe(401);
    });
  });

  describe('GET /api/v1/conversations/:id', () => {
    it('returns the latest 100 turns in display order and pages toward older turns', async () => {
      await seedConversation(1, BANGLA, 10);
      await seedTurns(id(1), 250);
      const first = (await call(`/api/v1/conversations/${id(1)}`)).body.data as {
        conversation: ConversationSummary;
        turns: Turn[];
        next_cursor: string | null;
      };
      expect(first.conversation.title).toBe(BANGLA);
      expect(first.turns).toHaveLength(100);
      expect(first.turns[0]?.input_text).toBe('প্রশ্ন 151 🙂');
      expect(first.turns[99]?.input_text).toBe('প্রশ্ন 250 🙂');
      expect(Object.keys(first.turns[0] ?? {}).sort()).toEqual(
        [
          'actual_model',
          'conversation_id',
          'created_at',
          'error_code',
          'finished_at',
          'id',
          'input_text',
          'output_text',
          'provider_id',
          'requested_model',
          'retry_of',
          'status',
        ].sort(),
      );
      const second = (await call(`/api/v1/conversations/${id(1)}?cursor=${first.next_cursor}`)).body.data as {
        turns: Turn[];
        next_cursor: string | null;
      };
      expect(second.turns.map((t) => t.output_text)).toEqual(
        Array.from({ length: 100 }, (_, i) => `উত্তর ${i + 51}`),
      );
      const third = (await call(`/api/v1/conversations/${id(1)}?cursor=${second.next_cursor}&limit=100`)).body
        .data as { turns: Turn[]; next_cursor: string | null };
      expect(third.turns).toHaveLength(50);
      expect(third.next_cursor).toBeNull();
    });

    it('returns an empty turn list for a new conversation', async () => {
      await create({ id: id(2) });
      const res = await call(`/api/v1/conversations/${id(2)}`);
      expect(res.status).toBe(200);
      expect(res.body.data).toMatchObject({ turns: [], next_cursor: null });
    });

    it('rejects a cursor from another conversation', async () => {
      await seedConversation(1, 'a', 1);
      await seedConversation(2, 'b', 2);
      await seedTurns(id(1), 3);
      const page = (await call(`/api/v1/conversations/${id(1)}?limit=1`)).body.data as {
        next_cursor: string;
      };
      expect((await call(`/api/v1/conversations/${id(2)}?cursor=${page.next_cursor}`)).status).toBe(400);
    });

    it('returns JSON 404 for unknown or malformed IDs', async () => {
      expect((await call(`/api/v1/conversations/${id(99)}`)).status).toBe(404);
      expect((await call('/api/v1/conversations/not-a-uuid')).status).toBe(404);
      expect((await call('/api/v1/conversations/')).status).toBe(404);
    });

    it('requires a verified JWT', async () => {
      await seedConversation(1, 'a', 1);
      expect((await call(`/api/v1/conversations/${id(1)}`, { token: null })).status).toBe(401);
    });
  });

  describe('owner filtering in repositories', () => {
    // The singleton owner constraint makes a second real owner impossible, so the
    // owner filter is proven by calling repositories with a different owner ID.
    const OTHER = '77777777-7777-4777-8777-777777777777';

    it("never reveals or reuses another owner's conversation", async () => {
      await seedConversation(1, 'private', 1);
      await seedTurns(id(1), 2);
      expect(await listConversations(env.DB, OTHER, { pattern: null, limit: 30, after: null })).toEqual([]);
      expect(
        await readConversationPage(env.DB, OTHER, id(1), { limit: 100, beforeOrdinal: null }),
      ).toBeNull();
      await expect(createConversation(env.DB, OTHER, { id: id(1), title: 'steal' }, 5)).rejects.toMatchObject(
        {
          code: 'IDEMPOTENCY_CONFLICT',
        },
      );
      const row = await env.DB.prepare('SELECT owner_id, title FROM conversations WHERE id = ?1')
        .bind(id(1))
        .first();
      expect(row).toEqual({ owner_id: OWNER_ID, title: 'private' });
    });
  });
});
