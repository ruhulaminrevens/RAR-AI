/**
 * T153 — Auto skips a free provider that answered 429 a moment ago (docs/04_TRD.md, FREE_COOLING_MS).
 * Every provider call is mocked; no real key and no real model call.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'cccccccc-cccc-4ccc-8ccc-ccccccccc153';
const CONV = '00000000-0000-4000-8000-000000000153';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const enc = new TextEncoder();

const REGISTRY = {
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
let calls: Record<string, unknown>[];
let respond: () => Response;
let pending: Promise<unknown>[];
let deps: HandlerDeps;

const answer = () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(
          enc.encode(
            `data: ${JSON.stringify({ model: 'vendor/routed:free', choices: [{ delta: { content: 'উত্তর' }, finish_reason: 'stop' }] })}\n\n`,
          ),
        );
        c.enqueue(enc.encode('data: [DONE]\n\n'));
        c.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );
const limited = () => new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 });

const testEnv = () =>
  ({
    ...env,
    OPENROUTER_API_KEY: 'mock-free-key',
    GEMINI_API_KEY: undefined,
    GROQ_API_KEY: undefined,
  }) as unknown as typeof env;

async function send(over: Record<string, unknown> = {}) {
  const rev = await env.DB.prepare('SELECT revision FROM conversations WHERE id = ?1')
    .bind(CONV)
    .first<{ revision: number }>();
  const h = new Headers({
    'cf-access-jwt-assertion': await signer.sign({}),
    origin: APP_ORIGIN,
    'content-type': 'application/json',
  });
  const body = {
    request_id: crypto.randomUUID(),
    text: 'কেমন আছেন',
    model_id: 'openrouter/free',
    expected_revision: rev?.revision ?? 0,
    ...over,
  };
  const res = await handleRequest(
    new Request(`${HOST}/api/v1/conversations/${CONV}/turns`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify(body),
    }),
    testEnv(),
    deps,
  );
  const text = await res.text();
  await Promise.all(pending);
  return { res, text };
}

const turnCount = async () =>
  (
    await env.DB.prepare('SELECT COUNT(*) AS n FROM turns WHERE owner_id = ?1')
      .bind(OWNER)
      .first<{ n: number }>()
  )?.n ?? 0;

describe('Auto skips a cooling free provider (T153)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    calls = [];
    pending = [];
    respond = answer;
    deps = {
      getKey: signer.getKey,
      registry: new ModelRegistry(async () => new Response(JSON.stringify(REGISTRY))),
      upstream: vi.fn(async (req: Request) => {
        calls.push(JSON.parse(await req.text()) as Record<string, unknown>);
        return respond();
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
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
      ).bind(CONV, OWNER),
    ]);
  });

  it('refuses an Auto turn to a provider that just answered 429, before anything is stored or sent', async () => {
    respond = limited;
    await send({ auto: true }); // the first 429 still reaches the provider and ends that turn
    expect(calls).toHaveLength(1);
    const before = await turnCount();
    calls = [];
    respond = answer;
    const r = await send({ auto: true });
    expect(r.res.status).toBe(429);
    expect(JSON.parse(r.text)).toMatchObject({ error: { code: 'PROVIDER_RATE_LIMIT', retryable: true } });
    expect(calls).toHaveLength(0);
    expect(await turnCount()).toBe(before);
  });

  it('leaves a model the person picked by hand unchanged', async () => {
    respond = limited;
    await send();
    calls = [];
    respond = answer;
    const r = await send();
    expect(r.res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(calls).toHaveLength(1);
  });

  it('sends an Auto turn when the provider is not cooling', async () => {
    const r = await send({ auto: true });
    expect(r.res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(r.text).toContain('উত্তর');
    expect(calls).toHaveLength(1);
  });

  it('stops counting a provider as cooling once the window has passed', async () => {
    respond = limited;
    await send({ auto: true });
    await env.DB.prepare(
      'UPDATE turns SET created_at = created_at - 61000, finished_at = finished_at - 61000 WHERE owner_id = ?1',
    )
      .bind(OWNER)
      .run();
    calls = [];
    respond = answer;
    const r = await send({ auto: true });
    expect(r.res.headers.get('content-type')).toMatch(/^text\/event-stream/);
    expect(calls).toHaveLength(1);
  });
});
