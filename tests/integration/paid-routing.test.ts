/**
 * T85 — paid policy, budget reservation and free-first routing (docs/04_TRD.md
 * ADR10, R32). Every provider call is mocked; no real key, no real paid call.
 * The owner's "paid key" below is a synthetic string that is not key-shaped.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { reserveTurn } from '../../worker/src/repositories/turns';
import { additionalData, encryptSecret, importKek } from '../../worker/src/services/keyVault';
import { confirmationKey, issueConfirmation, tokenHash } from '../../worker/src/services/paid/confirmation';
import { paidPeriods, worstCaseEstimate } from '../../worker/src/services/paid/pricing';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { utcDayStart } from '../../worker/src/services/quota';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const CONV = '00000000-0000-4000-8000-0000000000d5';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const KEK = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => (i * 11 + 5) % 256)));
const OWNER_PAID_KEY = 'owner-paid-fixture-not-a-real-key-0001';
const PAID = 'vendor/paid-model';
const PAID_2 = 'vendor/backup-model';
const UNCENSORED = 'other-lab/dolphin-24b-venice-edition';
const PRICE = { prompt: 3_000_000, completion: 15_000_000 }; // micro-USD per million tokens
const ESTIMATE = worstCaseEstimate(PRICE);
const enc = new TextEncoder();

function models(paidPrompt = '0.000003') {
  return {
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
        pricing: { prompt: paidPrompt, completion: '0.000015', request: '0', image: '0' },
      },
      {
        id: PAID_2,
        name: 'Backup Model',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0.000001', completion: '0.000002' },
      },
      {
        id: 'vendor/web-priced',
        name: 'Priced Search',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0.000001', completion: '0.000002', web_search: '0.01' },
      },
      {
        // T158: approvable by price, but never offered.
        id: UNCENSORED,
        name: 'Venice: Uncensored',
        architecture: { input_modalities: ['text'], output_modalities: ['text'] },
        pricing: { prompt: '0.0000001', completion: '0.00000045' },
      },
    ],
  };
}

let signer: TestSigner;
let testEnv: typeof env;
let pending: Promise<unknown>[];
let calls: { auth: string | null; body: Record<string, unknown> }[];
let respond: (body: Record<string, unknown>) => Response | Promise<Response>;
let registryPayload: unknown;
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
const answer = (model: string, cost?: number) =>
  sse([
    ev({ model, choices: [{ delta: { content: 'উত্তর ' } }] }),
    ev({ model, choices: [{ delta: { content: 'এসেছে' }, finish_reason: 'stop' }] }),
    ...(cost !== undefined ? [ev({ choices: [], usage: { cost } })] : []),
    'data: [DONE]\n\n',
  ]);

function deps(): HandlerDeps {
  const upstream = vi.fn(async (req: Request) => {
    const body = JSON.parse(await req.text()) as Record<string, unknown>;
    calls.push({ auth: req.headers.get('authorization'), body });
    return respond(body);
  });
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(async () => new Response(JSON.stringify(registryPayload))),
    upstream,
    waitUntil: (p) => {
      pending.push(p);
    },
  };
}

async function call(method: string, path: string, body?: unknown) {
  const h = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = JSON.stringify(body);
  return handleRequest(new Request(`${HOST}${path}`, init), testEnv, sharedDeps);
}

function parseSse(text: string) {
  return text
    .split('\n\n')
    .filter((b) => b.trim() !== '')
    .map((block) => ({
      event: /^event: (.+)$/m.exec(block)?.[1] ?? '',
      data: JSON.parse(/^data: (.+)$/m.exec(block)?.[1] ?? 'null') as Record<string, unknown>,
    }));
}

async function revision(): Promise<number> {
  const row = await env.DB.prepare('SELECT revision FROM conversations WHERE id = ?1')
    .bind(CONV)
    .first<{ revision: number }>();
  return row?.revision ?? 0;
}

async function send(over: Record<string, unknown> = {}) {
  const body = {
    request_id: crypto.randomUUID(),
    text: 'মাসিক বিক্রির সারাংশ দিন',
    model_id: 'openrouter/free',
    expected_revision: await revision(),
    ...over,
  };
  const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, body);
  const text = await res.text();
  await Promise.all(pending);
  const sseBody = res.headers.get('content-type')?.startsWith('text/event-stream');
  return {
    body,
    res,
    text,
    events: sseBody ? parseSse(text) : [],
    json: sseBody ? null : (JSON.parse(text) as Record<string, unknown>),
  };
}

const errorOf = (r: { json: Record<string, unknown> | null }) =>
  (r.json?.error ?? {}) as { code?: string; details?: Record<string, unknown> };

async function seedKey(): Promise<void> {
  const kek = await importKek(KEK);
  const id = crypto.randomUUID();
  const sealed = await encryptSecret(kek, OWNER_PAID_KEY, additionalData(OWNER, 'openrouter', id));
  await env.DB.prepare(
    `INSERT INTO provider_keys (id, owner_id, provider_id, ciphertext, iv, last4, provider_limit_checked_at,
                                created_at, updated_at, revision)
     VALUES (?1, ?2, 'openrouter', ?3, ?4, '0001', 1, 1, 1, 0)`,
  )
    .bind(id, OWNER, sealed.ciphertext, sealed.iv)
    .run();
}

async function seedPolicy(
  over: { mode?: string; budget?: number; cap?: number; models?: string[]; prices?: typeof PRICE } = {},
): Promise<void> {
  const prices = over.prices ?? PRICE;
  const approved = (over.models ?? [PAID]).map((id) => ({
    provider_id: 'openrouter',
    model_id: id,
    prompt_price: prices.prompt,
    completion_price: prices.completion,
    approved_at: 1,
  }));
  await env.DB.prepare(
    `INSERT INTO paid_policy (owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap, approved_models_json,
                              updated_at, revision, provider_caps_json)
     VALUES (?1, ?2, ?3, ?4, ?5, 1, 1, '{"vendor":10000000000}')`,
  )
    .bind(OWNER, over.mode ?? 'auto', over.budget ?? 5_000_000, over.cap ?? 20, JSON.stringify(approved))
    .run();
}

/** Replaces the owner's per-family caps (T87b). */
async function setCaps(caps: Record<string, number>): Promise<void> {
  await env.DB.prepare('UPDATE paid_policy SET provider_caps_json = ?2 WHERE owner_id = ?1')
    .bind(OWNER, JSON.stringify(caps))
    .run();
}

/** Uses up today's free OpenRouter attempts (the only configured free provider here). */
async function exhaustFree(attempts = 45): Promise<void> {
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
     VALUES (?1, 'openrouter', 'day', ?2, ?3, ?4)`,
  )
    .bind(OWNER, utcDayStart(now), attempts, now)
    .run();
}

async function paidBuckets() {
  const p = paidPeriods(Date.now());
  const { results } = await env.DB.prepare(
    'SELECT period, reserved_micro_usd, recorded_micro_usd, calls FROM paid_usage_buckets WHERE owner_id = ?1',
  )
    .bind(OWNER)
    .all<{ period: string; reserved_micro_usd: number; recorded_micro_usd: number; calls: number }>();
  return { month: results.find((r) => r.period === p.month), day: results.find((r) => r.period === p.day) };
}

const paidCalls = () => calls.filter((c) => c.auth === `Bearer ${OWNER_PAID_KEY}`);
const scalar = async (sql: string, ...b: unknown[]) =>
  Object.values(
    (await env.DB.prepare(sql)
      .bind(...b)
      .first<Record<string, unknown>>()) ?? { v: null },
  )[0];

describe('paid policy, budget reservation and free-first routing (T85)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    calls = [];
    registryPayload = models();
    respond = (body) =>
      body.model === 'openrouter/free' ? answer('vendor/routed:free') : answer(String(body.model), 0.004321);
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

  describe('admin paid-policy API', () => {
    it('defaults to off with every blocker listed', async () => {
      const res = await call('GET', '/api/v1/admin/paid-policy');
      expect(res.status).toBe(200);
      const body = ((await res.json()) as { data: Record<string, unknown> }).data;
      expect(body).toMatchObject({
        mode: 'off',
        monthly_budget_micro_usd: 0,
        daily_paid_call_cap: 0,
        approved_models: [],
        ready: false,
        revision: 0,
      });
      expect(body.blockers).toEqual(['mode_off', 'no_key', 'no_model', 'no_budget', 'no_daily_cap']);
    });

    it('approves a listed paid model with its price snapshot and becomes ready with a key', async () => {
      await seedKey();
      const res = await call('PATCH', '/api/v1/admin/paid-policy', {
        mode: 'ask',
        monthly_budget_micro_usd: 2_000_000,
        daily_paid_call_cap: 5,
        approved_models: [PAID, PAID_2],
        expected_revision: 0,
      });
      expect(res.status).toBe(200);
      const { data: body } = (await res.json()) as {
        data: {
          approved_models: { model_id: string; prompt_price: number; completion_price: number }[];
          ready: boolean;
          revision: number;
        };
      };
      expect(body.ready).toBe(true);
      expect(body.revision).toBe(1);
      expect(body.approved_models.map((m) => [m.model_id, m.prompt_price, m.completion_price])).toEqual([
        [PAID, 3_000_000, 15_000_000],
        [PAID_2, 1_000_000, 2_000_000],
      ]);

      // Re-ordering keeps each model's original snapshot even if the price changed since.
      registryPayload = models('0.000002');
      const again = await call('PATCH', '/api/v1/admin/paid-policy', {
        approved_models: [PAID_2, PAID],
        expected_revision: 1,
      });
      const { data: kept } = (await again.json()) as {
        data: { approved_models: { model_id: string; prompt_price: number }[] };
      };
      expect(kept.approved_models.map((m) => [m.model_id, m.prompt_price])).toEqual([
        [PAID_2, 1_000_000],
        [PAID, 3_000_000],
      ]);
    });

    it('T158: never offers or newly approves an uncensored model, but keeps an earlier approval listed', async () => {
      const patch = (body: Record<string, unknown>) => call('PATCH', '/api/v1/admin/paid-policy', body);
      expect((await patch({ approved_models: [UNCENSORED], expected_revision: 0 })).status).toBe(400);
      await seedPolicy({ models: [UNCENSORED] });
      const res = await call('GET', '/api/v1/admin/paid-models');
      const { data } = (await res.json()) as { data: { models: { model_id: string }[] } };
      expect(data.models.map((m) => m.model_id)).toEqual([UNCENSORED, PAID_2, PAID]);
    });

    it('refuses free, unknown or unapprovable models, bad fields and stale revisions', async () => {
      const patch = (body: Record<string, unknown>) => call('PATCH', '/api/v1/admin/paid-policy', body);
      expect((await patch({ approved_models: ['openrouter/free'], expected_revision: 0 })).status).toBe(400);
      expect((await patch({ approved_models: ['vendor/x:free'], expected_revision: 0 })).status).toBe(400);
      expect((await patch({ approved_models: [PAID, PAID], expected_revision: 0 })).status).toBe(400);
      expect((await patch({ approved_models: ['vendor/missing'], expected_revision: 0 })).status).toBe(503);
      expect((await patch({ approved_models: ['vendor/web-priced'], expected_revision: 0 })).status).toBe(
        503,
      );
      expect((await patch({ mode: 'always', expected_revision: 0 })).status).toBe(400);
      expect((await patch({ monthly_budget_micro_usd: 10_000_000_001, expected_revision: 0 })).status).toBe(
        400,
      );
      expect((await patch({ daily_paid_call_cap: 501, expected_revision: 0 })).status).toBe(400);
      expect((await patch({ daily_paid_call_cap: 1.5, expected_revision: 0 })).status).toBe(400);
      expect((await patch({ expected_revision: 0 })).status).toBe(400);
      expect((await patch({ mode: 'ask', expected_revision: 0, extra: 1 })).status).toBe(400);
      expect((await patch({ mode: 'ask', expected_revision: 3 })).status).toBe(409);
      expect(await scalar('SELECT COUNT(*) FROM paid_policy')).toBe(0);
    });

    it('lists approvable paid models with current prices, sorted, without free or unapprovable ones', async () => {
      const res = await call('GET', '/api/v1/admin/paid-models');
      expect(res.status).toBe(200);
      const { data } = (await res.json()) as {
        data: { models: { model_id: string; prompt_price: number; completion_price: number }[] };
      };
      expect(data.models.map((m) => [m.model_id, m.prompt_price, m.completion_price])).toEqual([
        [PAID_2, 1_000_000, 2_000_000],
        [PAID, 3_000_000, 15_000_000],
      ]);
      registryPayload = { nope: true };
      sharedDeps = deps();
      expect((await call('GET', '/api/v1/admin/paid-models')).status).toBe(503);
    });

    it('rejects cross-origin and unauthenticated policy changes', async () => {
      const h = new Headers({
        'cf-access-jwt-assertion': await signer.sign({}),
        origin: 'https://evil.example',
        'content-type': 'application/json',
      });
      const res = await handleRequest(
        new Request(`${HOST}/api/v1/admin/paid-policy`, {
          method: 'PATCH',
          headers: h,
          body: JSON.stringify({ mode: 'auto', expected_revision: 0 }),
        }),
        testEnv,
        sharedDeps,
      );
      expect(res.status).toBe(403);
      const anon = await handleRequest(new Request(`${HOST}/api/v1/admin/paid-policy`), testEnv, sharedDeps);
      expect(anon.status).toBe(401);
      expect(await scalar('SELECT COUNT(*) FROM paid_policy')).toBe(0);
    });
  });

  describe('routing', () => {
    it('mode off never reaches a paid model, even when free capacity is used up', async () => {
      await seedKey();
      await seedPolicy({ mode: 'off' });
      await exhaustFree();
      const r = await send();
      expect(r.res.status).toBe(429);
      expect(errorOf(r).code).toBe('LOCAL_QUOTA');
      expect(calls).toHaveLength(0);
    });

    it('uses the free model first while free capacity remains, even in auto mode', async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto' });
      const r = await send();
      expect(r.events.map((e) => e.event)).toEqual(['accepted', 'delta', 'delta', 'completed']);
      expect(calls).toHaveLength(1);
      expect(calls[0]?.auth).toBe('Bearer mock-free-key');
      expect(calls[0]?.body.model).toBe('openrouter/free');
      expect(calls[0]?.body).not.toHaveProperty('provider');
      expect(await scalar('SELECT billing_mode FROM turns WHERE request_id = ?1', r.body.request_id)).toBe(
        'free',
      );
      expect(await paidBuckets()).toEqual({ month: undefined, day: undefined });
    });

    it('does not pay while another free provider still has capacity', async () => {
      testEnv = {
        ...testEnv,
        GEMINI_API_KEY: 'mock-gemini-key',
        GEMINI_FREE_MODELS: 'gemini-3.8-flash',
      } as unknown as typeof env;
      await seedKey();
      await seedPolicy({ mode: 'auto' });
      await exhaustFree();
      const r = await send();
      expect(errorOf(r).code).toBe('LOCAL_QUOTA');
      expect(calls).toHaveLength(0);
    });

    it('auto mode routes to the approved paid model once free is ruled out, with price ceiling and cost recorded', async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto' });
      await exhaustFree();
      const r = await send();
      expect(r.res.status).toBe(200);
      const accepted = r.events[0]?.data ?? {};
      expect(accepted).toMatchObject({ billing_mode: 'paid', model_id: PAID, estimate_micro_usd: ESTIMATE });
      const completed = r.events.at(-1);
      expect(completed?.event).toBe('completed');
      expect(completed?.data.billing).toEqual({
        mode: 'paid',
        estimate_micro_usd: ESTIMATE,
        actual_micro_usd: 4321,
      });

      // Exactly one provider call: the owner's key, one model, max_price at the approval snapshot, no fallbacks.
      expect(calls).toHaveLength(1);
      expect(calls[0]?.auth).toBe(`Bearer ${OWNER_PAID_KEY}`);
      expect(calls[0]?.body).toMatchObject({
        model: PAID,
        stream: true,
        max_tokens: 2048,
        provider: { max_price: { prompt: 3, completion: 15 } },
      });
      for (const k of ['models', 'plugins', 'tools', 'route', 'transforms'])
        expect(calls[0]?.body).not.toHaveProperty(k);

      const turn = await env.DB.prepare(
        'SELECT billing_mode, estimate_micro_usd, actual_micro_usd, actual_model, status FROM turns WHERE request_id = ?1',
      )
        .bind(r.body.request_id)
        .first();
      expect(turn).toEqual({
        billing_mode: 'paid',
        estimate_micro_usd: ESTIMATE,
        actual_micro_usd: 4321,
        actual_model: PAID,
        status: 'completed',
      });
      // The reported cost replaced the reservation; no free attempt was used.
      const b = await paidBuckets();
      expect(b.month).toMatchObject({ reserved_micro_usd: 4321, recorded_micro_usd: 4321, calls: 1 });
      expect(b.day).toMatchObject({ reserved_micro_usd: 4321, recorded_micro_usd: 4321, calls: 1 });
      expect(
        await scalar(
          "SELECT attempts FROM usage_buckets WHERE owner_id = ?1 AND provider_id = 'openrouter' AND kind = 'day'",
          OWNER,
        ),
      ).toBe(45);

      // History shows the paid label.
      const { data: detail } = (await (await call('GET', `/api/v1/conversations/${CONV}`)).json()) as {
        data: { turns: { billing?: unknown }[] };
      };
      expect(detail.turns[0]?.billing).toEqual({
        mode: 'paid',
        estimate_micro_usd: ESTIMATE,
        actual_micro_usd: 4321,
      });
    });

    it('keeps the worst-case estimate as the recorded cost when the provider reports none', async () => {
      respond = (body) => answer(String(body.model));
      await seedKey();
      await seedPolicy({ mode: 'auto' });
      await exhaustFree();
      const r = await send();
      expect(r.events.at(-1)?.event).toBe('completed');
      const b = await paidBuckets();
      expect(b.month).toMatchObject({ reserved_micro_usd: ESTIMATE, recorded_micro_usd: ESTIMATE, calls: 1 });
      expect(
        await scalar('SELECT actual_micro_usd FROM turns WHERE request_id = ?1', r.body.request_id),
      ).toBeNull();
    });

    it('a paid failure is still counted: the reservation stands', async () => {
      respond = () => new Response(JSON.stringify({ error: { message: 'down' } }), { status: 500 });
      await seedKey();
      await seedPolicy({ mode: 'auto' });
      await exhaustFree();
      const r = await send();
      expect(r.events.at(-1)?.data.code).toBe('PROVIDER_ERROR');
      expect((await paidBuckets()).month).toMatchObject({ reserved_micro_usd: ESTIMATE, calls: 1 });
    });

    it('skips an approved model whose current price rose above its snapshot', async () => {
      registryPayload = models('0.000004');
      await seedKey();
      await seedPolicy({ mode: 'auto', models: [PAID] });
      await exhaustFree();
      const r = await send();
      expect(errorOf(r).code).toBe('PAID_UNAVAILABLE');
      expect(calls).toHaveLength(0);
    });

    it('deleting the key or setting the budget to zero stops paid use immediately', async () => {
      await seedPolicy({ mode: 'auto' });
      await exhaustFree();
      // No key saved.
      const r1 = await send();
      expect(errorOf(r1).code).toBe('PAID_UNAVAILABLE');
      // Budget zero: paid is not considered at all, the free error stands.
      await env.DB.prepare('UPDATE paid_policy SET monthly_budget_micro_usd = 0 WHERE owner_id = ?1')
        .bind(OWNER)
        .run();
      await seedKey();
      const r2 = await send();
      expect(errorOf(r2).code).toBe('LOCAL_QUOTA');
      expect(calls).toHaveLength(0);
    });

    it('refuses before dispatch when the budget or the daily cap does not fit', async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto', budget: ESTIMATE - 1 });
      await exhaustFree();
      const r1 = await send();
      expect(r1.res.status).toBe(402);
      expect(errorOf(r1).code).toBe('PAID_BUDGET_EXHAUSTED');

      await env.DB.prepare(
        'UPDATE paid_policy SET monthly_budget_micro_usd = 50000000, daily_paid_call_cap = 1 WHERE owner_id = ?1',
      )
        .bind(OWNER)
        .run();
      const ok = await send();
      expect(ok.events.at(-1)?.event).toBe('completed');
      const r2 = await send();
      expect(r2.res.status).toBe(429);
      expect(errorOf(r2).code).toBe('PAID_DAILY_CAP');
      expect(paidCalls()).toHaveLength(1);
    });

    it('the acceptance batch itself refuses an over-budget reservation (no pre-check) and writes nothing', async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto', budget: ESTIMATE * 2 - 1 });
      const periods = paidPeriods(Date.now());
      await env.DB.prepare(
        `INSERT INTO paid_usage_buckets (owner_id, period, reserved_micro_usd, recorded_micro_usd, calls, updated_at)
         VALUES (?1, ?2, ?3, 0, 1, 1)`,
      )
        .bind(OWNER, periods.month, ESTIMATE)
        .run();
      const req = {
        requestId: crypto.randomUUID(),
        text: 'প্রশ্ন',
        modelId: 'openrouter/free',
        providerId: 'openrouter' as const,
        expectedRevision: 0,
        retryOf: null,
        attachments: [],
      };
      await expect(
        reserveTurn(env.DB, OWNER, CONV, req, {
          now: Date.now(),
          limits: { providerCap: 45, poolCap: 45 },
          paid: { modelId: PAID, estimate: ESTIMATE, periods, tokenHash: null },
        }),
      ).rejects.toMatchObject({ code: 'PAID_BUDGET_EXHAUSTED' });
      expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
      expect(await scalar('SELECT lease_request_id FROM owners WHERE id = ?1', OWNER)).toBeNull();
      expect((await paidBuckets()).month).toMatchObject({ reserved_micro_usd: ESTIMATE, calls: 1 });
    });

    it('concurrent paid turns cannot overspend the budget', async () => {
      await seedKey();
      // Room for exactly two worst-case estimates.
      await seedPolicy({ mode: 'auto', budget: ESTIMATE * 2 + 10 });
      await exhaustFree();
      respond = (body) => answer(String(body.model)); // no reported cost: reservations stand
      const conversations = [CONV];
      for (let i = 0; i < 5; i += 1) {
        const id = crypto.randomUUID();
        conversations.push(id);
        await env.DB.prepare(
          "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
        )
          .bind(id, OWNER)
          .run();
      }
      const fire = (conv: string) =>
        call('POST', `/api/v1/conversations/${conv}/turns`, {
          request_id: crypto.randomUUID(),
          text: 'একসাথে',
          model_id: 'openrouter/free',
          expected_revision: 0,
        }).then(async (res) => ({ status: res.status, text: await res.text() }));
      // Wave 1: everything at once (the owner lease admits one), then waves until the budget stops them.
      for (let wave = 0; wave < 4; wave += 1) {
        await Promise.all(conversations.map(fire));
        await Promise.all(pending);
      }
      const b = await paidBuckets();
      expect(b.month?.calls).toBe(2);
      expect(b.month?.reserved_micro_usd).toBe(ESTIMATE * 2);
      expect(b.month?.reserved_micro_usd ?? 0).toBeLessThanOrEqual(ESTIMATE * 2 + 10);
      expect(paidCalls()).toHaveLength(2);
      expect(await scalar("SELECT COUNT(*) FROM turns WHERE billing_mode = 'paid'")).toBe(2);
    });

    it('per-family cap (T87b): refused before dispatch when the family cap does not fit; another family does not help', async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto', budget: 50_000_000 });
      await setCaps({ vendor: ESTIMATE - 1, other: 10_000_000_000 });
      await exhaustFree();
      const r = await send();
      expect(r.res.status).toBe(402);
      expect(errorOf(r).code).toBe('PAID_FAMILY_CAP');
      expect(paidCalls()).toHaveLength(0);
      expect(await scalar('SELECT COUNT(*) FROM paid_family_usage')).toBe(0);
      // A family with no entry at all has cap 0.
      await setCaps({ other: 10_000_000_000 });
      expect(errorOf(await send()).code).toBe('PAID_FAMILY_CAP');
      expect(paidCalls()).toHaveLength(0);
    });

    it('per-family cap (T87b): the acceptance batch itself refuses over the family cap and writes nothing', async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto', budget: 50_000_000 });
      await setCaps({ vendor: ESTIMATE * 2 - 1 });
      const periods = paidPeriods(Date.now());
      await env.DB.prepare(
        `INSERT INTO paid_family_usage (owner_id, family, period, reserved_micro_usd, recorded_micro_usd, calls, updated_at)
         VALUES (?1, 'vendor', ?2, ?3, 0, 1, 1)`,
      )
        .bind(OWNER, periods.month, ESTIMATE)
        .run();
      const req = {
        requestId: crypto.randomUUID(),
        text: 'প্রশ্ন',
        modelId: 'openrouter/free',
        providerId: 'openrouter' as const,
        expectedRevision: 0,
        retryOf: null,
        attachments: [],
      };
      await expect(
        reserveTurn(env.DB, OWNER, CONV, req, {
          now: Date.now(),
          limits: { providerCap: 45, poolCap: 45 },
          paid: { modelId: PAID, estimate: ESTIMATE, periods, tokenHash: null },
        }),
      ).rejects.toMatchObject({ code: 'PAID_FAMILY_CAP' });
      expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
      expect(await scalar('SELECT COUNT(*) FROM paid_usage_buckets')).toBe(0);
      expect(await scalar('SELECT reserved_micro_usd FROM paid_family_usage')).toBe(ESTIMATE);
    });

    it('per-family cap (T87b): concurrent turns cannot exceed the family cap; settlement records the cost per family', async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto', budget: 50_000_000 });
      await setCaps({ vendor: ESTIMATE * 2 + 10 });
      await exhaustFree();
      respond = (body) => answer(String(body.model), 0.000777);
      const conversations = [CONV];
      for (let i = 0; i < 5; i += 1) {
        const id = crypto.randomUUID();
        conversations.push(id);
        await env.DB.prepare(
          "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
        )
          .bind(id, OWNER)
          .run();
      }
      const fire = (conv: string) =>
        call('POST', `/api/v1/conversations/${conv}/turns`, {
          request_id: crypto.randomUUID(),
          text: 'একসাথে',
          model_id: 'openrouter/free',
          expected_revision: 0,
        }).then(async (res) => ({ status: res.status, text: await res.text() }));
      for (let wave = 0; wave < 4; wave += 1) {
        await Promise.all(conversations.map(fire));
        await Promise.all(pending);
      }
      // Reported cost 0.000777 USD = 777 micro-USD settles each reservation, so more turns fit
      // than two estimates would allow; the guard still reads committed totals atomically.
      const fam = await env.DB.prepare(
        "SELECT reserved_micro_usd, recorded_micro_usd, calls FROM paid_family_usage WHERE owner_id = ?1 AND family = 'vendor'",
      )
        .bind(OWNER)
        .first<{ reserved_micro_usd: number; recorded_micro_usd: number; calls: number }>();
      const month = (await paidBuckets()).month;
      expect(fam?.calls).toBe(month?.calls);
      expect(fam?.recorded_micro_usd).toBe(month?.recorded_micro_usd);
      expect(fam?.recorded_micro_usd).toBe(777 * (fam?.calls ?? 0));
      expect(fam?.reserved_micro_usd ?? 0).toBeLessThanOrEqual(ESTIMATE * 2 + 10);
      expect(paidCalls()).toHaveLength(fam?.calls ?? -1);

      // With reservations that stand (no reported cost), exactly two estimates fit under the cap.
      await env.DB.prepare('DELETE FROM paid_family_usage').run();
      await env.DB.prepare('DELETE FROM paid_usage_buckets').run();
      calls.length = 0;
      respond = (body) => answer(String(body.model));
      for (let wave = 0; wave < 4; wave += 1) {
        await Promise.all(conversations.map(fire));
        await Promise.all(pending);
      }
      expect(await scalar("SELECT calls FROM paid_family_usage WHERE family = 'vendor'")).toBe(2);
      expect(await scalar("SELECT reserved_micro_usd FROM paid_family_usage WHERE family = 'vendor'")).toBe(
        ESTIMATE * 2,
      );
      expect(paidCalls()).toHaveLength(2);
    });

    it('per-family caps (T87b): defaults, strict validation, revision check and usage in the admin policy', async () => {
      const fresh = (
        (await (await call('GET', '/api/v1/admin/paid-policy')).json()) as {
          data: { provider_caps: Record<string, number>; revision: number; usage: { families: unknown[] } };
        }
      ).data;
      expect(fresh.provider_caps).toEqual({ anthropic: 5_000_000, openai: 5_000_000 });
      expect(fresh.usage.families).toEqual([]);
      for (const bad of [
        { 'Bad Family': 1 },
        { anthropic: -1 },
        { anthropic: 1.5 },
        { anthropic: 10_000_000_001 },
        { 'a/b': 1 },
        Object.fromEntries(Array.from({ length: 11 }, (_, i) => [`f${i}`, 1])),
        [],
        'x',
      ]) {
        const r = await call('PATCH', '/api/v1/admin/paid-policy', {
          provider_caps: bad,
          expected_revision: 0,
        });
        expect([JSON.stringify(bad), r.status]).toEqual([JSON.stringify(bad), 400]);
      }
      const ok = await call('PATCH', '/api/v1/admin/paid-policy', {
        provider_caps: { anthropic: 2_000_000, openai: 0 },
        expected_revision: 0,
      });
      expect(ok.status).toBe(200);
      const saved = (
        (await ok.json()) as { data: { provider_caps: Record<string, number>; revision: number } }
      ).data;
      expect(saved).toMatchObject({ provider_caps: { anthropic: 2_000_000, openai: 0 }, revision: 1 });
      const stale = await call('PATCH', '/api/v1/admin/paid-policy', {
        provider_caps: { anthropic: 1 },
        expected_revision: 0,
      });
      expect(stale.status).toBe(409);
      // Other fields keep the caps.
      await call('PATCH', '/api/v1/admin/paid-policy', { daily_paid_call_cap: 3, expected_revision: 1 });
      const after = (
        (await (await call('GET', '/api/v1/admin/paid-policy')).json()) as {
          data: { provider_caps: Record<string, number> };
        }
      ).data;
      expect(after.provider_caps).toEqual({ anthropic: 2_000_000, openai: 0 });
    });

    it("the client's model choice cannot pick a paid model: the server chooses the approved one", async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto' });
      await exhaustFree();
      const r = await send({ model_id: 'vendor/not-free' });
      // A non-free model ID from the client is never sent; once free is ruled out the server picks its approved model.
      expect(r.res.status).toBe(200);
      expect(paidCalls()).toHaveLength(1);
      expect(paidCalls()[0]?.body.model).toBe(PAID);
    });
  });

  describe('paid on request (T87c)', () => {
    it('the owner picks an approved paid model while free is available: confirm first, then exactly that model', async () => {
      await seedKey();
      await seedPolicy({
        mode: 'auto',
        budget: 50_000_000,
        models: [PAID, PAID_2],
        prices: { prompt: 1_000_000, completion: 2_000_000 },
      });
      // Free capacity is NOT used up: on request skips free-first, but still asks even in auto mode.
      const first = await send({ model_id: PAID_2, paid_on_request: true });
      expect(first.res.status).toBe(409);
      const details = errorOf(first).details as { model_id: string; confirmation_token: string };
      expect(details.model_id).toBe(PAID_2);
      expect(paidCalls()).toHaveLength(0);
      expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
      const ok = await send({ ...first.body, paid_confirmation: details.confirmation_token });
      expect(ok.res.status).toBe(200);
      expect(ok.events[0]?.data).toMatchObject({ billing_mode: 'paid', model_id: PAID_2 });
      expect(paidCalls()).toHaveLength(1);
      expect(paidCalls()[0]?.body.model).toBe(PAID_2);
      expect(await scalar('SELECT requested_model FROM turns')).toBe(PAID_2);
    });

    it('refuses unapproved models, images, other providers, paid off and a used-up family cap without a call', async () => {
      await seedKey();
      await seedPolicy({ mode: 'ask', budget: 50_000_000 });
      const code = async (over: Record<string, unknown>) => {
        const r = await send(over);
        return [r.res.status, errorOf(r).code];
      };
      expect(await code({ model_id: PAID_2, paid_on_request: true })).toEqual([503, 'PAID_UNAVAILABLE']);
      expect(await code({ model_id: PAID, paid_on_request: true, provider_id: 'groq' })).toEqual([
        400,
        'VALIDATION',
      ]);
      expect(await code({ model_id: PAID, paid_on_request: false })).toEqual([400, 'VALIDATION']);
      await setCaps({ vendor: 1 });
      expect(await code({ model_id: PAID, paid_on_request: true })).toEqual([402, 'PAID_FAMILY_CAP']);
      await env.DB.prepare("UPDATE paid_policy SET mode = 'off' WHERE owner_id = ?1").bind(OWNER).run();
      expect(await code({ model_id: PAID, paid_on_request: true })).toEqual([503, 'PAID_UNAVAILABLE']);
      expect(paidCalls()).toHaveLength(0);
      expect(await scalar('SELECT COUNT(*) FROM paid_confirmations')).toBe(0);
    });

    it('GET /models lists the paid models only when paid is set up, with the worst-case estimate', async () => {
      const list = async () =>
        (
          (await (await call('GET', '/api/v1/models')).json()) as {
            data: { models: { id: string }[]; paid_models?: { id: string; estimate_micro_usd: number }[] };
          }
        ).data;
      expect((await list()).paid_models).toBeUndefined();
      await seedPolicy({ mode: 'ask', budget: 50_000_000 });
      expect((await list()).paid_models).toBeUndefined(); // no key yet
      await seedKey();
      const withKey = await list();
      expect(withKey.paid_models).toEqual([
        { id: PAID, label: PAID, provider_id: 'openrouter', estimate_micro_usd: ESTIMATE },
      ]);
      expect(withKey.models.map((m) => m.id)).not.toContain(PAID);
    });
  });

  describe('ask mode confirmation', () => {
    beforeEach(async () => {
      await seedKey();
      await seedPolicy({ mode: 'ask', budget: 1_000_000 });
      await exhaustFree();
    });

    it('asks first without reserving or dispatching, then sends once with the token', async () => {
      const first = await send();
      expect(first.res.status).toBe(409);
      const err = errorOf(first);
      expect(err.code).toBe('PAID_CONFIRMATION_REQUIRED');
      expect(err.details).toMatchObject({
        model_id: PAID,
        estimate_micro_usd: ESTIMATE,
        budget_remaining: 1_000_000,
      });
      expect(calls).toHaveLength(0);
      expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
      expect(await paidBuckets()).toEqual({ month: undefined, day: undefined });
      const token = String(err.details?.confirmation_token);
      expect(await scalar('SELECT COUNT(*) FROM paid_confirmations WHERE used_at IS NULL')).toBe(1);
      expect(await scalar('SELECT COUNT(*) FROM paid_confirmations WHERE token_hash = ?1', token)).toBe(0);

      const second = await send({ ...first.body, paid_confirmation: token });
      expect(second.events.at(-1)?.event).toBe('completed');
      expect(paidCalls()).toHaveLength(1);
      expect(await scalar('SELECT COUNT(*) FROM paid_confirmations WHERE used_at IS NOT NULL')).toBe(1);

      // Same request again: the stored turn is replayed, never a second call.
      const replay = await send({ ...first.body, paid_confirmation: token });
      expect(replay.res.status).toBe(200);
      expect((replay.json?.data as { turn?: unknown } | undefined)?.turn).toBeTruthy();
      expect(paidCalls()).toHaveLength(1);

      // The used token on a new request is refused (bound to the original request ID).
      const reuse = await send({ paid_confirmation: token });
      expect(errorOf(reuse).code).toBe('PAID_CONFIRMATION_INVALID');
      expect(paidCalls()).toHaveLength(1);
    });

    it('rejects forged, tampered, expired, stale-revision and other-model tokens', async () => {
      const first = await send();
      const token = String(errorOf(first).details?.confirmation_token);
      const [v, payload, mac] = token.split('.');

      const tampered = `${v}.${payload}.${(mac ?? '').slice(0, -2)}AA`;
      expect(errorOf(await send({ ...first.body, paid_confirmation: tampered })).code).toBe(
        'PAID_CONFIRMATION_INVALID',
      );
      expect(errorOf(await send({ ...first.body, paid_confirmation: 'v1.e30.AAAA' })).code).toBe(
        'PAID_CONFIRMATION_INVALID',
      );
      // Signed with a different vault secret.
      const otherKey = await confirmationKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(9))));
      const foreign = await issueConfirmation(otherKey, {
        requestId: first.body.request_id,
        conversationId: CONV,
        revision: 0,
        modelId: PAID,
        estimate: ESTIMATE,
        expiresAt: Date.now() + 60_000,
      });
      expect(errorOf(await send({ ...first.body, paid_confirmation: foreign })).code).toBe(
        'PAID_CONFIRMATION_INVALID',
      );
      // Correctly signed but expired (recorded as issued, so only the expiry fails).
      const key = await confirmationKey(KEK);
      const expiredAt = Date.now() - 1;
      const expired = await issueConfirmation(key, {
        requestId: first.body.request_id,
        conversationId: CONV,
        revision: 0,
        modelId: PAID,
        estimate: ESTIMATE,
        expiresAt: expiredAt,
      });
      await env.DB.prepare(
        'INSERT INTO paid_confirmations (token_hash, owner_id, request_id, expires_at) VALUES (?1, ?2, ?3, ?4)',
      )
        .bind(await tokenHash(expired), OWNER, first.body.request_id, expiredAt)
        .run();
      expect(errorOf(await send({ ...first.body, paid_confirmation: expired })).code).toBe(
        'PAID_CONFIRMATION_INVALID',
      );
      // Correct signature, but never issued by the server (no record): refused by the acceptance batch.
      const unrecorded = await issueConfirmation(key, {
        requestId: first.body.request_id,
        conversationId: CONV,
        revision: 0,
        modelId: PAID,
        estimate: ESTIMATE,
        expiresAt: Date.now() + 60_000,
      });
      expect(errorOf(await send({ ...first.body, paid_confirmation: unrecorded })).code).toBe(
        'PAID_CONFIRMATION_INVALID',
      );
      // The conversation moved on: the token's revision no longer matches.
      await env.DB.prepare('UPDATE conversations SET revision = revision + 1 WHERE id = ?1').bind(CONV).run();
      expect(
        errorOf(await send({ ...first.body, expected_revision: 1, paid_confirmation: token })).code,
      ).toBe('PAID_CONFIRMATION_INVALID');
      expect(calls).toHaveLength(0);
      expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
    });

    it('a token for one model is refused after the owner changes the preferred model', async () => {
      const first = await send();
      const token = String(errorOf(first).details?.confirmation_token);
      await env.DB.prepare('DELETE FROM paid_policy').run();
      await seedPolicy({
        mode: 'ask',
        budget: 1_000_000,
        models: [PAID_2, PAID],
        prices: { prompt: 1_000_000, completion: 2_000_000 },
      });
      const r = await send({ ...first.body, paid_confirmation: token });
      expect(errorOf(r).code).toBe('PAID_CONFIRMATION_INVALID');
      expect(calls).toHaveLength(0);
    });
  });

  describe('auto-mode same-turn switch', () => {
    beforeEach(async () => {
      await seedKey();
      await seedPolicy({ mode: 'auto' });
    });

    it('switches once, visibly, after a free 429 before any output; both attempts are counted', async () => {
      respond = (body) =>
        body.model === 'openrouter/free'
          ? new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 })
          : answer(String(body.model), 0.002);
      const r = await send();
      expect(r.events.map((e) => e.event)).toEqual(['accepted', 'fallback', 'delta', 'delta', 'completed']);
      expect(r.events[1]?.data).toMatchObject({
        from_model: 'openrouter/free',
        to_model: PAID,
        estimate_micro_usd: ESTIMATE,
      });
      expect(calls.map((c) => c.body.model)).toEqual(['openrouter/free', PAID]);
      expect(calls[1]?.auth).toBe(`Bearer ${OWNER_PAID_KEY}`);
      expect(
        await scalar(
          "SELECT attempts FROM usage_buckets WHERE owner_id = ?1 AND provider_id = 'openrouter' AND kind = 'day'",
          OWNER,
        ),
      ).toBe(1);
      expect((await paidBuckets()).month).toMatchObject({
        reserved_micro_usd: 2000,
        recorded_micro_usd: 2000,
        calls: 1,
      });
      const turn = await env.DB.prepare('SELECT status, billing_mode, actual_model FROM turns').first();
      expect(turn).toEqual({ status: 'completed', billing_mode: 'paid', actual_model: PAID });
      expect(await scalar('SELECT lease_request_id FROM owners WHERE id = ?1', OWNER)).toBeNull();
    });

    it('switches on 402 and 503 too', async () => {
      for (const status of [402, 503]) {
        calls = [];
        respond = (body) =>
          body.model === 'openrouter/free'
            ? new Response(JSON.stringify({ error: { message: 'x' } }), { status })
            : answer(String(body.model));
        const r = await send();
        expect(r.events.map((e) => e.event)).toContain('fallback');
        expect(calls.map((c) => c.body.model)).toEqual(['openrouter/free', PAID]);
      }
    });

    it('never switches on a timeout, a partial stream or a generic error', async () => {
      // The partial stream ends with a rate-limit event, which starts cooling, so it runs last.
      const cases: (() => Response)[] = [
        () => new Response('', { status: 504 }),
        () => new Response(JSON.stringify({ error: { message: 'bad' } }), { status: 500 }),
        () =>
          sse([
            ev({ model: 'vendor/routed:free', choices: [{ delta: { content: 'আংশিক' } }] }),
            ev({ error: { code: 429, message: 'limit' } }),
          ]),
      ];
      for (const make of cases) {
        calls = [];
        respond = () => make();
        const r = await send();
        expect(r.events.map((e) => e.event)).not.toContain('fallback');
        expect(r.events.at(-1)?.event).toBe('error');
        expect(calls).toHaveLength(1);
      }
      expect(await paidBuckets()).toEqual({ month: undefined, day: undefined });
    });

    it('ask mode never switches inside a turn', async () => {
      await env.DB.prepare("UPDATE paid_policy SET mode = 'ask' WHERE owner_id = ?1").bind(OWNER).run();
      respond = (body) =>
        body.model === 'openrouter/free'
          ? new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 })
          : answer(String(body.model));
      const r = await send();
      expect(r.events.at(-1)?.data.code).toBe('PROVIDER_RATE_LIMIT');
      expect(calls).toHaveLength(1);
    });

    it('does not switch when another free provider is still available', async () => {
      testEnv = {
        ...testEnv,
        GEMINI_API_KEY: 'mock-gemini-key',
        GEMINI_FREE_MODELS: 'gemini-3.8-flash',
      } as unknown as typeof env;
      respond = () => new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 });
      const r = await send();
      expect(r.events.map((e) => e.event)).not.toContain('fallback');
      expect(calls).toHaveLength(1);
    });

    it('a free provider that just answered 429 is cooling, so the next turn goes straight to paid', async () => {
      respond = (body) =>
        body.model === 'openrouter/free'
          ? new Response(JSON.stringify({ error: { message: 'rate limited' } }), { status: 429 })
          : answer(String(body.model));
      await env.DB.prepare("UPDATE paid_policy SET mode = 'ask' WHERE owner_id = ?1").bind(OWNER).run();
      await send(); // free attempt fails with 429 (ask mode: no switch)
      await env.DB.prepare("UPDATE paid_policy SET mode = 'auto' WHERE owner_id = ?1").bind(OWNER).run();
      calls = [];
      const r = await send();
      expect(r.events[0]?.data).toMatchObject({ billing_mode: 'paid' });
      expect(calls.map((c) => c.body.model)).toEqual([PAID]);
    });
  });

  it('never exposes the owner key or token secrets in responses, events or logs', async () => {
    const logs: string[] = [];
    const spy = vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      logs.push(args.map(String).join(' '));
    });
    try {
      await seedKey();
      await seedPolicy({ mode: 'auto' });
      await exhaustFree();
      const r = await send();
      const policy = await (await call('GET', '/api/v1/admin/paid-policy')).text();
      const exported = await (await call('GET', '/api/v1/export')).text();
      for (const text of [r.text, policy, exported, ...logs]) {
        expect(text).not.toContain(OWNER_PAID_KEY);
        expect(text).not.toContain(KEK);
      }
      expect(exported).not.toMatch(/paid_policy|confirmation|approved_models/);
      expect(logs.some((l) => l.includes('"billing":"paid"'))).toBe(true);
    } finally {
      spy.mockRestore();
    }
  });
});
