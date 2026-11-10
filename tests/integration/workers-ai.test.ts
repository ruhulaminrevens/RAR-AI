import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'cfcfcfcf-cfcf-4fcf-8fcf-cfcfcfcfcfcf';
const CONV = '00000000-0000-4000-8000-0000000000cf';
const ACCOUNT = '0123456789abcdef0123456789abcdef';
const MODEL = '@cf/openai/gpt-oss-20b';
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
    model_id: MODEL,
    provider_id: 'cloudflare',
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

const cdelta = (content: string, finish?: string) =>
  ev({ model: MODEL, choices: [{ delta: { content }, ...(finish ? { finish_reason: finish } : {}) }] });

describe('Cloudflare Workers AI free provider for Chat (T96b)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    completionCalls = [];
    nextUpstream = () => sse([cdelta('আয় '), cdelta('বেড়েছে', 'stop'), 'data: [DONE]\n\n']);
    testEnv = {
      ...env,
      OPENROUTER_API_KEY: 'mock-key-not-real',
      WORKERS_AI_API_TOKEN: 'mock-cf-token-not-real',
      WORKERS_AI_ACCOUNT_ID: ACCOUNT,
      WORKERS_AI_FREE_MODELS: `${MODEL}, @cf/unknown/model`,
      WORKERS_AI_DAILY_LIMIT: '2',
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

  it('lists only the verified Workers AI model, and none without token or a valid account', async () => {
    const list = async () =>
      (
        (await (await call('GET', '/api/v1/models')).json()) as {
          data: { models: { id: string; provider_id: string }[] };
        }
      ).data.models.map((m) => [m.provider_id, m.id]);
    expect(await list()).toEqual([
      ['openrouter', 'openrouter/free'],
      ['cloudflare', MODEL],
    ]);
    testEnv = { ...testEnv, WORKERS_AI_ACCOUNT_ID: 'x' };
    expect(await list()).toEqual([['openrouter', 'openrouter/free']]);
  });

  it('streams through the fixed Cloudflare endpoint with the account in the path and the bounded body', async () => {
    const { res, events } = await sendTurn(turnBody());
    expect(res.status).toBe(200);
    expect(events.map((e) => e.event)).toEqual(['accepted', 'delta', 'delta', 'completed']);
    const req = completionCalls[0] as Request;
    expect(req.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions`);
    expect(req.headers.get('authorization')).toBe('Bearer mock-cf-token-not-real');
    const sent = (await req.json()) as Record<string, unknown>;
    expect(Object.keys(sent).sort()).toEqual(['max_tokens', 'messages', 'model', 'stream']);
    expect(sent.model).toBe(MODEL);
    expect(await scalar('SELECT provider_id FROM turns')).toBe('cloudflare');
    expect(
      await scalar(
        "SELECT attempts FROM account_usage_buckets WHERE provider_id = 'cloudflare' AND kind = 'day'",
      ),
    ).toBe(1);
  });

  it('refuses an unlisted model, a missing token and any attachment before a call', async () => {
    const refused = async (body: Record<string, unknown>) => {
      const r = await call('POST', `/api/v1/conversations/${CONV}/turns`, body);
      return [r.status, ((await r.json()) as { error: { code: string } }).error.code];
    };
    expect(await refused(turnBody({ model_id: '@cf/unknown/model' }))).toEqual([503, 'MODEL_UNAVAILABLE']);
    expect(
      await refused(
        turnBody({
          attachments: [
            {
              id: crypto.randomUUID(),
              kind: 'text',
              name: 'a.txt',
              mime: 'text/plain',
              bytes: 5,
              sha256: 'a'.repeat(64),
              chars: 5,
              text: 'hello',
            },
          ],
        }),
      ),
    ).toEqual([503, 'MODEL_UNAVAILABLE']);
    const withoutToken: Partial<typeof testEnv> = { ...testEnv };
    delete withoutToken.WORKERS_AI_API_TOKEN;
    testEnv = withoutToken as typeof testEnv;
    expect(await refused(turnBody())).toEqual([503, 'MODEL_UNAVAILABLE']);
    expect(completionCalls).toHaveLength(0);
    expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
  });

  it('stops at the account-wide daily cap with no call', async () => {
    for (let i = 0; i < 2; i += 1) {
      const { res } = await sendTurn(turnBody({ expected_revision: i * 2 }));
      expect(res.status).toBe(200);
    }
    const r = await call('POST', `/api/v1/conversations/${CONV}/turns`, turnBody({ expected_revision: 4 }));
    expect(r.status).toBe(429);
    expect(completionCalls).toHaveLength(2);
  });

  it('a non-streamed JSON completion is shown once; an upstream 429 is the busy/limit error, no retry', async () => {
    nextUpstream = () =>
      new Response(JSON.stringify({ model: MODEL, choices: [{ message: { content: 'পুরো উত্তর' } }] }), {
        headers: { 'content-type': 'application/json' },
      });
    const ok = await sendTurn(turnBody());
    expect(ok.events.map((e) => e.event)).toEqual(['accepted', 'delta', 'completed']);
    nextUpstream = () => new Response(JSON.stringify({ errors: [{ message: 'limit' }] }), { status: 429 });
    const limited = await sendTurn(turnBody({ expected_revision: 2 }));
    expect(limited.events.at(-1)?.data.code).toBe('PROVIDER_RATE_LIMIT');
    expect(completionCalls).toHaveLength(2);
  });
});
