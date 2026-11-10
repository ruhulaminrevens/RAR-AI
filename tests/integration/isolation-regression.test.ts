/**
 * T92 — multi-person isolation and privacy regression (docs/04_TRD.md ADR11,
 * R33/R34, N01/N05). Three signed-in people (owner and two members) each own a
 * conversation with a completed answer and a file, memory notes, a profile and
 * changed settings. Every other person's ID is probed on every endpoint; forged
 * and unlisted identities are tried; export/import are checked for confinement;
 * and the Worker's own log lines are checked for emails, names and content.
 * Synthetic people and text only; providers are mocked.
 */
import { env } from 'cloudflare:workers';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, signWith, type TestSigner } from './jwt';

const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const enc = new TextEncoder();

interface Person {
  key: 'owner' | 'b' | 'c';
  id: string;
  sub: string;
  email: string;
  name: string;
  role: 'owner' | 'member';
  conv: string;
  turn: string;
  requestId: string;
  note: string;
  /** Unique strings that must never appear in another person's responses or in logs. */
  secret: { title: string; prompt: string; answer: string; file: string; note: string; profile: string };
}

function person(key: Person['key'], role: Person['role'], sub: string, email: string, name: string): Person {
  return {
    key,
    id: crypto.randomUUID(),
    sub,
    email,
    name,
    role,
    conv: crypto.randomUUID(),
    turn: crypto.randomUUID(),
    requestId: crypto.randomUUID(),
    note: crypto.randomUUID(),
    secret: {
      title: `গোপন-শিরোনাম-${key}-${crypto.randomUUID().slice(0, 8)}`,
      prompt: `গোপন-প্রশ্ন-${key}-${crypto.randomUUID().slice(0, 8)}`,
      answer: `গোপন-উত্তর-${key}-${crypto.randomUUID().slice(0, 8)}`,
      file: `গোপন-file-${key}-${crypto.randomUUID().slice(0, 8)}`,
      note: `গোপন-স্মৃতি-${key}-${crypto.randomUUID().slice(0, 8)}`,
      profile: `গোপন-profile-${key}-${crypto.randomUUID().slice(0, 8)}`,
    },
  };
}

let signer: TestSigner;
let people: Person[];
let upstreamCalls: number;
let lastBody: { messages: { role: string; content: string }[] } | null = null;
let pending: Promise<unknown>[];

function deps(): HandlerDeps {
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'openrouter/free',
                name: 'Free Models Router',
                architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                pricing: { prompt: '0', completion: '0' },
              },
            ],
          }),
        ),
    ),
    upstream: vi.fn(async (req: Request) => {
      upstreamCalls += 1;
      lastBody = (await req.clone().json()) as { messages: { role: string; content: string }[] };
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              enc.encode(
                `data: ${JSON.stringify({ model: 'x/y', choices: [{ delta: { content: 'নতুন উত্তর' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
              ),
            );
            c.close();
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }),
    waitUntil: (p) => {
      pending.push(p);
    },
  };
}

async function call(
  who: { sub: string; email?: string | null } | null,
  method: string,
  path: string,
  body?: unknown,
  extraHeaders: Record<string, string> = {},
) {
  const h = new Headers(extraHeaders);
  if (who) {
    const claims: Record<string, unknown> = {};
    if (who.email) claims.email = who.email;
    h.set('cf-access-jwt-assertion', await signer.sign(claims, { subject: who.sub }));
  }
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  const res = await handleRequest(
    new Request(`${HOST}${path}`, init),
    { ...env, OPENROUTER_API_KEY: 'mock-key' },
    deps(),
  );
  const text = await res.text();
  return { status: res.status, text };
}

const as = (p: Person) => ({ sub: p.sub, email: p.email });

/** Every row owned by a person, in a stable order: proves "nothing written". */
async function ownedRows(p: Person): Promise<string> {
  const tables: [string, string][] = [
    [
      'owners',
      'SELECT id, access_sub, email, display_name, role, status, daily_free_limit, revision FROM owners WHERE id = ?1',
    ],
    ['settings', 'SELECT * FROM settings WHERE owner_id = ?1'],
    ['conversations', 'SELECT * FROM conversations WHERE owner_id = ?1 ORDER BY id'],
    ['turns', 'SELECT * FROM turns WHERE owner_id = ?1 ORDER BY id'],
    ['memories', 'SELECT * FROM memories WHERE owner_id = ?1 ORDER BY id'],
    ['turn_attachments', 'SELECT * FROM turn_attachments WHERE owner_id = ?1 ORDER BY id'],
    [
      'usage_buckets',
      'SELECT * FROM usage_buckets WHERE owner_id = ?1 ORDER BY provider_id, kind, bucket_start',
    ],
  ];
  const res = await env.DB.batch(tables.map(([, sql]) => env.DB.prepare(sql).bind(p.id)));
  return JSON.stringify(res.map((r) => r.results));
}

async function seed() {
  await resetDb(env.DB);
  const owner = person('owner', 'owner', OWNER_SUB, 'owner.iso@example.com', 'মালিক');
  const b = person('b', 'member', 'iso-sub-b', 'member.b@example.com', 'বি-সদস্য');
  const c = person('c', 'member', 'iso-sub-c', 'member.c@example.com', 'সি-সদস্য');
  people = [owner, b, c];
  const stmts: D1PreparedStatement[] = [];
  for (const p of people) {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO owners (id, access_sub, email, display_name, role, daily_free_limit, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1)`,
      ).bind(p.id, p.sub, p.email, p.name, p.role, p.role === 'member' ? 5 : 0),
      env.DB.prepare(
        "INSERT INTO settings (owner_id, theme, locale, revision, updated_at) VALUES (?1, 'dark', 'en', 1, 1)",
      ).bind(p.id),
      env.DB.prepare(
        'INSERT INTO conversations (id, owner_id, title, revision, created_at, updated_at) VALUES (?1, ?2, ?3, 2, 1, 2)',
      ).bind(p.conv, p.id, p.secret.title),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                            requested_model, actual_model, status, created_at, finished_at)
         VALUES (?1, ?2, ?3, ?4, 1, ?5, ?6, 'openrouter/free', 'x/y', 'completed', 1, 2)`,
      ).bind(p.turn, p.requestId, p.id, p.conv, p.secret.prompt, p.secret.answer),
      env.DB.prepare(
        `INSERT INTO turn_attachments (id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored)
         VALUES (?1, ?2, ?3, 0, 'text', 'নোট.txt', 'text/plain', ?4, ?5, ?4, ?6, 1)`,
      ).bind(crypto.randomUUID(), p.turn, p.id, p.secret.file.length, 'c'.repeat(64), p.secret.file),
      env.DB.prepare(
        "INSERT INTO memories (id, owner_id, kind, text, created_at, updated_at) VALUES (?1, ?2, 'note', ?3, 1, 1)",
      ).bind(p.note, p.id, p.secret.note),
      env.DB.prepare(
        "INSERT INTO memories (id, owner_id, kind, text, created_at, updated_at) VALUES (?1, ?2, 'profile', ?3, 1, 1)",
      ).bind(crypto.randomUUID(), p.id, p.secret.profile),
    );
  }
  await env.DB.batch(stmts);
}

const strip = (text: string) => text.replace(/"request_id":"[^"]+"/g, '');

function secretsOf(p: Person): string[] {
  return [...Object.values(p.secret), p.email, p.name, p.conv, p.turn, p.note, p.id, p.sub, p.requestId];
}

beforeAll(async () => {
  signer = await makeSigner();
});

beforeEach(async () => {
  upstreamCalls = 0;
  pending = [];
  await seed();
});

describe('cross-person matrix: every endpoint × every ID type (T92)', () => {
  it('answers another person’s conversation, turn and memory IDs exactly like random IDs and writes nothing', async () => {
    const probes = (v: Person): [string, string, unknown?][] => [
      ['GET', `/api/v1/conversations/${v.conv}`],
      ['GET', `/api/v1/conversations/${v.conv}?before=5&limit=10`],
      ['PATCH', `/api/v1/conversations/${v.conv}`, { title: 'দখল', expected_revision: 2 }],
      ['DELETE', `/api/v1/conversations/${v.conv}`, { expected_revision: 2 }],
      [
        'POST',
        `/api/v1/conversations/${v.conv}/turns`,
        { request_id: crypto.randomUUID(), text: 'দখল', model_id: 'openrouter/free', expected_revision: 2 },
      ],
      [
        'POST',
        `/api/v1/conversations/${v.conv}/turns`,
        {
          request_id: crypto.randomUUID(),
          text: 'আবার',
          model_id: 'openrouter/free',
          expected_revision: 2,
          retry_of: v.turn,
        },
      ],
      ['GET', `/api/v1/turns/${v.turn}`],
      ['POST', `/api/v1/turns/${v.turn}/cancel`, {}],
      ['PATCH', `/api/v1/memories/${v.note}`, { text: 'দখল', expected_revision: 0 }],
      ['DELETE', `/api/v1/memories/${v.note}`, { expected_revision: 0 }],
    ];
    const before = await Promise.all(people.map(ownedRows));
    let checked = 0;
    for (const attacker of people) {
      for (const victim of people.filter((p) => p !== attacker)) {
        for (const [method, path, body] of probes(victim)) {
          const theirs = await call(as(attacker), method, path, body);
          const random = await call(
            as(attacker),
            method,
            path.replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/, crypto.randomUUID()),
            body,
          );
          expect([attacker.key, victim.key, method, path, theirs.status]).toEqual([
            attacker.key,
            victim.key,
            method,
            path,
            404,
          ]);
          expect(strip(theirs.text)).toBe(strip(random.text));
          for (const s of secretsOf(victim)) expect(theirs.text).not.toContain(s);
          checked += 1;
        }
      }
    }
    expect(checked).toBe(3 * 2 * 10);
    expect(await Promise.all(people.map(ownedRows))).toEqual(before);
    expect(upstreamCalls).toBe(0);
  });

  it('a retry_of pointing at another person’s turn inside one’s own conversation is refused without a write', async () => {
    const [owner, b] = people as [Person, Person];
    const before = await ownedRows(b);
    const res = await call(as(b), 'POST', `/api/v1/conversations/${b.conv}/turns`, {
      request_id: crypto.randomUUID(),
      text: 'আবার',
      model_id: 'openrouter/free',
      expected_revision: 2,
      retry_of: owner.turn,
    });
    expect(res.status).toBe(400);
    expect(await ownedRows(b)).toBe(before);
    expect(upstreamCalls).toBe(0);
  });

  it('reusing another person’s IDs on create (conversation, memory, request_id) never reads or overwrites their data', async () => {
    const [owner, b] = people as [Person, Person];
    const before = await Promise.all(people.map(ownedRows));
    const conv = await call(as(b), 'POST', '/api/v1/conversations', { id: owner.conv, title: 'দখল' });
    const note = await call(as(b), 'POST', '/api/v1/memories', { id: owner.note, text: 'দখল' });
    const turn = await call(as(b), 'POST', `/api/v1/conversations/${b.conv}/turns`, {
      request_id: owner.requestId,
      text: owner.secret.prompt,
      model_id: 'openrouter/free',
      expected_revision: 2,
    });
    // The IDs are random 128-bit values the person never sees; the refusal carries no content.
    for (const r of [conv, note, turn]) {
      expect([r.status, JSON.parse(r.text).error.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
      for (const s of secretsOf(owner)) expect(r.text).not.toContain(s);
    }
    expect(await Promise.all(people.map(ownedRows))).toEqual(before);
    expect(upstreamCalls).toBe(0);
  });

  it('lists, search, memory, settings, usage and export show only the signed-in person’s own data', async () => {
    for (const viewer of people) {
      const others = people.filter((p) => p !== viewer);
      const reads = await Promise.all([
        call(as(viewer), 'GET', '/api/v1/conversations'),
        ...others.map((o) =>
          call(
            as(viewer),
            'GET',
            `/api/v1/conversations?q=${encodeURIComponent(o.secret.title.slice(0, 20))}`,
          ),
        ),
        call(as(viewer), 'GET', '/api/v1/memories'),
        call(as(viewer), 'GET', '/api/v1/settings'),
        call(as(viewer), 'GET', '/api/v1/usage'),
        call(as(viewer), 'GET', '/api/v1/export'),
        call(as(viewer), 'GET', '/api/v1/me'),
      ]);
      for (const r of reads) expect(r.status).toBe(200);
      const all = reads.map((r) => r.text).join('\n');
      for (const o of others) for (const s of secretsOf(o)) expect(all).not.toContain(s);
      const exported = reads[reads.length - 2]?.text ?? '';
      expect(exported).toContain(viewer.secret.answer);
      expect(exported).toContain(viewer.secret.file);
      // /me never returns an email, sub or internal ID, not even one's own.
      const me = reads[reads.length - 1]?.text ?? '';
      for (const s of [viewer.email, viewer.sub, viewer.id]) expect(me).not.toContain(s);
    }
  });

  it('import lands only in the importing person’s account and accepts no ownership fields', async () => {
    const [owner, b, c] = people as [Person, Person, Person];
    const backup = JSON.parse((await call(as(owner), 'GET', '/api/v1/export')).text) as {
      conversations: Record<string, unknown>[];
    };
    const beforeOwner = await ownedRows(owner);
    const beforeC = await ownedRows(c);
    const forged = structuredClone(backup);
    (forged.conversations[0] as Record<string, unknown>).owner_id = owner.id;
    expect((await call(as(b), 'POST', '/api/v1/import', forged)).status).toBe(400);
    const ok = await call(as(b), 'POST', '/api/v1/import', backup);
    expect(ok.status).toBe(200);
    expect(await ownedRows(owner)).toBe(beforeOwner);
    expect(await ownedRows(c)).toBe(beforeC);
    const bConvs = await env.DB.prepare('SELECT id FROM conversations WHERE owner_id = ?1').bind(b.id).all<{
      id: string;
    }>();
    expect(bConvs.results.map((r) => r.id)).not.toContain(owner.conv);
    expect(bConvs.results).toHaveLength(2);
    // The owner's conversation ID stays unreachable for the importer.
    expect((await call(as(b), 'GET', `/api/v1/conversations/${owner.conv}`)).status).toBe(404);
  });

  it('the assistant is told true app facts; owner-only areas are named only to the owner (T82b)', async () => {
    const [owner, b] = people as [Person, Person];
    const systemFor = async (p: Person) => {
      lastBody = null;
      const r = await call(as(p), 'POST', `/api/v1/conversations/${p.conv}/turns`, {
        request_id: crypto.randomUUID(),
        text: 'RAR-AI কী কী পারে?',
        model_id: 'openrouter/free',
        expected_revision: 2,
      });
      expect(r.status).toBe(200);
      await Promise.all(pending);
      return (
        (lastBody as { messages: { role: string; content: string }[] } | null)?.messages[0]?.content ?? ''
      );
    };
    const ownerSystem = await systemFor(owner);
    const memberSystem = await systemFor(b);
    for (const s of [ownerSystem, memberSystem]) {
      expect(s).toContain('Facts about RAR-AI');
      expect(s).toContain('there is no offline mode');
      expect(s).toContain('never invent features');
      // Both have saved notes, so no "memory is empty" hint.
      expect(s).not.toContain('Memory is on but empty');
    }
    expect(ownerSystem).toContain('The owner also has Agent and Devices');
    expect(memberSystem).not.toContain('Agent');
    expect(memberSystem).not.toContain('Members');
  });

  it('client-supplied ownership or role fields are refused on every write', async () => {
    const [owner, b] = people as [Person, Person];
    const before = await Promise.all(people.map(ownedRows));
    const attempts: [string, string, unknown][] = [
      ['POST', '/api/v1/conversations', { id: crypto.randomUUID(), title: 'x', owner_id: owner.id }],
      ['PATCH', `/api/v1/conversations/${b.conv}`, { title: 'x', expected_revision: 2, owner_id: owner.id }],
      [
        'POST',
        `/api/v1/conversations/${b.conv}/turns`,
        {
          request_id: crypto.randomUUID(),
          text: 'x',
          model_id: 'openrouter/free',
          expected_revision: 2,
          owner_id: owner.id,
        },
      ],
      ['POST', '/api/v1/memories', { id: crypto.randomUUID(), text: 'x', owner_id: owner.id }],
      ['PATCH', '/api/v1/settings', { theme: 'light', locale: 'bn', expected_revision: 1, role: 'owner' }],
    ];
    for (const [method, path, body] of attempts) {
      const r = await call(as(b), method, path, body);
      expect([path, r.status]).toEqual([path, 400]);
    }
    expect(await Promise.all(people.map(ownedRows))).toEqual(before);
  });
});

describe('forged and unlisted identities (T92)', () => {
  const ROUTES: [string, string, unknown?][] = [
    ['GET', '/api/v1/me'],
    ['GET', '/api/v1/conversations'],
    ['GET', '/api/v1/memories'],
    ['GET', '/api/v1/export'],
    ['GET', '/api/v1/usage'],
    ['GET', '/api/v1/admin/members'],
    ['POST', '/api/v1/conversations', { id: crypto.randomUUID(), title: 'x' }],
  ];

  it('an Access identity whose email is not invited gets 403 everywhere and binds nothing', async () => {
    const stranger = { sub: 'stranger-sub', email: 'stranger@example.com' };
    for (const [method, path, body] of ROUTES) {
      const r = await call(stranger, method, path, body);
      expect([path, r.status, JSON.parse(r.text).error.code]).toEqual([path, 403, 'FORBIDDEN']);
    }
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM owners').first()).toEqual({ n: 3 });
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM owners WHERE access_sub = ?1')
        .bind(stranger.sub)
        .first(),
    ).toEqual({ n: 0 });
  });

  it('identity headers, a token from another key and a member email under another sub are never trusted', async () => {
    const [owner, b] = people as [Person, Person];
    // No JWT, but Access-style identity headers naming the owner and a member.
    for (const [method, path, body] of ROUTES) {
      const r = await call(null, method, path, body, {
        'cf-access-authenticated-user-email': owner.email,
        'x-forwarded-user': owner.sub,
      });
      expect([path, r.status]).toEqual([path, 401]);
    }
    // A well-formed token for the member, signed by a key Access never published.
    const rogue = await makeSigner('rogue-key');
    const token = await signWith(
      (rogue as { privateKey: CryptoKey }).privateKey,
      'test-key-1',
      { email: b.email },
      {
        subject: b.sub,
      },
    );
    const forged = await handleRequest(
      new Request(`${HOST}/api/v1/me`, { headers: { 'cf-access-jwt-assertion': token } }),
      env,
      deps(),
    );
    expect(forged.status).toBe(401);
    // A member's (or the owner's) address under another identity is somebody else.
    for (const email of [b.email, owner.email]) {
      expect((await call({ sub: 'impostor-sub', email }, 'GET', '/api/v1/me')).status).toBe(403);
    }
    // A JWT for the member with the owner's email claim stays the member.
    const me = await call({ sub: b.sub, email: owner.email }, 'GET', '/api/v1/me');
    expect(JSON.parse(me.text).data).toMatchObject({ owner: false, role: 'member' });
  });

  it('a suspended member is refused everywhere while their data stays untouched', async () => {
    const [, b] = people as [Person, Person];
    await env.DB.prepare("UPDATE owners SET status = 'suspended' WHERE id = ?1").bind(b.id).run();
    const before = await ownedRows(b);
    for (const [method, path, body] of ROUTES) {
      expect((await call(as(b), method, path, body)).status).toBe(403);
    }
    expect(await ownedRows(b)).toBe(before);
  });
});

describe('logs carry no emails, names or content (T92)', () => {
  let lines: string[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, 'log').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'error').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
    vi.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
      lines.push(args.map(String).join(' '));
    });
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('logs only route templates, codes and roles across a mixed session', async () => {
    const [owner, b, c] = people as [Person, Person, Person];
    const invitee = { email: 'new.person@example.com', name: 'নতুন-জন' };
    await call(as(owner), 'POST', '/api/v1/admin/members', {
      id: crypto.randomUUID(),
      email: invitee.email,
      display_name: invitee.name,
      daily_free_limit: 2,
    });
    await call({ sub: 'new-sub', email: invitee.email }, 'GET', '/api/v1/me');
    await call(as(b), 'POST', `/api/v1/conversations/${b.conv}/turns`, {
      request_id: crypto.randomUUID(),
      text: b.secret.prompt,
      model_id: 'openrouter/free',
      expected_revision: 2,
    });
    await Promise.all(pending);
    await call(as(c), 'GET', `/api/v1/conversations/${owner.conv}`);
    await call({ sub: 'stranger', email: 'stranger@example.com' }, 'GET', '/api/v1/me');
    await call(as(c), 'GET', `/api/v1/conversations?q=${encodeURIComponent(c.secret.title)}`);
    await call(as(b), 'PATCH', '/api/v1/admin/account-settings', {
      free_daily_pool: 1,
      expected_revision: 0,
    });

    expect(lines.length).toBeGreaterThan(5);
    const joined = lines.join('\n');
    const forbidden = [
      invitee.email,
      invitee.name,
      'stranger@example.com',
      'নতুন উত্তর',
      ...people.flatMap((p) => [p.email, p.name, p.sub, ...Object.values(p.secret)]),
    ];
    for (const s of forbidden) expect(joined).not.toContain(s);
    for (const line of lines) {
      const event = JSON.parse(line) as Record<string, unknown>;
      expect(
        Object.keys(event).every((k) =>
          [
            'event',
            'request_id',
            'method',
            'route',
            'status',
            'role',
            'code',
            'ms',
            'turn_status',
            'provider',
            'upstream_status',
            'upstream_reason',
            'billing',
          ].includes(k),
        ),
      ).toBe(true);
    }
    const api = lines.map((l) => JSON.parse(l) as Record<string, unknown>).filter((e) => e.event === 'api');
    expect(new Set(api.map((e) => e.role))).toEqual(new Set(['owner', 'member']));
    expect(api.some((e) => e.route === '/api/v1/conversations/:id' && e.status === 404)).toBe(true);
  });
});
