import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { BackupDocument } from '../../shared/contracts/backup';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { reserveTurn } from '../../worker/src/repositories/turns';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const APP_ORIGIN = 'http://localhost:8787';
const UNICODE = 'স্টক মিলান 🙂 "q" \\ \n\tশেষ';

let signer: TestSigner;
let deps: HandlerDeps;
let upstream: ReturnType<typeof vi.fn<(r: Request) => Promise<Response>>>;

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const h = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  for (const [k, v] of Object.entries(headers)) h.set(k, v);
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await handleRequest(new Request(`https://rar-ai.example.workers.dev${path}`, init), env, deps);
  return { status: res.status, text: await res.text() };
}

const importDoc = (doc: unknown, headers?: Record<string, string>) =>
  call('POST', '/api/v1/import', doc, headers);
const json = <T>(text: string) => JSON.parse(text) as T;
const count = async (table: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

const turn = (over: Record<string, unknown> = {}) => ({
  input_text: 'প্রশ্ন',
  output_text: 'উত্তর',
  model_id: 'openrouter/free',
  provider_id: 'openrouter',
  status: 'completed',
  created_at: 1_000,
  ...over,
});
const conversation = (title: string, turns: unknown[] = [turn()]) => ({ title, created_at: 500, turns });
const doc = (conversations: unknown[], extra: Record<string, unknown> = {}) => ({
  schema_version: 1,
  conversations,
  ...extra,
});

async function seedConversations(n: number) {
  const stmts = Array.from({ length: n }, (_, i) =>
    env.DB.prepare(
      'INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, 1, 1)',
    ).bind(crypto.randomUUID(), OWNER, `seed ${i}`),
  );
  if (stmts.length) await env.DB.batch(stmts);
}

describe('validated atomic import and storage admission (T14)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    upstream = vi.fn<(r: Request) => Promise<Response>>(
      async () => new Response('should not be called', { status: 500 }),
    );
    deps = { getKey: signer.getKey, upstream };
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
    ]);
  });

  it('imports an exported file unchanged and round-trips it exactly (Unicode included)', async () => {
    const original = doc(
      [
        conversation('বাজেট ২০২৬ 🙂', [
          turn({ input_text: UNICODE, output_text: `উত্তর ${UNICODE}` }),
          turn({ status: 'failed', output_text: '', created_at: 1_100 }),
          turn({ status: 'interrupted', output_text: 'অর্ধেক', created_at: 1_200 }),
        ]),
        conversation('Second', []),
      ],
      { settings: { theme: 'dark', locale: 'en' }, exported_at: 2_000, omitted_active_count: 0 },
    );
    const res = await importDoc(original);
    expect(res.status).toBe(200);
    expect(json<{ data: unknown }>(res.text).data).toEqual({
      imported_conversations: 2,
      imported_turns: 3,
      settings_applied: true,
      imported_memory_notes: 0,
      memory_profile_applied: false,
    });

    const exported = json<BackupDocument>((await call('GET', '/api/v1/export')).text);
    expect(exported.settings).toEqual({ theme: 'dark', locale: 'en' });
    expect(exported.conversations).toEqual(
      (original.conversations as { title: string; created_at: number; turns: unknown[] }[]).map((c) => ({
        title: c.title,
        created_at: c.created_at,
        turns: c.turns,
      })),
    );
    expect(upstream).not.toHaveBeenCalled();
  });

  it('regenerates IDs and ownership: importing twice creates new copies, never replaces', async () => {
    await importDoc(doc([conversation('Copy me')]));
    await importDoc(doc([conversation('Copy me')]));
    expect(await count('conversations')).toBe(2);
    const ids = await env.DB.prepare('SELECT id, owner_id FROM conversations').all<{
      id: string;
      owner_id: string;
    }>();
    expect(new Set(ids.results.map((r) => r.id)).size).toBe(2);
    expect(ids.results.every((r) => r.owner_id === OWNER)).toBe(true);
    const turns = await env.DB.prepare(
      'SELECT retry_of, error_code, finished_at, created_at FROM turns',
    ).all();
    expect(turns.results.every((t) => t.retry_of === null && t.finished_at === t.created_at)).toBe(true);
  });

  it('stores imported failed/interrupted turns as terminal with a safe error code', async () => {
    await importDoc(doc([conversation('x', [turn({ status: 'failed', output_text: '' })])]));
    expect(await env.DB.prepare('SELECT status, error_code FROM turns').first()).toEqual({
      status: 'failed',
      error_code: 'IMPORTED',
    });
  });

  it('applies a settings-only import with zero conversations', async () => {
    const res = await importDoc(doc([], { settings: { theme: 'light', locale: 'en' } }));
    expect(json<{ data: unknown }>(res.text).data).toEqual({
      imported_conversations: 0,
      imported_turns: 0,
      settings_applied: true,
      imported_memory_notes: 0,
      memory_profile_applied: false,
    });
    expect(await env.DB.prepare('SELECT theme, locale, revision FROM settings').first()).toEqual({
      theme: 'light',
      locale: 'en',
      revision: 1,
    });
  });

  it.each([
    [
      'one bad turn status (active state)',
      doc([conversation('ok'), conversation('bad', [turn(), turn({ status: 'accepted' })])]),
    ],
    ['completed with empty output', doc([conversation('a', [turn({ output_text: '  ' })])])],
    ['unknown top-level field', doc([conversation('a')], { owner_id: OWNER })],
    ['unknown conversation field', doc([{ ...conversation('a'), id: crypto.randomUUID() }])],
    ['unknown turn field', doc([conversation('a', [turn({ retry_of: crypto.randomUUID() })])])],
    ['unknown settings field', doc([], { settings: { theme: 'dark', locale: 'bn', revision: 3 } })],
    ['wrong schema version', { ...doc([conversation('a')]), schema_version: 3 }],
    ['blank title', doc([conversation('   ')])],
    ['121-code-point title', doc([conversation('অ'.repeat(121))])],
    ['12,001-code-point input', doc([conversation('a', [turn({ input_text: 'অ'.repeat(12_001) })])])],
    ['32,001-code-point output', doc([conversation('a', [turn({ output_text: 'অ'.repeat(32_001) })])])],
    ['201-char model ID', doc([conversation('a', [turn({ model_id: `v/${'m'.repeat(199)}` })])])],
    ['unknown provider', doc([conversation('a', [turn({ provider_id: 'openai' })])])],
    ['negative timestamp', doc([conversation('a', [turn({ created_at: -1 })])])],
    ['far-future timestamp', doc([conversation('a', [turn({ created_at: Date.now() + 3 * 86_400_000 })])])],
    ['101 conversations', doc(Array.from({ length: 101 }, (_, i) => conversation(`c${i}`, [])))],
    [
      '1,001 turns',
      doc(
        Array.from({ length: 11 }, (_, i) =>
          conversation(
            `c${i}`,
            Array.from({ length: 91 }, () => turn()),
          ),
        ),
      ),
    ],
    ['empty document', doc([])],
    ['not an object', [1, 2, 3]],
  ])('rejects %s with 400 and writes nothing', async (_n, body) => {
    const res = await importDoc(body);
    expect(res.status).toBe(400);
    expect(json<{ error: { code: string } }>(res.text).error.code).toBe('VALIDATION');
    expect(await count('conversations')).toBe(0);
    expect(await count('turns')).toBe(0);
    expect(await env.DB.prepare('SELECT revision FROM settings').first()).toEqual({ revision: 0 });
  });

  it('imports the maximum 100 conversations / 1,000 turns in one atomic batch', async () => {
    const full = doc(
      Array.from({ length: 100 }, (_, i) =>
        conversation(
          `m${i}`,
          Array.from({ length: 10 }, () => turn()),
        ),
      ),
    );
    const res = await importDoc(full);
    expect(res.status).toBe(200);
    expect(await count('conversations')).toBe(100);
    expect(await count('turns')).toBe(1000);
    expect((await call('GET', '/api/v1/export')).status).toBe(200);
  });

  it('rejects a body over 5 MiB with 413', async () => {
    const big = JSON.stringify(
      doc([conversation('a', [turn({ output_text: 'x'.repeat(5 * 1024 * 1024) })])]),
    );
    expect((await importDoc(big)).status).toBe(413);
  });

  it('reserves exportability: an import that would exceed 100 conversations fails with 507 STORAGE_LIMIT', async () => {
    await seedConversations(90);
    const res = await importDoc(doc(Array.from({ length: 11 }, (_, i) => conversation(`n${i}`))));
    expect(res.status).toBe(507);
    expect(json<{ error: { code: string } }>(res.text).error.code).toBe('STORAGE_LIMIT');
    expect(await count('conversations')).toBe(90);
    expect(await count('turns')).toBe(0);
    expect((await importDoc(doc(Array.from({ length: 10 }, (_, i) => conversation(`n${i}`))))).status).toBe(
      200,
    );
  });

  it('lets only one of two racing imports fit the cap', async () => {
    const batch = doc(Array.from({ length: 60 }, (_, i) => conversation(`r${i}`, [])));
    const results = await Promise.all([importDoc(batch), importDoc(batch)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 507]);
    expect(await count('conversations')).toBe(60);
  });

  it('refuses to import during a live generation (409 BUSY)', async () => {
    await env.DB.prepare('UPDATE owners SET lease_request_id = ?1, lease_expires_at = ?2')
      .bind(crypto.randomUUID(), Date.now() + 60_000)
      .run();
    const res = await importDoc(doc([conversation('a')]));
    expect(res.status).toBe(409);
    expect(await count('conversations')).toBe(0);
  });

  it('applies the same admission to new conversations and new turns', async () => {
    await seedConversations(100);
    const created = await call('POST', '/api/v1/conversations', { id: crypto.randomUUID() });
    expect(created.status).toBe(507);

    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
    ]);
    const conv = crypto.randomUUID();
    await env.DB.prepare(
      "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'full', 1, 1)",
    )
      .bind(conv, OWNER)
      .run();
    await env.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 1000)
       INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, status, created_at, finished_at)
       SELECT printf('%08d-3333-4333-8333-%012d', i, i), printf('%08d-4444-4444-8444-%012d', i, i), ?1, ?2, i, 'q', 'a', 'openrouter/free', 'completed', 1, 2 FROM n`,
    )
      .bind(OWNER, conv)
      .run();
    const reserved = reserveTurn(
      env.DB,
      OWNER,
      conv,
      {
        requestId: crypto.randomUUID(),
        text: 'আরেকটি',
        modelId: 'openrouter/free',
        providerId: 'openrouter',
        expectedRevision: 0,
        retryOf: null,
        attachments: [],
      },
      { now: Date.now(), limits: { providerCap: 45, poolCap: 45 } },
    );
    await expect(reserved).rejects.toMatchObject({ code: 'STORAGE_LIMIT' });
    expect(await count('turns')).toBe(1000);
  });

  it('requires a matching Origin and a JSON content type', async () => {
    expect((await importDoc(doc([conversation('a')]), { origin: 'https://evil.example' })).status).toBe(403);
    expect((await importDoc(doc([conversation('a')]), { 'content-type': 'text/plain' })).status).toBe(415);
    expect(await count('conversations')).toBe(0);
  });
});
