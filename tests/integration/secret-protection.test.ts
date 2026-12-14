import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { secretTextHash } from '../../shared/router/secretGuard';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

/**
 * T128a — Chat secret protection on the server (docs/CHAT_SECRET_PROTECTION_DESIGN.md §4–§7).
 * Secret-shaped fixtures are assembled at run time from harmless pieces.
 */

const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const MEMBER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const MEMBER_SUB = 'secret-test-member-sub';
const CONV = '00000000-0000-4000-8000-0000000000e1';
const MCONV = '00000000-0000-4000-8000-0000000000e2';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const enc = new TextEncoder();

const x = (n: number, c = 'a') => c.repeat(n);
const KEY = `${'gs'}k_${x(44, 'Q')}`;
const CARD = `${'4111'} ${'1111'} ${'1111'} ${'1111'}`;
const PASSWORD = `password: ${'Dhaka'}2026!`;
const KEY_TAIL = x(44, 'Q');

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
let pending: Promise<unknown>[];
let calls: Request[];
let logs: string[];

const answer = () =>
  new Response(
    new ReadableStream({
      start(c) {
        c.enqueue(
          enc.encode(
            `data: ${JSON.stringify({ model: 'x/y:free', choices: [{ delta: { content: 'উত্তর' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
          ),
        );
        c.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );

function deps(): HandlerDeps {
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(async () => new Response(JSON.stringify(MODELS))),
    upstream: vi.fn(async (req: Request) => {
      calls.push(req);
      return answer();
    }),
    waitUntil: (p) => {
      pending.push(p);
    },
  };
}

async function send(body: Record<string, unknown>, who: 'owner' | 'member' = 'owner') {
  const h = new Headers({
    'cf-access-jwt-assertion':
      who === 'owner'
        ? await signer.sign({})
        : await signer.sign({ email: 'member@example.com' }, { subject: MEMBER_SUB }),
    origin: APP_ORIGIN,
    'content-type': 'application/json',
  });
  const conv = who === 'owner' ? CONV : MCONV;
  const res = await handleRequest(
    new Request(`${HOST}/api/v1/conversations/${conv}/turns`, {
      method: 'POST',
      headers: h,
      body: JSON.stringify(body),
    }),
    { ...env, OPENROUTER_API_KEY: 'mock-key-not-real' },
    deps(),
  );
  const text = await res.text();
  await Promise.all(pending);
  pending = [];
  return { status: res.status, text };
}

const scalar = async (sql: string, ...b: unknown[]) =>
  Object.values(
    (await env.DB.prepare(sql)
      .bind(...b)
      .first<Record<string, unknown>>()) ?? { v: null },
  )[0];

const revision = async (conv = CONV) =>
  (await scalar('SELECT revision FROM conversations WHERE id = ?1', conv)) as number;

function body(text: string, over: Record<string, unknown> = {}) {
  return {
    request_id: crypto.randomUUID(),
    text,
    model_id: 'openrouter/free',
    provider_id: 'openrouter',
    expected_revision: 0,
    ...over,
  };
}

function doc(text: string) {
  return {
    id: crypto.randomUUID(),
    kind: 'text',
    name: 'notes.txt',
    mime: 'text/plain',
    bytes: 100,
    sha256: 'a'.repeat(64),
    chars: Array.from(text).length,
    text,
  };
}

/** Rows that a refused turn must not have written. */
async function written() {
  return {
    turns: await scalar('SELECT count(*) FROM turns'),
    attachments: await scalar('SELECT count(*) FROM turn_attachments'),
    usage: await scalar('SELECT count(*) FROM usage_buckets'),
    account: await scalar('SELECT count(*) FROM account_usage_buckets'),
    lease: await scalar('SELECT count(*) FROM owners WHERE lease_request_id IS NOT NULL'),
    revision: await revision(),
  };
}
const NOTHING = { turns: 0, attachments: 0, usage: 0, account: 0, lease: 0, revision: 0 };

describe('Chat secret protection (T128a)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    calls = [];
    logs = [];
    vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
      logs.push(String(line));
    });
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare(
        `INSERT INTO owners (id, access_sub, email, display_name, role, daily_free_limit, created_at)
         VALUES (?1, ?2, 'member@example.com', 'সদস্য', 'member', 5, 1)`,
      ).bind(MEMBER, MEMBER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(MEMBER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
      ).bind(CONV, OWNER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
      ).bind(MCONV, MEMBER),
    ]);
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('Block: 422 SECRET_BLOCKED, nothing written, no quota, no provider call, no echo', async () => {
    const r = await send(body(`আমার key ${KEY} কাজ করছে না`));
    expect(r.status).toBe(422);
    const err = JSON.parse(r.text).error;
    expect(err).toMatchObject({ code: 'SECRET_BLOCKED', details: { kinds: ['api_key'], counts: [1] } });
    expect(r.text).not.toContain(KEY_TAIL);
    expect(await written()).toEqual(NOTHING);
    expect(calls).toHaveLength(0);
    const all = logs.join('\n');
    expect(all).not.toContain(KEY_TAIL);
    expect(all).toContain('"secrets":"api_key:1"');
  });

  it('Block cannot be overridden, even with a correct hash', async () => {
    const text = `${KEY} ${CARD}`;
    const r = await send(
      body(text, {
        secret_override: { kinds: ['card_number'], text_sha256: await secretTextHash(text, []) },
      }),
    );
    expect(JSON.parse(r.text).error.code).toBe('SECRET_BLOCKED');
    expect(await written()).toEqual(NOTHING);
  });

  it('Confirm: required without, refused with a wrong hash, accepted with the exact hash', async () => {
    const text = `এই কার্ড ${CARD} দিয়ে কি পেমেন্ট হবে?`;
    const none = await send(body(text));
    expect(none.status).toBe(422);
    expect(JSON.parse(none.text).error).toMatchObject({
      code: 'SECRET_CONFIRM_REQUIRED',
      details: { kinds: ['card_number'], counts: [1] },
    });
    expect(none.text).not.toContain('4111');
    const wrong = await send(
      body(text, { secret_override: { kinds: ['card_number'], text_sha256: x(64, '0') } }),
    );
    expect(JSON.parse(wrong.text).error.code).toBe('SECRET_CONFIRM_REQUIRED');
    const extraKind = await send(
      body(text, {
        secret_override: { kinds: ['card_number', 'password'], text_sha256: await secretTextHash(text, []) },
      }),
    );
    expect(JSON.parse(extraKind.text).error.code).toBe('SECRET_CONFIRM_REQUIRED');
    expect(await written()).toEqual(NOTHING);
    expect(calls).toHaveLength(0);

    const ok = await send(
      body(text, {
        secret_override: { kinds: ['card_number'], text_sha256: await secretTextHash(text, []) },
      }),
    );
    expect(ok.status).toBe(200);
    expect(ok.text).toContain('event: completed');
    expect(await scalar('SELECT secret_override FROM turns')).toBe('["card_number"]');
    expect(calls).toHaveLength(1);
    expect(logs.join('\n')).toContain('"code":"SECRET_OVERRIDE_ACCEPTED"');
    expect(logs.join('\n')).not.toContain('4111');
  });

  it('rejects a malformed override as VALIDATION', async () => {
    for (const bad of [
      { kinds: ['api_key'], text_sha256: x(64, '0') },
      { kinds: [], text_sha256: x(64, '0') },
      { kinds: ['card_number', 'card_number'], text_sha256: x(64, '0') },
      { kinds: ['card_number'], text_sha256: 'XYZ' },
      { kinds: ['card_number'], text_sha256: x(64, '0'), extra: 1 },
    ]) {
      const r = await send(body(`কার্ড ${CARD}`, { secret_override: bad }));
      expect(r.status, JSON.stringify(bad)).toBe(400);
    }
  });

  it('a secret inside an attachment text is refused the same way', async () => {
    const blocked = await send(body('এই file দেখুন', { attachments: [doc(`token=${KEY}`)] }));
    expect(JSON.parse(blocked.text).error.code).toBe('SECRET_BLOCKED');
    const confirm = await send(body('এই file দেখুন', { attachments: [doc(PASSWORD)] }));
    expect(JSON.parse(confirm.text).error).toMatchObject({
      code: 'SECRET_CONFIRM_REQUIRED',
      details: { kinds: ['password'] },
    });
    expect(await written()).toEqual(NOTHING);
    const a = doc(PASSWORD);
    const ok = await send(
      body('এই file দেখুন', {
        attachments: [a],
        secret_override: {
          kinds: ['password'],
          text_sha256: await secretTextHash('এই file দেখুন', [a.text]),
        },
      }),
    );
    expect(ok.status).toBe(200);
  });

  it('a retry is checked again; an accepted override still matches its own text', async () => {
    const text = `কার্ড ${CARD}`;
    const override = { kinds: ['card_number'], text_sha256: await secretTextHash(text, []) };
    expect((await send(body(text, { secret_override: override }))).status).toBe(200);
    const first = (await scalar('SELECT id FROM turns')) as string;
    const rev = await revision();
    const noOverride = await send(body(text, { retry_of: first, expected_revision: rev }));
    expect(JSON.parse(noOverride.text).error.code).toBe('SECRET_CONFIRM_REQUIRED');
    const retried = await send(
      body(text, { retry_of: first, expected_revision: rev, secret_override: override }),
    );
    expect(retried.status).toBe(200);
    expect(await scalar('SELECT count(*) FROM turns WHERE retry_of = ?1', first)).toBe(1);
  });

  it('history turns holding a key are never sent again; the answer says so', async () => {
    // A turn stored before T128a with a key in it, then an ordinary turn.
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                            requested_model, provider_id, status, created_at, finished_at)
         VALUES (?1, ?2, ?3, ?4, 1, ?5, 'ঠিক আছে', 'openrouter/free', 'openrouter', 'completed', 2, 3)`,
      ).bind(crypto.randomUUID(), crypto.randomUUID(), OWNER, CONV, `পুরনো key ${KEY}`),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                            requested_model, provider_id, status, created_at, finished_at)
         VALUES (?1, ?2, ?3, ?4, 2, 'সাধারণ প্রশ্ন', 'সাধারণ উত্তর', 'openrouter/free', 'openrouter', 'completed', 4, 5)`,
      ).bind(crypto.randomUUID(), crypto.randomUUID(), OWNER, CONV),
      env.DB.prepare('UPDATE conversations SET revision = 2 WHERE id = ?1').bind(CONV),
    ]);
    const r = await send(body('নতুন প্রশ্ন', { expected_revision: 2 }));
    expect(r.status).toBe(200);
    expect(r.text).toContain('"secret_history_omitted":1');
    const first = calls[0];
    if (!first) throw new Error('no provider call');
    const sent = await first.clone().text();
    expect(sent).not.toContain(KEY_TAIL);
    expect(sent).toContain('সাধারণ প্রশ্ন');
    expect(logs.join('\n')).toContain('"secret_history_omitted":1');
  });

  it('a member gets exactly the same protection', async () => {
    const r = await send(body(`key ${KEY}`), 'member');
    expect(r.status).toBe(422);
    expect(JSON.parse(r.text).error.code).toBe('SECRET_BLOCKED');
    const c = await send(body(`কার্ড ${CARD}`), 'member');
    expect(JSON.parse(c.text).error.code).toBe('SECRET_CONFIRM_REQUIRED');
    expect(await scalar('SELECT count(*) FROM turns')).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('migration 0023 accepts only a short JSON array', async () => {
    const insert = (v: unknown) =>
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                            requested_model, provider_id, status, created_at, finished_at, secret_override)
         VALUES (?1, ?2, ?3, ?4, (SELECT COALESCE(MAX(ordinal),0)+1 FROM turns), 'x', 'y', 'm', 'openrouter',
                 'completed', 1, 2, ?5)`,
      )
        .bind(crypto.randomUUID(), crypto.randomUUID(), OWNER, CONV, v)
        .run();
    await insert(null);
    await insert('["password"]');
    for (const bad of ['"card_number"', '{}', '[]', 'not json', `[${'"card_number",'.repeat(4)}"x"]`]) {
      await expect(insert(bad), bad).rejects.toThrow();
    }
  });
});
