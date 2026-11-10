/**
 * T87 — paid-fallback security and cost regression (docs/04_TRD.md ADR10, R32).
 * All provider calls are mocked; the owner's "paid key" is a synthetic string.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { additionalData, encryptSecret, importKek } from '../../worker/src/services/keyVault';
import { paidPeriods, worstCaseEstimate } from '../../worker/src/services/paid/pricing';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { utcDayStart } from '../../worker/src/services/quota';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CONV = '00000000-0000-4000-8000-0000000000e7';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const KEK = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 13 + 7) % 256)));
const OWNER_PAID_KEY = 'owner-paid-fixture-not-a-real-key-0087';
/** Synthetic, assembled at runtime so it is never key-shaped in the source (secret scan). */
const FORGED_KEY = `sk-or-test-${'f'.repeat(30)}`;
const REJECTED_KEY = `sk-or-test-${'z'.repeat(40)}`;
const PAID = 'vendor/paid-model';
const PRICE = { prompt: 3_000_000, completion: 15_000_000 };
const ESTIMATE = worstCaseEstimate(PRICE);
const enc = new TextEncoder();

const REGISTRY = {
  data: [
    {
      id: 'openrouter/free',
      name: 'Free Models Router',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0', completion: '0' },
    },
    {
      id: PAID,
      name: 'Paid Model',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0.000003', completion: '0.000015' },
    },
    // Variants are never approvable: :online adds web-search pricing, :batch is not for chat.
    {
      id: `${PAID}:online`,
      name: 'Paid Model (online)',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0.000003', completion: '0.000015' },
    },
    {
      id: 'vendor/cheap:batch',
      name: 'Cheap (batch)',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0.000001', completion: '0.000001' },
    },
  ],
};

let signer: TestSigner;
let testEnv: typeof env;
let pending: Promise<unknown>[];
let calls: { url: string; auth: string | null; body: Record<string, unknown> | null }[];
let respond: (req: { url: string; body: Record<string, unknown> | null }) => Response | Promise<Response>;
let sharedDeps: HandlerDeps;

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
const answer = (model: string) =>
  sse([
    ev({ model, choices: [{ delta: { content: 'উত্তর' }, finish_reason: 'stop' }] }),
    ev({ choices: [], usage: { cost: 0.0001 } }),
    'data: [DONE]\n\n',
  ]);
const keyInfo = (limit: number | null, remaining: number | null, reset: string | null) =>
  new Response(JSON.stringify({ data: { limit, limit_remaining: remaining, limit_reset: reset } }), {
    headers: { 'content-type': 'application/json' },
  });

function deps(): HandlerDeps {
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(async () => new Response(JSON.stringify(REGISTRY))),
    upstream: vi.fn(async (req: Request) => {
      const text = req.method === 'GET' ? '' : await req.text();
      const body = text ? (JSON.parse(text) as Record<string, unknown>) : null;
      calls.push({ url: req.url, auth: req.headers.get('authorization'), body });
      return respond({ url: req.url, body });
    }),
    waitUntil: (p) => {
      pending.push(p);
    },
  };
}

async function call(
  method: string,
  path: string,
  body?: unknown,
  opts: { token?: string | null; origin?: string } = {},
) {
  const h = new Headers();
  const token = opts.token === undefined ? await signer.sign({}) : opts.token;
  if (token !== null) h.set('cf-access-jwt-assertion', token);
  if (method !== 'GET') {
    h.set('origin', opts.origin ?? APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleRequest(new Request(`${HOST}${path}`, init), testEnv, sharedDeps);
  return { status: res.status, text: await res.text(), type: res.headers.get('content-type') ?? '' };
}

async function revision(conv = CONV): Promise<number> {
  return (
    (
      await env.DB.prepare('SELECT revision FROM conversations WHERE id = ?1')
        .bind(conv)
        .first<{ revision: number }>()
    )?.revision ?? 0
  );
}

async function send(over: Record<string, unknown> = {}, conv = CONV) {
  const body = {
    request_id: crypto.randomUUID(),
    text: 'হিসাবের সারাংশ',
    model_id: 'openrouter/free',
    expected_revision: await revision(conv),
    ...over,
  };
  const res = await call('POST', `/api/v1/conversations/${conv}/turns`, body);
  await Promise.all(pending);
  return { ...res, body };
}

const errorCode = (text: string) => (JSON.parse(text) as { error?: { code?: string } }).error?.code;
const sseCodes = (text: string) =>
  [...text.matchAll(/^data: (.+)$/gm)]
    .map((m) => (JSON.parse(m[1] ?? 'null') as { code?: string }).code)
    .filter(Boolean);

async function seedKey(reset: string | null = null): Promise<string> {
  const kek = await importKek(KEK);
  const id = crypto.randomUUID();
  const sealed = await encryptSecret(kek, OWNER_PAID_KEY, additionalData(OWNER, 'openrouter', id));
  await env.DB.prepare(
    `INSERT INTO provider_keys (id, owner_id, provider_id, ciphertext, iv, last4, provider_limit_micro_usd,
                                provider_limit_remaining_micro_usd, provider_limit_reset,
                                provider_limit_checked_at, created_at, updated_at, revision)
     VALUES (?1, ?2, 'openrouter', ?3, ?4, '0087', 1000000, 1000000, ?5, 1, 1, 1, 3)`,
  )
    .bind(id, OWNER, sealed.ciphertext, sealed.iv, reset)
    .run();
  return id;
}

async function seedPolicy(over: { mode?: string; budget?: number; cap?: number } = {}) {
  await env.DB.prepare(
    `INSERT INTO paid_policy (owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap, approved_models_json,
                              updated_at, revision, provider_caps_json)
     VALUES (?1, ?2, ?3, ?4, ?5, 1, 1, '{"vendor":10000000000}')`,
  )
    .bind(
      OWNER,
      over.mode ?? 'auto',
      over.budget ?? 5_000_000,
      over.cap ?? 20,
      JSON.stringify([
        {
          provider_id: 'openrouter',
          model_id: PAID,
          prompt_price: PRICE.prompt,
          completion_price: PRICE.completion,
          approved_at: 1,
        },
      ]),
    )
    .run();
}

async function exhaustFree() {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
     VALUES (?1, 'openrouter', 'day', ?2, 45, ?3)`,
  )
    .bind(OWNER, utcDayStart(now), now)
    .run();
}

async function addConversations(n: number): Promise<string[]> {
  const ids = [CONV];
  for (let i = 0; i < n; i += 1) {
    const id = crypto.randomUUID();
    ids.push(id);
    await env.DB.prepare(
      "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
    )
      .bind(id, OWNER)
      .run();
  }
  return ids;
}

const scalar = async (sql: string, ...b: unknown[]) =>
  Object.values(
    (await env.DB.prepare(sql)
      .bind(...b)
      .first<Record<string, unknown>>()) ?? { v: null },
  )[0];
const paidCalls = () =>
  calls.filter((c) => c.auth === `Bearer ${OWNER_PAID_KEY}` && c.url.endsWith('/chat/completions'));

describe('paid-fallback security and cost regression (T87)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    calls = [];
    respond = ({ url, body }) =>
      url.endsWith('/key') ? keyInfo(5, 4.25, 'monthly') : answer(String(body?.model ?? ''));
    testEnv = {
      ...env,
      OPENROUTER_API_KEY: 'mock-free-key',
      KEY_ENCRYPTION_KEY: KEK,
      GEMINI_API_KEY: undefined,
      GROQ_API_KEY: undefined,
    } as unknown as typeof env;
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

  describe('admin routes refuse forged identity and cross-origin writes', () => {
    const ROUTES: [string, string, unknown?][] = [
      ['GET', '/api/v1/admin/paid-policy'],
      ['PATCH', '/api/v1/admin/paid-policy', { mode: 'auto', expected_revision: 0 }],
      ['GET', '/api/v1/admin/paid-models'],
      ['GET', '/api/v1/admin/provider-keys'],
      ['PUT', '/api/v1/admin/provider-keys/openrouter', { key: FORGED_KEY, expected_revision: 0 }],
      ['DELETE', '/api/v1/admin/provider-keys/openrouter', { expected_revision: 3 }],
      ['POST', '/api/v1/admin/provider-keys/openrouter/refresh', {}],
    ];

    it('no token, a token from another signer, or another subject never reaches the handlers', async () => {
      await seedKey();
      const stranger = await makeSigner('stranger-key');
      const forged = await stranger.sign({});
      const otherSub = await signer.sign({}, { subject: 'someone-else' });
      for (const [method, path, body] of ROUTES) {
        expect((await call(method, path, body, { token: null })).status).toBe(401);
        expect((await call(method, path, body, { token: forged })).status).toBe(401);
        expect((await call(method, path, body, { token: otherSub })).status).toBe(403);
      }
      for (const [method, path, body] of ROUTES.filter(([m]) => m !== 'GET')) {
        expect((await call(method, path, body, { origin: 'https://evil.example' })).status).toBe(403);
      }
      expect(calls).toHaveLength(0);
      expect(await scalar('SELECT COUNT(*) FROM paid_policy')).toBe(0);
      expect(await scalar('SELECT revision FROM provider_keys WHERE owner_id = ?1', OWNER)).toBe(3);
    });
  });

  describe('approvable models', () => {
    it('never lists or approves ":" variants such as :online or :batch', async () => {
      const list = await call('GET', '/api/v1/admin/paid-models');
      expect(
        (JSON.parse(list.text) as { data: { models: { model_id: string }[] } }).data.models.map(
          (m) => m.model_id,
        ),
      ).toEqual([PAID]);
      for (const id of [`${PAID}:online`, 'vendor/cheap:batch']) {
        const res = await call('PATCH', '/api/v1/admin/paid-policy', {
          approved_models: [id],
          expected_revision: 0,
        });
        expect(res.status).toBe(400);
      }
      expect(await scalar('SELECT COUNT(*) FROM paid_policy')).toBe(0);
    });

    it('an approved entry that is a variant (stored by an older version) is skipped at routing', async () => {
      await seedKey();
      await env.DB.prepare(
        `INSERT INTO paid_policy (owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap, approved_models_json,
                                  updated_at, revision, provider_caps_json)
         VALUES (?1, 'auto', 5000000, 20, ?2, 1, 1, '{"vendor":10000000000}')`,
      )
        .bind(
          OWNER,
          JSON.stringify([
            {
              provider_id: 'openrouter',
              model_id: `${PAID}:online`,
              prompt_price: 3000000,
              completion_price: 15000000,
              approved_at: 1,
            },
          ]),
        )
        .run();
      await exhaustFree();
      const r = await send();
      expect(errorCode(r.text)).toBe('PAID_UNAVAILABLE');
      expect(paidCalls()).toHaveLength(0);
    });
  });

  describe('provider limit refresh', () => {
    it('re-reads limit, remaining and reset with the saved key; revision and key unchanged', async () => {
      await seedKey('daily');
      const res = await call('POST', '/api/v1/admin/provider-keys/openrouter/refresh', {});
      expect(res.status).toBe(200);
      const dto = (JSON.parse(res.text) as { data: Record<string, unknown> }).data;
      expect(dto).toMatchObject({
        last4: '0087',
        limit_usd: 5,
        limit_remaining_usd: 4.25,
        limit_reset: 'monthly',
        revision: 3,
      });
      expect(Number(dto.checked_at)).toBeGreaterThan(1);
      expect(res.text).not.toContain(OWNER_PAID_KEY);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.url).toBe('https://openrouter.ai/api/v1/key');
      expect(calls[0]?.auth).toBe(`Bearer ${OWNER_PAID_KEY}`);
    });

    it('fails safely: revoked key, no key, no vault, bad body', async () => {
      await seedKey();
      respond = () => new Response('{}', { status: 401 });
      const revoked = await call('POST', '/api/v1/admin/provider-keys/openrouter/refresh', {});
      expect(revoked.status).toBe(400);
      expect(errorCode(revoked.text)).toBe('KEY_INVALID');
      expect(await scalar('SELECT provider_limit_micro_usd FROM provider_keys')).toBe(1000000);
      expect(
        (await call('POST', '/api/v1/admin/provider-keys/openrouter/refresh', { force: true })).status,
      ).toBe(400);
      testEnv = { ...testEnv, KEY_ENCRYPTION_KEY: undefined } as unknown as typeof env;
      expect((await call('POST', '/api/v1/admin/provider-keys/openrouter/refresh', {})).status).toBe(503);
      testEnv = { ...testEnv, KEY_ENCRYPTION_KEY: KEK } as unknown as typeof env;
      await env.DB.prepare('DELETE FROM provider_keys').run();
      expect((await call('POST', '/api/v1/admin/provider-keys/openrouter/refresh', {})).status).toBe(404);
      expect((await call('POST', '/api/v1/admin/provider-keys/groq/refresh', {})).status).toBe(404);
    });
  });

  describe('cost limits', () => {
    it('a 402 on the paid call is PAID_UNAVAILABLE, is not retried, and stays counted', async () => {
      await seedKey();
      await seedPolicy();
      await exhaustFree();
      respond = () =>
        new Response(
          JSON.stringify({
            error: {
              code: 402,
              message: 'Key limit exceeded',
              metadata: { limit_source: 'openrouter_key_limit' },
            },
          }),
          { status: 402 },
        );
      const r = await send();
      expect(sseCodes(r.text)).toEqual(['PAID_UNAVAILABLE']);
      expect(paidCalls()).toHaveLength(1);
      expect(await scalar("SELECT error_code FROM turns WHERE billing_mode = 'paid'")).toBe(
        'PAID_UNAVAILABLE',
      );
      const month = paidPeriods(Date.now()).month;
      expect(await scalar('SELECT calls FROM paid_usage_buckets WHERE period = ?1', month)).toBe(1);
      expect(await scalar('SELECT reserved_micro_usd FROM paid_usage_buckets WHERE period = ?1', month)).toBe(
        ESTIMATE,
      );
    });

    it('a free 402 (account balance) stays UPSTREAM_ACCOUNT_REQUIRED when paid is off', async () => {
      respond = () => new Response(JSON.stringify({ error: { code: 402, message: 'x' } }), { status: 402 });
      const r = await send();
      expect(sseCodes(r.text)).toEqual(['UPSTREAM_ACCOUNT_REQUIRED']);
      expect(paidCalls()).toHaveLength(0);
    });

    it('concurrent turns cannot exceed the daily paid-call cap', async () => {
      await seedKey();
      await seedPolicy({ cap: 1, budget: 50_000_000 });
      await exhaustFree();
      const ids = await addConversations(5);
      for (let wave = 0; wave < 3; wave += 1) {
        await Promise.all(
          ids.map((conv) =>
            call('POST', `/api/v1/conversations/${conv}/turns`, {
              request_id: crypto.randomUUID(),
              text: 'একসাথে',
              model_id: 'openrouter/free',
              expected_revision: 0,
            }),
          ),
        );
        await Promise.all(pending);
        // Fresh conversations keep expected_revision 0 valid for the next wave.
        await env.DB.prepare('UPDATE conversations SET revision = 0').run();
      }
      expect(paidCalls()).toHaveLength(1);
      expect(await scalar("SELECT COUNT(*) FROM turns WHERE billing_mode = 'paid'")).toBe(1);
      expect(
        await scalar('SELECT calls FROM paid_usage_buckets WHERE period = ?1', paidPeriods(Date.now()).day),
      ).toBe(1);
    });

    it('the same confirmed request sent twice at once makes one paid call', async () => {
      await seedKey();
      await seedPolicy({ mode: 'ask' });
      await exhaustFree();
      const first = await send();
      const token = (JSON.parse(first.text) as { error: { details: { confirmation_token: string } } }).error
        .details.confirmation_token;
      const body = { ...first.body, paid_confirmation: token };
      const results = await Promise.all([
        call('POST', `/api/v1/conversations/${CONV}/turns`, body),
        call('POST', `/api/v1/conversations/${CONV}/turns`, body),
      ]);
      await Promise.all(pending);
      expect(paidCalls()).toHaveLength(1);
      expect(results.filter((r) => r.type.startsWith('text/event-stream'))).toHaveLength(1);
      expect(await scalar("SELECT COUNT(*) FROM turns WHERE billing_mode = 'paid'")).toBe(1);
      expect(await scalar('SELECT COUNT(*) FROM paid_confirmations WHERE used_at IS NOT NULL')).toBe(1);
      // The used token on another conversation is refused.
      const [other] = (await addConversations(1)).slice(1);
      const reuse = await send({ paid_confirmation: token }, other);
      expect(errorCode(reuse.text)).toBe('PAID_CONFIRMATION_INVALID');
      expect(paidCalls()).toHaveLength(1);
    });
  });

  it('key, vault secret, ciphertext and confirmation tokens never appear in logs, exports or other responses', async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      const recordId = await seedKey();
      await seedPolicy({ mode: 'ask' });
      await exhaustFree();
      const texts: string[] = [];
      const ask = await send();
      const token = (JSON.parse(ask.text) as { error: { details: { confirmation_token: string } } }).error
        .details.confirmation_token;
      texts.push((await send({ ...ask.body, paid_confirmation: token })).text);
      texts.push((await send({ paid_confirmation: 'v1.forged.token' })).text);
      for (const path of [
        '/api/v1/admin/provider-keys',
        '/api/v1/admin/paid-policy',
        '/api/v1/admin/paid-models',
        '/api/v1/export',
        `/api/v1/conversations/${CONV}`,
        '/api/v1/usage',
      ]) {
        texts.push((await call('GET', path)).text);
      }
      texts.push((await call('POST', '/api/v1/admin/provider-keys/openrouter/refresh', {})).text);
      respond = () => new Response('{}', { status: 401 });
      texts.push(
        (
          await call('PUT', '/api/v1/admin/provider-keys/openrouter', {
            key: REJECTED_KEY,
            expected_revision: 3,
          })
        ).text,
      );
      const row = await env.DB.prepare('SELECT ciphertext, iv FROM provider_keys WHERE id = ?1')
        .bind(recordId)
        .first<{ ciphertext: ArrayBuffer; iv: ArrayBuffer }>();
      const b64 = (buf: ArrayBuffer | undefined) =>
        btoa(String.fromCharCode(...new Uint8Array(buf ?? new ArrayBuffer(0))));
      const secrets = [OWNER_PAID_KEY, KEK, b64(row?.ciphertext), b64(row?.iv), REJECTED_KEY];
      for (const text of [...texts, ...logs]) {
        for (const secret of secrets) expect(text).not.toContain(secret);
      }
      // The one-time token goes only to the owner in the 409 body, never into logs.
      for (const line of logs) expect(line).not.toContain(token);
      expect(texts.join('\n')).not.toMatch(/paid_policy|approved_models_json|token_hash|ciphertext/);
    } finally {
      spy.mockRestore();
    }
  });
});
