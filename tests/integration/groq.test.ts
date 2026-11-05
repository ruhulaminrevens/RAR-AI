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
    model_id: 'openai/gpt-oss-120b',
    provider_id: 'groq',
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

const scalar = async (sql: string, ...b: unknown[]) =>
  Object.values(
    (await env.DB.prepare(sql)
      .bind(...b)
      .first<Record<string, unknown>>()) ?? { v: null },
  )[0];

const gdelta = (content: string, finish?: string) =>
  ev({
    model: 'openai/gpt-oss-120b',
    choices: [{ delta: { content }, ...(finish ? { finish_reason: finish } : {}) }],
  });

describe('Groq free-plan adapter for Chat (T96)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    completionCalls = [];
    nextUpstream = () => sse([gdelta('আয় '), gdelta('বেড়েছে', 'stop'), 'data: [DONE]\n\n']);
    testEnv = {
      ...env,
      OPENROUTER_API_KEY: 'mock-key-not-real',
      GROQ_API_KEY: 'mock-groq-key-not-real',
      GROQ_FREE_MODELS: 'openai/gpt-oss-120b, ../bad',
      GROQ_DAILY_LIMIT: '1',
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

  it('lists allowlisted Groq models after OpenRouter', async () => {
    const body = (await (await call('GET', '/api/v1/models')).json()) as {
      data: { models: { id: string; provider_id: string }[] };
    };
    expect(body.data.models.map((m) => [m.provider_id, m.id])).toEqual([
      ['openrouter', 'openrouter/free'],
      ['groq', 'openai/gpt-oss-120b'],
    ]);
  });

  it('streams through the fixed Groq endpoint with a bearer key and the bounded body', async () => {
    const { res, events } = await sendTurn(turnBody());
    expect(res.status).toBe(200);
    expect(events.map((e) => e.event)).toEqual(['accepted', 'delta', 'delta', 'completed']);
    expect(events[3]?.data.actual_model).toBe('openai/gpt-oss-120b');
    const req = completionCalls[0] as Request;
    expect(req.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(req.headers.get('authorization')).toBe('Bearer mock-groq-key-not-real');
    const sent = (await req.json()) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['max_completion_tokens', 'messages', 'model', 'stream']);
    expect(sent.model).toBe('openai/gpt-oss-120b');
    expect(await scalar('SELECT provider_id FROM turns')).toBe('groq');
  });

  it('rejects unlisted Groq models and a missing secret before any call', async () => {
    const res = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ model_id: 'openai/gpt-oss-20b' }),
    );
    expect(res.status).toBe(503);
    const withoutKey: Partial<typeof env> = { ...testEnv };
    delete withoutKey.GROQ_API_KEY;
    testEnv = withoutKey as typeof env;
    expect((await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody())).status).toBe(503);
    expect(completionCalls).toHaveLength(0);
  });

  it('applies the Groq daily cap on its own', async () => {
    const first = await sendTurn(turnBody());
    const revision = first.events.at(-1)?.data.conversation_revision as number;
    const second = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ expected_revision: revision }),
    );
    expect(second.status).toBe(429);
    const usage = (await (await call('GET', '/api/v1/usage')).json()) as {
      data: { providers: { provider_id: string; attempts: number; local_limit: number }[] };
    };
    expect(usage.data.providers).toEqual([
      { provider_id: 'openrouter', attempts: 0, local_limit: 45 },
      { provider_id: 'groq', attempts: 1, local_limit: 1 },
    ]);
  });
});
