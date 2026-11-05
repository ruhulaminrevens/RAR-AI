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
    model_id: 'gemini-3.8-flash',
    provider_id: 'gemini',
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

const gchunk = (text: string, finishReason?: string) =>
  ev({
    candidates: [
      { content: { role: 'model', parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) },
    ],
    modelVersion: 'gemini-3.8-flash',
  });

describe('Gemini free-tier adapter for Chat (T95)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    completionCalls = [];
    nextUpstream = () => sse([gchunk('আয় '), gchunk('বেড়েছে', 'STOP')]);
    testEnv = {
      ...env,
      OPENROUTER_API_KEY: 'mock-key-not-real',
      GEMINI_API_KEY: 'mock-gemini-key-not-real',
      GEMINI_FREE_MODELS: 'gemini-3.8-flash, not a model, https://evil.example/x',
      GEMINI_DAILY_LIMIT: '2',
    };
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

  it('lists allowlisted Gemini models after the OpenRouter registry and drops malformed entries', async () => {
    const res = await call('GET', '/api/v1/models');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      data: { models: { id: string; provider_id: string; label: string }[] };
    };
    expect(body.data.models.map((m) => [m.provider_id, m.id])).toEqual([
      ['openrouter', 'openrouter/free'],
      ['gemini', 'gemini-3.8-flash'],
    ]);
    expect(body.data.models[1]?.label).toBe('Gemini 3.8 Flash');
  });

  it('hides Gemini when the secret is missing, and rejects Gemini turns before any call', async () => {
    const withoutKey: Partial<typeof env> = { ...testEnv };
    delete withoutKey.GEMINI_API_KEY;
    testEnv = withoutKey as typeof env;
    const list = (await (await call('GET', '/api/v1/models')).json()) as { data: { models: unknown[] } };
    expect(list.data.models).toHaveLength(1);
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody());
    expect(res.status).toBe(503);
    expect(completionCalls).toHaveLength(0);
  });

  it('rejects a Gemini model that is not on the operator allowlist (no call, no reservation)', async () => {
    const res = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ model_id: 'gemini-3.8-pro' }),
    );
    expect(res.status).toBe(503);
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('MODEL_UNAVAILABLE');
    expect(completionCalls).toHaveLength(0);
    expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
  });

  it('streams through the fixed Gemini endpoint with the key in a header, never in the URL', async () => {
    const { res, events } = await sendTurn(turnBody());
    expect(res.status).toBe(200);
    expect(events.map((e) => e.event)).toEqual(['accepted', 'delta', 'delta', 'completed']);
    expect(events[3]?.data.actual_model).toBe('gemini-3.8-flash');
    const turnId = events[0]?.data.turn_id as string;
    expect(await dbTurn(turnId)).toMatchObject({ status: 'completed', output_text: 'আয় বেড়েছে' });
    expect(await scalar('SELECT provider_id FROM turns WHERE id = ?1', turnId)).toBe('gemini');

    expect(completionCalls).toHaveLength(1);
    const req = completionCalls[0] as Request;
    expect(req.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
    );
    expect(req.url).not.toContain('key=');
    expect(req.headers.get('x-goog-api-key')).toBe('mock-gemini-key-not-real');
    expect(req.headers.get('authorization')).toBeNull();
    const sent = (await req.json()) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['contents', 'generationConfig', 'systemInstruction']);
    // Gemini 3+: lowest documented thinking level, so answers start sooner and keep the token budget.
    expect(sent.generationConfig).toEqual({
      maxOutputTokens: 2048,
      thinkingConfig: { thinkingLevel: 'low' },
    });
    const contents = sent.contents as { role: string; parts: { text: string }[] }[];
    expect(contents.at(-1)).toEqual({ role: 'user', parts: [{ text: 'বাজেট সারাংশ দিন' }] });
    const system = sent.systemInstruction as { parts: { text: string }[] };
    expect(system.parts[0]?.text).toContain("Today's date is");
  });

  it('maps a Gemini safety stop to a failed turn and never retries', async () => {
    nextUpstream = () => sse([gchunk('আংশিক'), gchunk('', 'SAFETY')]);
    const { events } = await sendTurn(turnBody());
    expect(events.at(-1)?.event).toBe('error');
    expect(events.at(-1)?.data.code).toBe('PROVIDER_ERROR');
    expect(completionCalls).toHaveLength(1);
  });

  it('maps HTTP 429 RESOURCE_EXHAUSTED to PROVIDER_RATE_LIMIT', async () => {
    nextUpstream = () =>
      new Response(JSON.stringify({ error: { code: 429, message: 'quota', status: 'RESOURCE_EXHAUSTED' } }), {
        status: 429,
      });
    const { events } = await sendTurn(turnBody());
    expect(events.at(-1)?.data.code).toBe('PROVIDER_RATE_LIMIT');
    expect(completionCalls).toHaveLength(1);
  });

  it('counts Gemini against its own daily cap, separate from OpenRouter', async () => {
    let revision = 0;
    for (let i = 0; i < 2; i += 1) {
      const { events } = await sendTurn(turnBody({ expected_revision: revision }));
      revision = events.at(-1)?.data.conversation_revision as number;
      expect(events.at(-1)?.event).toBe('completed');
    }
    const third = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ expected_revision: revision }),
    );
    expect(third.status).toBe(429);
    expect(((await third.json()) as { error: { code: string } }).error.code).toBe('LOCAL_QUOTA');

    nextUpstream = () => sse([delta('ঠিক আছে'), 'data: [DONE]\n\n']);
    const openrouter = await sendTurn(
      turnBody({ model_id: 'openrouter/free', provider_id: 'openrouter', expected_revision: revision }),
    );
    expect(openrouter.events.at(-1)?.event).toBe('completed');

    const usage = (await (await call('GET', '/api/v1/usage')).json()) as {
      data: { attempts: number; providers: { provider_id: string; attempts: number; local_limit: number }[] };
    };
    expect(usage.data.attempts).toBe(1);
    expect(usage.data.providers).toEqual([
      { provider_id: 'openrouter', attempts: 1, local_limit: 45 },
      { provider_id: 'gemini', attempts: 2, local_limit: 2 },
    ]);
  });
});
