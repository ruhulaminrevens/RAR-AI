import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

/**
 * T138 — the six memory acceptance cases of docs/RAR_AI_UPGRADE.md, run against
 * the real Worker API with a stub provider. Sessions A and B are two clients of
 * the same signed-in owner; C is a separate invited member. The model context
 * is inspected only through the stub here; staging records pass/fail only.
 * All text is synthetic.
 */

const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc01';
const MEMBER = 'cccccccc-cccc-4ccc-8ccc-cccccccccc02';
const MEMBER_SUB = 'acceptance-member-c';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const NOTE = '00000000-0000-4000-8000-00000000ac01';
const LILAC = 'Demo project colour is lilac';
const AMBER = 'Demo project colour is amber';
const enc = new TextEncoder();

const MODELS = {
  data: [
    {
      id: 'openrouter/free',
      name: 'Free Models Router',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0', completion: '0' },
    },
  ],
};

type Who = 'A' | 'B' | 'C';

let signer: TestSigner;
let testEnv: typeof env;
let pending: Promise<unknown>[];
let contexts: string[];
let sharedDeps: HandlerDeps;

const sse = () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(
          enc.encode(
            `data: ${JSON.stringify({ model: 'vendor/routed:free', choices: [{ delta: { content: 'ঠিক আছে' } }] })}\n\n`,
          ),
        );
        c.enqueue(enc.encode('data: [DONE]\n\n'));
        c.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );

async function call(who: Who, method: string, path: string, body?: unknown) {
  const sub = who === 'C' ? MEMBER_SUB : OWNER_SUB;
  const token = await signer.sign({ email: `${sub}@example.com` }, { subject: sub });
  const h = new Headers({ 'cf-access-jwt-assertion': token });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = JSON.stringify(body);
  return handleRequest(new Request(`${HOST}${path}`, init), testEnv, sharedDeps);
}

async function list(who: Who) {
  const res = await call(who, 'GET', '/api/v1/memories');
  expect(res.status).toBe(200);
  return (
    (await res.json()) as {
      data: { notes: { id: string; text: string; revision: number }[]; enabled: boolean };
    }
  ).data;
}

/** Starts a fresh conversation and returns the exact context sent to the stub provider. */
async function freshChatContext(who: Who): Promise<string> {
  const conv = crypto.randomUUID();
  const owner = who === 'C' ? MEMBER : OWNER;
  await env.DB.prepare(
    "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
  )
    .bind(conv, owner)
    .run();
  const before = contexts.length;
  const res = await call(who, 'POST', `/api/v1/conversations/${conv}/turns`, {
    request_id: crypto.randomUUID(),
    text: 'আমার demo project-এর রং কী?',
    model_id: 'openrouter/free',
    expected_revision: 0,
  });
  const text = await res.text();
  await Promise.all(pending);
  expect(text).toContain('event: completed');
  expect(contexts.length).toBe(before + 1);
  return contexts.at(-1) as string;
}

const occurrences = (haystack: string, needle: string) => haystack.split(needle).length - 1;

async function setMemoryEnabled(enabled: boolean) {
  const settings = (await (await call('A', 'GET', '/api/v1/settings')).json()) as {
    data: { theme: string; locale: string; revision: number };
  };
  const res = await call('A', 'PATCH', '/api/v1/settings', {
    theme: settings.data.theme,
    locale: settings.data.locale,
    memory_enabled: enabled,
    expected_revision: settings.data.revision,
  });
  expect(res.status).toBe(200);
}

describe('memory acceptance script on synthetic accounts (T138)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    contexts = [];
    testEnv = { ...env, OPENROUTER_API_KEY: 'mock-key-not-real' };
    sharedDeps = {
      getKey: signer.getKey,
      registry: new ModelRegistry(async () => new Response(JSON.stringify(MODELS))),
      upstream: vi.fn(async (req: Request) => {
        contexts.push(await req.text());
        return sse();
      }),
      waitUntil: (p) => {
        pending.push(p);
      },
    };
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, email, role, daily_free_limit, created_at) VALUES (?1, ?2, ?3, 'member', 5, 2)",
      ).bind(MEMBER, MEMBER_SUB, `${MEMBER_SUB}@example.com`),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 2)').bind(MEMBER),
    ]);
  });

  it('1 save and recall: A saves, B sees exactly one note, a fresh chat carries it once', async () => {
    expect((await call('A', 'POST', '/api/v1/memories', { id: NOTE, text: LILAC })).status).toBe(201);
    const seenByB = await list('B');
    expect(seenByB.notes).toEqual([expect.objectContaining({ id: NOTE, text: LILAC, revision: 0 })]);
    expect(occurrences(await freshChatContext('B'), LILAC)).toBe(1);
  });

  it('2 conflicting edits: the stale revision is refused and a reload shows the winner', async () => {
    await call('A', 'POST', '/api/v1/memories', { id: NOTE, text: LILAC });
    const n = (await list('B')).notes[0]?.revision as number;
    const a = await call('A', 'PATCH', `/api/v1/memories/${NOTE}`, { text: AMBER, expected_revision: n });
    expect(a.status).toBe(200);
    const b = await call('B', 'PATCH', `/api/v1/memories/${NOTE}`, {
      text: 'Demo project colour is teal',
      expected_revision: n,
    });
    expect(b.status).toBe(409);
    expect(((await b.json()) as { error: { code: string } }).error.code).toBe('REVISION_CONFLICT');
    expect((await list('B')).notes).toEqual([expect.objectContaining({ text: AMBER, revision: n + 1 })]);
  });

  it('3 disable: no note in a new chat; re-enabling keeps the stored note', async () => {
    await call('A', 'POST', '/api/v1/memories', { id: NOTE, text: LILAC });
    await setMemoryEnabled(false);
    expect(await freshChatContext('A')).not.toContain(LILAC);
    expect((await list('A')).notes).toHaveLength(1);
    await setMemoryEnabled(true);
    expect((await list('B')).notes).toEqual([expect.objectContaining({ id: NOTE, text: LILAC })]);
    expect(occurrences(await freshChatContext('B'), LILAC)).toBe(1);
  });

  it("4 isolation: member C never reads, changes or receives A's note", async () => {
    await call('A', 'POST', '/api/v1/memories', { id: NOTE, text: LILAC });
    const mine = await list('C');
    expect(mine.notes).toEqual([]);
    for (const res of [
      await call('C', 'PATCH', `/api/v1/memories/${NOTE}`, { text: 'x', expected_revision: 0 }),
      await call('C', 'DELETE', `/api/v1/memories/${NOTE}`, { expected_revision: 0 }),
    ]) {
      expect(res.status).toBe(404);
      expect(await res.text()).not.toContain(LILAC);
    }
    // Reusing A's ID from C must not overwrite or reveal A's row.
    const reuse = await call('C', 'POST', '/api/v1/memories', { id: NOTE, text: 'member note' });
    expect(reuse.status).not.toBe(200);
    expect(await reuse.text()).not.toContain(LILAC);
    expect(await freshChatContext('C')).not.toContain(LILAC);
    expect((await list('A')).notes).toEqual([expect.objectContaining({ text: LILAC, revision: 0 })]);
  });

  it('5 secret guard: a blocked synthetic fixture is refused with no write and no log echo', async () => {
    const fixture = 'password: synthetic-demo-value';
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const res = await call('A', 'POST', '/api/v1/memories', { id: NOTE, text: fixture });
    const lines = log.mock.calls.map((c) => c.map(String).join(' ')).join('\n');
    log.mockRestore();
    expect(res.status).toBe(422);
    const body = await res.text();
    expect(JSON.parse(body).error.code).toBe('MEMORY_SECRET');
    expect(body).not.toContain('synthetic-demo-value');
    expect(lines).not.toContain('synthetic-demo-value');
    expect((await list('A')).notes).toEqual([]);
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM memories WHERE owner_id = ?1').bind(OWNER).first('n'),
    ).toBe(0);
  });

  it('6 delete and recover: the note never comes back in lists or a fresh chat', async () => {
    await call('A', 'POST', '/api/v1/memories', { id: NOTE, text: LILAC });
    expect((await call('A', 'DELETE', `/api/v1/memories/${NOTE}`, { expected_revision: 0 })).status).toBe(
      200,
    );
    // B "reconnects" by reloading; a late replay of the original create must not resurrect it silently.
    expect((await list('B')).notes).toEqual([]);
    expect(await freshChatContext('B')).not.toContain(LILAC);
    expect((await call('B', 'DELETE', `/api/v1/memories/${NOTE}`, { expected_revision: 0 })).status).toBe(
      404,
    );
    expect((await list('A')).notes).toEqual([]);
  });
});
