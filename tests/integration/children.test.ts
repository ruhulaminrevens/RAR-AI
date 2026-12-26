/** T152 — site bots: POST /api/v1/children/ask, the owner's switches and shared notes. Synthetic keys, people and notes. */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChildAskResult, ChildListDto } from '../../shared/contracts/children';
import type { KnowledgeListDto } from '../../shared/contracts/knowledge';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { utcDayStart } from '../../worker/src/services/quota';
import { resetDb } from './helpers';
import {
  AUD,
  CHILD_AUD,
  CHILD_TOKEN_ID,
  MACHINE_AUD,
  machineJwt,
  makeSigner,
  OWNER_SUB,
  SERVICE_TOKEN_ID,
  type TestSigner,
} from './jwt';

const HOST = 'https://rar-ai.example.workers.dev';
const OWNER = '55555555-5555-4555-8555-555555555555';
const MEMBER = '66666666-6666-4666-8666-666666666666';
const MEMBER_SUB = 'member-sub';
const QUESTION = 'Demo Docs-এ lab report কোথায়?';

let signer: TestSigner;
let sent: { url: string; body: string; key: string | null }[] = [];
let reply: () => Response;
const logs: string[] = [];
const vars = {
  GROQ_API_KEY: 'synthetic-groq-key',
  GROQ_FREE_MODELS: 'openai/gpt-oss-120b',
} as Partial<typeof env>;

const answer = (text: string) =>
  new Response(
    `data: ${JSON.stringify({ model: 'openai/gpt-oss-120b', choices: [{ delta: { content: text }, finish_reason: null }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: {}, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    { headers: { 'content-type': 'text/event-stream' } },
  );

async function call(request: Request, over: Partial<typeof env> = {}) {
  const res = await handleRequest(
    request,
    { ...env, ...vars, ...over },
    {
      getKey: signer.getKey,
      registry: new ModelRegistry(() => Promise.reject(new Error('offline'))),
      upstream: async (req) => {
        sent.push({ url: req.url, body: await req.text(), key: req.headers.get('x-goog-api-key') });
        return reply();
      },
    },
  );
  const json = (await res.json()) as { data?: unknown; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

async function ask(
  body: unknown = { question: QUESTION, lang: 'bn' },
  opts: {
    jwt?: string | null;
    headers?: Record<string, string>;
    over?: Partial<typeof env>;
    path?: string;
  } = {},
) {
  const jwt =
    opts.jwt === undefined ? await machineJwt(signer, CHILD_TOKEN_ID, { audience: CHILD_AUD }) : opts.jwt;
  const r = await call(
    new Request(`${HOST}${opts.path ?? '/api/v1/children/ask'}`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        ...(jwt ? { 'cf-access-jwt-assertion': jwt } : {}),
        ...opts.headers,
      },
      body: JSON.stringify(body),
    }),
    opts.over,
  );
  return { ...r, data: r.data as ChildAskResult | undefined };
}

async function person(sub: string, method: string, path: string, body?: unknown) {
  const headers = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}, { subject: sub }) });
  if (method !== 'GET') {
    headers.set('origin', 'http://localhost:8787');
    headers.set('content-type', 'application/json');
  }
  return call(
    new Request(`${HOST}/api/v1${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
  );
}
async function finance() {
  const { children } = (await person(OWNER_SUB, 'GET', '/admin/children')).data as ChildListDto;
  const child = children.find((c) => c.id === 'finance');
  if (!child) throw new Error('finance is missing');
  return child;
}
const set = async (patch: object) =>
  person(OWNER_SUB, 'PATCH', '/admin/children/finance', {
    ...patch,
    expected_revision: (await finance()).revision,
  });
const count = async (sql: string) => (await env.DB.prepare(sql).first<{ n: number }>())?.n ?? 0;

async function note(sub: string, title: string, body: string, shared = false) {
  await person(sub, 'POST', '/knowledge', { notes: [{ title, body }] });
  if (!shared) return;
  const list = (await person(sub, 'GET', '/knowledge')).data as KnowledgeListDto;
  const id = list.notes.find((n) => n.title === title)?.id;
  expect((await person(sub, 'PATCH', `/knowledge/${id}`, { shared: true })).data).toEqual({ shared: true });
}

beforeAll(async () => {
  signer = await makeSigner();
});
beforeEach(async () => {
  sent = [];
  logs.length = 0;
  reply = () => answer('Lab Test Reports folder-এ।');
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => void logs.push(String(line)));
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, ?2, 'm@example.com', 'member', 1)",
    ).bind(MEMBER, MEMBER_SUB),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1), (?2, 1)').bind(OWNER, MEMBER),
  ]);
});

describe('who may ask (T152)', () => {
  it('refuses everything but the child application token, before the body is read', async () => {
    await set({ enabled: true });
    const cases: [string, string | null][] = [
      ['none', null],
      ['a person', await signer.sign({ email: 'o@example.com' })],
      [
        'a person on the child audience',
        await signer.sign({ email: 'o@example.com' }, { audience: CHILD_AUD }),
      ],
      ['the companion token', await machineJwt(signer, SERVICE_TOKEN_ID)],
      [
        'the companion token on the child audience',
        await machineJwt(signer, SERVICE_TOKEN_ID, { audience: CHILD_AUD }),
      ],
      [
        'the child token on the companion audience',
        await machineJwt(signer, CHILD_TOKEN_ID, { audience: MACHINE_AUD }),
      ],
      ['the child token on the human audience', await machineJwt(signer, CHILD_TOKEN_ID, { audience: AUD })],
      ['expired', await machineJwt(signer, CHILD_TOKEN_ID, { audience: CHILD_AUD, expiresIn: -60 })],
    ];
    for (const [name, jwt] of cases) {
      const r = await ask('not even an object', { jwt });
      expect([name, r.status, r.code]).toEqual([name, 401, 'AUTH_REQUIRED']);
    }
    expect(sent).toEqual([]);
  });

  it('is closed when its configuration is missing, shared with another application or malformed', async () => {
    for (const over of [
      { ACCESS_CHILD_AUD: '' },
      { CHILD_SERVICE_TOKENS: '' },
      { CHILD_SERVICE_TOKENS: `unknown=${CHILD_TOKEN_ID}` },
      { CHILD_SERVICE_TOKENS: `finance=${CHILD_TOKEN_ID},smartdocs=${CHILD_TOKEN_ID}` },
      { CHILD_SERVICE_TOKENS: `finance=${CHILD_TOKEN_ID}=x` },
      { ACCESS_MACHINE_AUD: CHILD_AUD },
    ] as Partial<typeof env>[])
      expect((await ask(undefined, { over })).code).toBe('AUTH_REQUIRED');
  });

  it('a child token opens no other route, and a browser cannot use this one', async () => {
    const jwt = await machineJwt(signer, CHILD_TOKEN_ID, { audience: CHILD_AUD });
    for (const path of ['/api/v1/knowledge', '/api/v1/device/heartbeat', '/api/v1/admin/children/finance'])
      expect((await ask({}, { jwt, path })).status).toBe(401);
    expect((await ask({}, { path: '/api/v1/children/other' })).status).toBe(404);
    expect((await ask(undefined, { headers: { origin: 'https://app.example.com' } })).code).toBe('FORBIDDEN');
  });
});

describe('answers (T152)', () => {
  beforeEach(async () => {
    await note(OWNER_SUB, 'Demo Docs rules', 'Lab report: Demo Ltd → Lab Test Reports.', true);
    await note(OWNER_SUB, 'Demo Docs private', 'lab report secret plan');
    await note(MEMBER_SUB, 'Demo Docs member', 'lab report member text');
  });

  it('is off until the owner switches it on', async () => {
    expect(await finance()).toEqual({
      id: 'finance',
      name: 'NABIAD Finance Suite',
      connected: true,
      enabled: false,
      daily_limit: 30,
      used_today: 0,
      revision: 0,
    });
    expect((await ask()).code).toBe('FORBIDDEN');
    expect(sent).toEqual([]);
  });

  it('answers from shared notes only, stores nothing but counts and frees the lease', async () => {
    await set({ enabled: true });
    const r = await ask();
    expect(r.data).toEqual({
      answer: 'Lab Test Reports folder-এ।',
      notes: ['Demo Docs rules'],
      model: 'openai/gpt-oss-120b',
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.body).toContain('Demo Ltd → Lab Test Reports');
    expect(sent[0]?.body).not.toMatch(/secret plan|member text/);
    expect((await finance()).used_today).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM turns')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM owners WHERE lease_request_id IS NOT NULL')).toBe(0);
    expect(
      await count("SELECT attempts AS n FROM usage_buckets WHERE provider_id = 'groq' AND kind = 'day'"),
    ).toBe(1);
    expect(logs.join('\n')).not.toMatch(/lab report|Lab Test|Demo/i);
    expect(logs.some((l) => l.includes('"role":"child"') && l.includes('/api/v1/children/ask'))).toBe(true);
  });

  it('asks no AI when no shared note matches', async () => {
    await set({ enabled: true });
    expect((await ask({ question: 'zebra crossing?', lang: 'en' })).data).toEqual({
      answer: null,
      notes: [],
      model: null,
    });
    expect((await finance()).used_today).toBe(0);
    expect(sent).toEqual([]);
  });

  it('keeps money, contacts and secrets out, whatever the child checked', async () => {
    await set({ enabled: true });
    for (const question of [
      'lab report-এর ৫০০ টাকা কে দেবে?',
      'lab report 01712-345678',
      `lab report ${['sk', 'or', 'v1', '0123456789abcdef'.repeat(4)].join('-')}`,
    ])
      expect((await ask({ question, lang: 'bn' })).code).toBe('P3_BLOCKED');
    expect(sent).toEqual([]);
  });

  it('refuses malformed questions', async () => {
    await set({ enabled: true });
    for (const body of [
      {},
      { question: '', lang: 'bn' },
      { question: 'x'.repeat(501), lang: 'bn' },
      { question: QUESTION, lang: 'fr' },
      { question: QUESTION, lang: 'bn', user: 'Demo Person' },
    ])
      expect((await ask(body)).code).toBe('VALIDATION');
  });

  it('stops at the daily limit and starts again the next day', async () => {
    await set({ enabled: true, daily_limit: 1 });
    expect((await ask()).status).toBe(200);
    expect((await ask()).code).toBe('LOCAL_QUOTA');
    expect(sent).toHaveLength(1);
    await env.DB.prepare('UPDATE child_usage SET day = day - 86400000').run();
    expect((await ask()).status).toBe(200);
  });

  it('never passes the limit when questions arrive together', async () => {
    await set({ enabled: true, daily_limit: 2 });
    const all = await Promise.all(Array.from({ length: 6 }, () => ask()));
    expect(sent.length).toBe(all.filter((r) => r.status === 200).length);
    expect(sent.length).toBeLessThanOrEqual(2);
    expect((await finance()).used_today).toBe(sent.length);
    expect(all.every((r) => r.status === 200 || ['BUSY', 'LOCAL_QUOTA'].includes(r.code ?? ''))).toBe(true);
  });

  it("waits its turn behind the owner's own chat", async () => {
    await set({ enabled: true });
    await env.DB.prepare(
      "UPDATE owners SET lease_request_id = '77777777-7777-4777-8777-777777777777', lease_expires_at = ?1 WHERE id = ?2",
    )
      .bind(Date.now() + 60_000, OWNER)
      .run();
    expect((await ask()).code).toBe('BUSY');
    expect((await finance()).used_today).toBe(0);
    expect(
      await count(
        "SELECT COUNT(*) AS n FROM owners WHERE lease_request_id = '77777777-7777-4777-8777-777777777777'",
      ),
    ).toBe(1);
  });

  it('reports a provider failure once, without trying another model, and frees the lease', async () => {
    await set({ enabled: true });
    reply = () => new Response('{"error":{"message":"private upstream text"}}', { status: 429 });
    const r = await ask();
    expect([r.status, r.code]).toEqual([429, 'PROVIDER_RATE_LIMIT']);
    expect(sent).toHaveLength(1);
    expect(await count('SELECT COUNT(*) AS n FROM owners WHERE lease_request_id IS NOT NULL')).toBe(0);
  });

  it('removes counts older than 30 days', async () => {
    await set({ enabled: true });
    await env.DB.prepare("INSERT INTO child_usage (child_id, day, attempts) VALUES ('finance', ?1, 5)")
      .bind(utcDayStart(Date.now()) - 31 * 86_400_000)
      .run();
    await ask();
    expect(await count('SELECT COUNT(*) AS n FROM child_usage')).toBe(1);
  });
});

describe('switches (T152)', () => {
  it('only the owner sees and changes them, or shares a note', async () => {
    expect((await person(MEMBER_SUB, 'GET', '/admin/children')).code).toBe('FORBIDDEN');
    expect(
      (await person(MEMBER_SUB, 'PATCH', '/admin/children/finance', { enabled: true, expected_revision: 0 }))
        .code,
    ).toBe('FORBIDDEN');
    await note(MEMBER_SUB, 'Mine', 'text');
    const id = ((await person(MEMBER_SUB, 'GET', '/knowledge')).data as KnowledgeListDto).notes[0]?.id;
    expect((await person(MEMBER_SUB, 'PATCH', `/knowledge/${id}`, { shared: true })).code).toBe('FORBIDDEN');
    expect((await person(OWNER_SUB, 'PATCH', `/knowledge/${id}`, { shared: true })).code).toBe('NOT_FOUND');
  });

  it('keeps one change at a time and refuses bad values', async () => {
    const patch = (body: object, id = 'finance') => person(OWNER_SUB, 'PATCH', `/admin/children/${id}`, body);
    expect((await patch({ enabled: true, expected_revision: 3 })).code).toBe('REVISION_CONFLICT');
    expect((await patch({ enabled: true, expected_revision: 0 })).status).toBe(200);
    expect((await patch({ enabled: false, expected_revision: 0 })).code).toBe('REVISION_CONFLICT');
    expect(await finance()).toMatchObject({ enabled: true, daily_limit: 30, revision: 1 });
    expect((await patch({ daily_limit: 50, expected_revision: 1 })).status).toBe(200);
    expect(await finance()).toMatchObject({ enabled: true, daily_limit: 50, revision: 2 });
    for (const bad of [
      {},
      { daily_limit: 0 },
      { daily_limit: 201 },
      { daily_limit: 1.5 },
      { enabled: 1 },
      { x: 1 },
    ])
      expect((await patch({ ...bad, expected_revision: 2 })).code).toBe('VALIDATION');
    expect((await patch({ enabled: true, expected_revision: 0 }, 'other')).code).toBe('NOT_FOUND');
  });

  it('a note stays shared when its text is replaced, and a new one starts private', async () => {
    await note(OWNER_SUB, 'Rules', 'one', true);
    await note(OWNER_SUB, 'Rules', 'two');
    await note(OWNER_SUB, 'Other', 'x');
    const { notes } = (await person(OWNER_SUB, 'GET', '/knowledge')).data as KnowledgeListDto;
    expect(notes.map((n) => [n.title, n.body, n.shared])).toEqual([
      ['Other', 'x', false],
      ['Rules', 'two', true],
    ]);
    const list = (await person(OWNER_SUB, 'GET', '/admin/children')).data as ChildListDto;
    expect(list.shared_notes).toBe(1);
    expect(list.children.map((c) => [c.id, c.connected])).toEqual([
      ['finance', true],
      ['nabiad-staff', false],
      ['smartdocs', false],
      ['nabiad-shop', false],
    ]);
  });
});

describe('the paid child model with facts and the conversation (T163, ADR18)', () => {
  const today = new Date().toISOString().slice(0, 10);
  const paid = {
    GEMINI_API_KEY: 'synthetic-free-gemini-key',
    GEMINI_CHILD_API_KEY: 'synthetic-child-gemini-key',
    CHILD_AI_MODEL: 'gemini-3.1-flash-lite',
    CHILD_AI_PRICE: `0.25/1.50@${today}`,
    CHILD_AI_MONTHLY_USD: '5',
    CHILD_AI_DATA_POLICY: 'gemini@2026-03-23',
  } as Partial<typeof env>;
  const shopTokens = { CHILD_SERVICE_TOKENS: `nabiad-shop=${CHILD_TOKEN_ID}` } as Partial<typeof env>;
  const gemini = (text: string, tokens = { input: 1200, output: 80 }) =>
    new Response(
      `data: ${JSON.stringify({
        candidates: [{ content: { role: 'model', parts: [{ text }] }, finishReason: 'STOP' }],
        usageMetadata: { promptTokenCount: tokens.input, candidatesTokenCount: tokens.output },
        modelVersion: 'gemini-3.1-flash-lite',
      })}\r\n\r\n`,
      { headers: { 'content-type': 'text/event-stream' } },
    );
  const SHOP_ASK = {
    question: 'এইটার মধ্যে কোনটা বেস্ট হবে?',
    lang: 'bn',
    turns: [
      { who: 'user', text: 'আমি long lasting fresh type কিছু perfume খুঁজছি' },
      { who: 'bot', text: 'এগুলো দেখুন: Demo Breeze EDP, Demo Ocean EDT' },
    ],
    facts: [
      {
        id: 103,
        text: 'Demo Breeze Eau de Parfum 100ml | ৳1,590 (was ৳1,990) | in stock | fresh bergamot, lasts all day',
      },
      { id: 101, text: 'Demo Ocean EDT 100ml For Men | ৳1,250 | in stock | fresh aquatic, citrus' },
    ],
  };
  async function enable(id: string, patch: object = { enabled: true }) {
    const { children } = (await person(OWNER_SUB, 'GET', '/admin/children')).data as ChildListDto;
    const child = children.find((c) => c.id === id);
    if (!child) throw new Error(`${id} is missing`);
    return person(OWNER_SUB, 'PATCH', `/admin/children/${id}`, {
      ...patch,
      expected_revision: child.revision,
    });
  }
  const spend = () => count('SELECT COALESCE(SUM(reserved_micro_usd), 0) AS n FROM child_spend');

  beforeEach(() => {
    reply = () =>
      gemini(
        '{"text": "Demo Breeze EDP নিন, কারণ এটা fresh আর EDP বলে বেশিক্ষণ থাকে।", "picks": [103, 999, 103]}',
      );
  });

  it('a shop question goes with its facts and conversation to the paid key, never the free one', async () => {
    await enable('nabiad-shop');
    const r = await ask(SHOP_ASK, { over: { ...shopTokens, ...paid } });
    expect(r.data).toEqual({
      answer: 'Demo Breeze EDP নিন, কারণ এটা fresh আর EDP বলে বেশিক্ষণ থাকে।',
      notes: [],
      model: 'gemini-3.1-flash-lite',
      picks: [103],
    });
    expect(sent).toHaveLength(1);
    expect(sent[0]?.url).toContain('generativelanguage.googleapis.com');
    expect(sent[0]?.url).toContain('gemini-3.1-flash-lite');
    expect(sent[0]?.key).toBe('synthetic-child-gemini-key');
    expect(sent[0]?.body).toContain('[103] Demo Breeze Eau de Parfum');
    expect(sent[0]?.body).toContain('long lasting fresh');
    expect(sent[0]?.body).toContain('never talk about costs, profit');
    // 1,200 input and 80 output tokens at 0.25 and 1.50 USD per million: 300 + 120 micro-USD.
    expect(await spend()).toBe(420);
    expect(await count('SELECT COUNT(*) AS n FROM turns')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM owners WHERE lease_request_id IS NOT NULL')).toBe(0);
    expect(await count("SELECT COUNT(*) AS n FROM usage_buckets WHERE provider_id = 'gemini'")).toBe(0);
    expect(logs.join('\n')).not.toMatch(/Breeze|perfume|বেস্ট/);
    expect(logs.some((l) => l.includes('"billing":"paid"'))).toBe(true);
  });

  it('without the paid model, or with the free key in its place, a shop question asks no AI', async () => {
    await enable('nabiad-shop');
    for (const over of [
      {},
      { ...paid, GEMINI_CHILD_API_KEY: 'synthetic-free-gemini-key' },
      { ...paid, CHILD_AI_PRICE: '0.25/1.50@2026-01-01' },
      { ...paid, CHILD_AI_DATA_POLICY: '' },
      { ...paid, CHILD_AI_MONTHLY_USD: '500' },
    ])
      expect((await ask(SHOP_ASK, { over: { ...shopTokens, ...over } })).data).toEqual({
        answer: null,
        notes: [],
        model: null,
      });
    expect(sent).toEqual([]);
  });

  it("keeps a customer's phone number, email address and any secret in the shop", async () => {
    await enable('nabiad-shop');
    for (const body of [
      { ...SHOP_ASK, question: 'আমার নম্বর 01712-345678, এটা পাঠান' },
      { ...SHOP_ASK, turns: [{ who: 'user', text: 'mail me at demo@example.com' }] },
      {
        ...SHOP_ASK,
        facts: [{ id: 1, text: `key ${['sk', 'or', 'v1', '0123456789abcdef'.repeat(4)].join('-')}` }],
      },
    ])
      expect((await ask(body, { over: { ...shopTokens, ...paid } })).code).toBe('P3_BLOCKED');
    // A price in a customer's question is not private.
    expect(
      (
        await ask(
          { ...SHOP_ASK, question: '1500 টাকার মধ্যে কোনটা ভালো?' },
          { over: { ...shopTokens, ...paid } },
        )
      ).status,
    ).toBe(200);
    expect(sent).toHaveLength(1);
  });

  it("stops at the owner's monthly cap before sending anything", async () => {
    await enable('nabiad-shop');
    const r = await ask(SHOP_ASK, { over: { ...shopTokens, ...paid, CHILD_AI_MONTHLY_USD: '0.001' } });
    expect(r.code).toBe('LOCAL_QUOTA');
    expect(sent).toEqual([]);
    expect(await spend()).toBe(0);
  });

  it('keeps the worst-case reservation when the provider reports no tokens', async () => {
    await enable('nabiad-shop');
    reply = () =>
      new Response(
        `data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [{ text: '{"text":"ঠিক আছে","picks":[]}' }] }, finishReason: 'STOP' }] })}\r\n\r\n`,
        { headers: { 'content-type': 'text/event-stream' } },
      );
    expect((await ask(SHOP_ASK, { over: { ...shopTokens, ...paid } })).data?.picks).toEqual([]);
    expect(await spend()).toBeGreaterThan(420);
  });

  it('a staff child may send business figures to the paid model, never to a free one', async () => {
    await enable('finance');
    const body = {
      question: 'আজকের collection কত?',
      lang: 'bn',
      role: 'admin',
      facts: [{ text: "Today's collection: ৳25,000 from 3 parties" }],
    };
    expect((await ask(body, { over: paid })).status).toBe(200);
    expect(sent[0]?.key).toBe('synthetic-child-gemini-key');
    expect(sent[0]?.body).toContain('৳25,000');
    sent = [];
    // Without the paid model the facts are dropped: the free path sends the question alone, with notes only.
    expect((await ask(body)).data).toEqual({ answer: null, notes: [], model: null });
    expect(sent).toEqual([]);
    await note(OWNER_SUB, 'Collection rules', 'collection report: Reports → Collection.', true);
    reply = () => answer('Reports → Collection।');
    expect((await ask({ ...body, question: 'collection report কোথায়?' })).status).toBe(200);
    expect(sent[0]?.body).not.toContain('25,000');
  });

  it('refuses malformed facts and conversation lines', async () => {
    await enable('nabiad-shop');
    for (const extra of [
      { role: 'owner' },
      { turns: Array.from({ length: 7 }, () => ({ who: 'user', text: 'x' })) },
      { turns: [{ who: 'system', text: 'x' }] },
      { facts: Array.from({ length: 21 }, (_, i) => ({ id: i, text: 'x' })) },
      { facts: [{ id: -1, text: 'x' }] },
      { facts: [{ text: 'x'.repeat(401) }] },
      { facts: Array.from({ length: 20 }, () => ({ text: 'x'.repeat(400) })) },
    ])
      expect((await ask({ ...SHOP_ASK, ...extra }, { over: { ...shopTokens, ...paid } })).code).toBe(
        'VALIDATION',
      );
    expect(sent).toEqual([]);
  });
});
