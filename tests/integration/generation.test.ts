import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CONV = '00000000-0000-4000-8000-0000000000c9';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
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

let signer: TestSigner;
let testEnv: typeof env;
let pending: Promise<unknown>[];
let completionCalls: Request[];
let nextUpstream: () => Response | Promise<Response>;

const ev = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const delta = (content: string) => ev({ model: 'vendor/routed:free', choices: [{ delta: { content } }] });
const sse = (chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const x of chunks) c.enqueue(enc.encode(x));
        c.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );

function deps(): HandlerDeps {
  const upstream = vi.fn(async (req: Request) => {
    completionCalls.push(req);
    return nextUpstream();
  });
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(async () => new Response(JSON.stringify(MODELS))),
    upstream,
    waitUntil: (p) => {
      pending.push(p);
    },
  };
}

let sharedDeps: HandlerDeps;

async function call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const h = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  for (const [k, v] of Object.entries(headers)) h.set(k, v);
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return handleRequest(new Request(`${HOST}${path}`, init), testEnv, sharedDeps);
}

function turnBody(over: Record<string, unknown> = {}) {
  return {
    request_id: crypto.randomUUID(),
    text: 'বাজেট সারাংশ দিন',
    model_id: 'openrouter/free',
    expected_revision: 0,
    ...over,
  };
}

function parseSse(text: string) {
  return text
    .split('\n\n')
    .filter((b) => b.trim() !== '')
    .map((block) => {
      const event = /^event: (.+)$/m.exec(block)?.[1] ?? '';
      const data = JSON.parse(/^data: (.+)$/m.exec(block)?.[1] ?? 'null') as Record<string, unknown>;
      return { event, data };
    });
}

async function sendTurn(body: Record<string, unknown>) {
  const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, body);
  const text = await res.text();
  await Promise.all(pending);
  return {
    res,
    text,
    events: res.headers.get('content-type')?.startsWith('text/event-stream') ? parseSse(text) : [],
  };
}

async function dbTurn(id: string) {
  return env.DB.prepare(
    'SELECT status, output_text, actual_model, error_code, finished_at FROM turns WHERE id = ?1',
  )
    .bind(id)
    .first<Record<string, unknown>>();
}

const scalar = async (sql: string, ...b: unknown[]) =>
  Object.values(
    (await env.DB.prepare(sql)
      .bind(...b)
      .first<Record<string, unknown>>()) ?? { v: null },
  )[0];

describe('generation finalization, status and cancel (T12)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    completionCalls = [];
    nextUpstream = () => sse([delta('আয় '), delta('বেড়েছে'), 'data: [DONE]\n\n']);
    testEnv = { ...env, OPENROUTER_API_KEY: 'mock-key-not-real' };
    sharedDeps = deps();
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
      ).bind(CONV, OWNER),
    ]);
  });

  it('streams accepted -> deltas -> completed and commits before completed', async () => {
    const { res, events } = await sendTurn(turnBody());
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('text/event-stream; charset=utf-8');
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(events.map((e) => e.event)).toEqual(['accepted', 'delta', 'delta', 'completed']);
    const turnId = events[0]?.data.turn_id as string;
    expect(events[0]?.data).toEqual({ turn_id: turnId, conversation_revision: 1 });
    expect(events[3]?.data).toEqual({
      turn_id: turnId,
      conversation_revision: 2,
      status: 'completed',
      actual_model: 'vendor/routed:free',
    });
    expect(await dbTurn(turnId)).toMatchObject({
      status: 'completed',
      output_text: 'আয় বেড়েছে',
      error_code: null,
    });
    expect(await scalar('SELECT revision FROM conversations WHERE id = ?1', CONV)).toBe(2);
    expect(await scalar('SELECT lease_request_id FROM owners')).toBeNull();
    expect(completionCalls).toHaveLength(1);
  });

  it('sends prior successful turns as context and excludes failed ones', async () => {
    await sendTurn(turnBody({ text: 'প্রথম প্রশ্ন' }));
    nextUpstream = () => new Response('{"error":{"code":502,"message":"x"}}', { status: 502 });
    await sendTurn(turnBody({ text: 'ব্যর্থ প্রশ্ন', expected_revision: 2 }));
    nextUpstream = () => sse([delta('ok'), 'data: [DONE]\n\n']);
    await sendTurn(turnBody({ text: 'তৃতীয় প্রশ্ন', expected_revision: 4 }));
    const body = (await completionCalls[2]?.json()) as { messages: { role: string; content: string }[] };
    expect(body.messages.map((m) => m.content).slice(1)).toEqual([
      'প্রথম প্রশ্ন',
      'আয় বেড়েছে',
      'তৃতীয় প্রশ্ন',
    ]);
  });

  it('returns the stored turn as JSON for a duplicate request without calling the provider', async () => {
    const body = turnBody();
    await sendTurn(body);
    const again = await call('POST', `/api/v1/conversations/${CONV}/turns`, body);
    expect(again.status).toBe(200);
    expect(again.headers.get('content-type')).toContain('application/json');
    const data = (
      (await again.json()) as { data: { turn: { status: string }; conversation_revision: number } }
    ).data;
    expect(data.turn.status).toBe('completed');
    expect(data.conversation_revision).toBe(2);
    expect(completionCalls).toHaveLength(1);
    expect(await scalar("SELECT SUM(attempts) FROM usage_buckets WHERE kind='day'")).toBe(1);
  });

  it('rejects a reused request_id with a different body (409) before any provider call', async () => {
    const body = turnBody();
    await sendTurn(body);
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, { ...body, text: 'অন্য' });
    expect(res.status).toBe(409);
    expect(completionCalls).toHaveLength(1);
  });

  it.each([
    ['a paid model', { model_id: 'vendor/paid' }],
    ['a non-allowlisted free model', { model_id: 'vendor/other:free' }],
    ['a disabled provider', { provider_id: 'groq' }],
  ])('rejects %s with 503 MODEL_UNAVAILABLE and no turn or quota', async (_n, over) => {
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody(over));
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('MODEL_UNAVAILABLE');
    expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
    expect(await scalar('SELECT COUNT(*) FROM usage_buckets')).toBe(0);
    expect(completionCalls).toHaveLength(0);
  });

  it('fails closed when the registry is unreachable', async () => {
    sharedDeps = { ...deps(), registry: new ModelRegistry(async () => Promise.reject(new Error('down'))) };
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody());
    expect(res.status).toBe(503);
    expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
  });

  it('returns HTTP 409 BUSY (no stream) while another generation holds the lease', async () => {
    await env.DB.prepare('UPDATE owners SET lease_request_id = ?1, lease_expires_at = ?2')
      .bind(crypto.randomUUID(), Date.now() + 60_000)
      .run();
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody());
    expect(res.status).toBe(409);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('BUSY');
    expect(completionCalls).toHaveLength(0);
  });

  it.each([
    [
      'provider 429',
      () => new Response('{"error":{"code":429}}', { status: 429 }),
      'failed',
      'PROVIDER_RATE_LIMIT',
      '',
    ],
    [
      'provider 402',
      () => new Response('{"error":{"code":402}}', { status: 402 }),
      'failed',
      'UPSTREAM_ACCOUNT_REQUIRED',
      '',
    ],
    [
      'mid-stream error',
      () => sse([delta('আংশিক'), ev({ error: { code: 'server_error', message: 'x' } })]),
      'failed',
      'PROVIDER_ERROR',
      'আংশিক',
    ],
    ['empty output', () => sse(['data: [DONE]\n\n']), 'failed', 'PROVIDER_EMPTY', ''],
    [
      'context rejection',
      () =>
        new Response('{"error":{"code":400,"message":"maximum context length exceeded"}}', { status: 400 }),
      'failed',
      'CONTEXT_LIMIT',
      '',
    ],
  ])(
    'persists %s as a terminal turn and emits an error event, consuming one attempt',
    async (_n, upstream, status, code, output) => {
      nextUpstream = upstream;
      const { events } = await sendTurn(turnBody());
      expect(events.map((e) => e.event).filter((e) => e !== 'delta')).toEqual(['accepted', 'error']);
      const errorEvent = events.at(-1)?.data;
      expect(errorEvent).toMatchObject({ code, turn_id: events[0]?.data.turn_id });
      expect(typeof errorEvent?.message).toBe('string');
      expect(typeof errorEvent?.request_id).toBe('string');
      expect(await dbTurn(events[0]?.data.turn_id as string)).toMatchObject({
        status,
        error_code: code,
        output_text: output,
      });
      expect(await scalar("SELECT SUM(attempts) FROM usage_buckets WHERE kind='day'")).toBe(1);
      expect(await scalar('SELECT lease_request_id FROM owners')).toBeNull();
      expect(completionCalls).toHaveLength(1);
    },
  );

  it('marks an over-long answer interrupted with OUTPUT_LIMIT', async () => {
    nextUpstream = () => sse([delta('অ'.repeat(32_001)), 'data: [DONE]\n\n']);
    const { events } = await sendTurn(turnBody());
    const turn = await dbTurn(events[0]?.data.turn_id as string);
    expect(turn).toMatchObject({ status: 'interrupted', error_code: 'OUTPUT_LIMIT' });
    expect(Array.from(String(turn?.output_text)).length).toBe(32_000);
  });

  it('never emits completed when the terminal DB commit fails, and never replays', async () => {
    const realDb = env.DB;
    let batches = 0;
    testEnv = {
      ...testEnv,
      DB: new Proxy(realDb, {
        get(target, prop, receiver) {
          if (prop === 'batch') {
            return async (stmts: D1PreparedStatement[]) => {
              batches += 1;
              const isFinalize = stmts.length === 3 && batches > 2;
              if (isFinalize) throw new Error('simulated D1 outage');
              return target.batch(stmts);
            };
          }
          const value = Reflect.get(target, prop, receiver) as unknown;
          return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
        },
      }),
    };
    const { events } = await sendTurn(turnBody());
    const names = events.map((e) => e.event);
    expect(names).not.toContain('completed');
    expect(names.at(-1)).toBe('error');
    expect(events.at(-1)?.data.code).toBe('STORAGE_UNAVAILABLE');
    const turnId = events[0]?.data.turn_id as string;
    expect(await dbTurn(turnId)).toMatchObject({ status: 'dispatching' });

    // After the lease expires, a status read reconciles it to interrupted; no second provider call.
    testEnv = { ...env, OPENROUTER_API_KEY: 'mock-key-not-real' };
    await env.DB.prepare('UPDATE owners SET lease_expires_at = 1').run();
    const status = await call('GET', `/api/v1/turns/${turnId}`);
    const data = ((await status.json()) as { data: { turn: Record<string, unknown> } }).data;
    expect(data.turn).toMatchObject({ status: 'interrupted', error_code: 'LEASE_EXPIRED' });
    expect(completionCalls).toHaveLength(1);
  });

  it('lets cancel win the race: the late stream cannot overwrite the cancelled state', async () => {
    let release: () => void = () => undefined;
    nextUpstream = () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(enc.encode(delta('শুরু')));
            release = () => {
              c.enqueue(enc.encode(delta(' শেষ') + 'data: [DONE]\n\n'));
              c.close();
            };
          },
        }),
      );
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody());
    const body = res.body;
    if (!body) throw new Error('expected a stream');
    const reader = body.getReader();
    let buffered = '';
    while (!buffered.includes('event: delta')) {
      const { value } = await reader.read();
      buffered += new TextDecoder().decode(value);
    }
    const turnId = parseSse(buffered)[0]?.data.turn_id as string;

    const cancel = await call('POST', `/api/v1/turns/${turnId}/cancel`, {});
    expect(cancel.status).toBe(200);
    const cancelled = (
      (await cancel.json()) as { data: { turn: Record<string, unknown>; conversation_revision: number } }
    ).data;
    expect(cancelled.turn).toMatchObject({ status: 'interrupted', error_code: 'CANCELLED' });
    expect(cancelled.conversation_revision).toBe(2);

    release();
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffered += new TextDecoder().decode(value);
    }
    await Promise.all(pending);
    const events = parseSse(buffered);
    expect(events.map((e) => e.event)).not.toContain('completed');
    expect(events.at(-1)).toMatchObject({ event: 'error', data: { code: 'CANCELLED' } });
    expect(await dbTurn(turnId)).toMatchObject({ status: 'interrupted', error_code: 'CANCELLED' });
    expect(await scalar('SELECT revision FROM conversations WHERE id = ?1', CONV)).toBe(2);
    expect(await scalar('SELECT lease_request_id FROM owners')).toBeNull();

    // Cancel is idempotent for terminal turns.
    const again = await call('POST', `/api/v1/turns/${turnId}/cancel`, {});
    expect(((await again.json()) as { data: { turn: { error_code: string } } }).data.turn.error_code).toBe(
      'CANCELLED',
    );
  });

  it('cancel on a completed turn returns it unchanged', async () => {
    const { events } = await sendTurn(turnBody());
    const turnId = events[0]?.data.turn_id as string;
    const res = await call('POST', `/api/v1/turns/${turnId}/cancel`, {});
    const data = ((await res.json()) as { data: { turn: { status: string }; conversation_revision: number } })
      .data;
    expect(data.turn.status).toBe('completed');
    expect(data.conversation_revision).toBe(2);
  });

  it('records a client disconnect as interrupted (CLIENT_DISCONNECTED) and releases the lease', async () => {
    nextUpstream = () =>
      new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(enc.encode(delta('অর্ধেক')));
          },
        }),
      );
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody());
    const body = res.body;
    if (!body) throw new Error('expected a stream');
    const reader = body.getReader();
    let buffered = '';
    while (!buffered.includes('event: delta')) {
      const { value } = await reader.read();
      buffered += new TextDecoder().decode(value);
    }
    await reader.cancel();
    await Promise.all(pending);
    const turnId = parseSse(buffered)[0]?.data.turn_id as string;
    expect(await dbTurn(turnId)).toMatchObject({
      status: 'interrupted',
      error_code: 'CLIENT_DISCONNECTED',
      output_text: 'অর্ধেক',
    });
    expect(await scalar('SELECT lease_request_id FROM owners')).toBeNull();
  });

  it('GET /turns/:id returns the turn with the conversation revision; unknown -> 404', async () => {
    const { events } = await sendTurn(turnBody());
    const turnId = events[0]?.data.turn_id as string;
    const res = await call('GET', `/api/v1/turns/${turnId}`);
    const data = (
      (await res.json()) as { data: { turn: { id: string; status: string }; conversation_revision: number } }
    ).data;
    expect(data).toMatchObject({ turn: { id: turnId, status: 'completed' }, conversation_revision: 2 });
    expect((await call('GET', `/api/v1/turns/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await call('GET', '/api/v1/turns/bad')).status).toBe(404);
  });

  it('protects turn and cancel routes with Origin, JSON and size checks', async () => {
    const turnId = crypto.randomUUID();
    expect(
      (await call('POST', `/api/v1/turns/${turnId}/cancel`, {}, { origin: 'https://evil.example' })).status,
    ).toBe(403);
    expect((await call('POST', `/api/v1/turns/${turnId}/cancel`, { force: true })).status).toBe(400);
    expect(
      (
        await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody(), {
          'sec-fetch-site': 'cross-site',
        })
      ).status,
    ).toBe(403);
    const huge = JSON.stringify(turnBody({ text: 'x', pad: 'y'.repeat(2_700_000) }));
    expect((await call('POST', `/api/v1/conversations/${CONV}/turns`, huge)).status).toBe(413);
    expect(completionCalls).toHaveLength(0);
  });
});
