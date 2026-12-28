/**
 * T89 — users table rebuild, identity resolution, roles and the member admin API
 * (docs/04_TRD.md ADR11, R33). Synthetic people and content only; providers mocked.
 */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { utcDayStart } from '../../worker/src/services/quota';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const OWNER_EMAIL = 'owner.fixture@example.com';
const MEMBER = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const MEMBER_EMAIL = 'member.one@example.com';
const MEMBER_SUB = 'member-one-access-sub';
const OTHER = 'b2b2b2b2-b2b2-4b2b-8b2b-b2b2b2b2b2b2';
const OTHER_EMAIL = 'member.two@example.com';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const enc = new TextEncoder();

let signer: TestSigner;
let pending: Promise<unknown>[];
let upstreamCalls: number;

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

function deps(): HandlerDeps {
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(async () => new Response(JSON.stringify(REGISTRY))),
    upstream: vi.fn(async () => {
      upstreamCalls += 1;
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              enc.encode(
                `data: ${JSON.stringify({ model: 'x/y', choices: [{ delta: { content: 'উত্তর' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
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

type Who = { sub: string; email?: string | null };
const ownerId: Who = { sub: OWNER_SUB, email: OWNER_EMAIL };
const memberId: Who = { sub: MEMBER_SUB, email: MEMBER_EMAIL };

async function tokenFor(who: Who): Promise<string> {
  const claims: Record<string, unknown> = {};
  if (who.email !== null) claims.email = who.email ?? `${who.sub}@example.com`;
  return signer.sign(claims, { subject: who.sub });
}

async function call(method: string, path: string, who: Who, body?: unknown) {
  const h = new Headers({ 'cf-access-jwt-assertion': await tokenFor(who) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = JSON.stringify(body);
  const res = await handleRequest(
    new Request(`${HOST}${path}`, init),
    { ...env, OPENROUTER_API_KEY: 'mock-key' },
    deps(),
  );
  const text = await res.text();
  let json: { data?: unknown; error?: { code: string } } & Record<string, unknown> = {};
  try {
    json = JSON.parse(text) as typeof json;
  } catch {
    // SSE or empty bodies.
  }
  return { status: res.status, text, json, data: json.data as Record<string, unknown> | undefined };
}

async function seedOwnerOnly() {
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
  ]);
}

async function invite(id: string, email: string, limit = 5, name = 'সদস্য') {
  return call('POST', '/api/v1/admin/members', ownerId, {
    id,
    email,
    display_name: name,
    daily_free_limit: limit,
  });
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  return (
    (
      await env.DB.prepare(sql)
        .bind(...binds)
        .first<{ n: number }>()
    )?.n ?? -1
  );
}

beforeAll(async () => {
  signer = await makeSigner();
});

beforeEach(async () => {
  pending = [];
  upstreamCalls = 0;
  await seedOwnerOnly();
});

describe('migration 0010 on a populated database (T89)', () => {
  const TABLES = [
    'owners',
    'settings',
    'conversations',
    'turns',
    'usage_buckets',
    'memories',
    'turn_attachments',
    'provider_keys',
    'paid_policy',
    'paid_usage_buckets',
    'paid_confirmations',
  ];
  const C1 = 'c0000000-0000-4000-8000-000000000001';
  const T1 = 'd0000000-0000-4000-8000-000000000001';
  const T2 = 'd0000000-0000-4000-8000-000000000002';
  const T3 = 'd0000000-0000-4000-8000-000000000003';

  async function rowCounts() {
    const res = await env.DB.batch(TABLES.map((t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`)));
    return Object.fromEntries(TABLES.map((t, i) => [t, (res[i]?.results[0] as { n: number }).n]));
  }

  it('keeps every row, ID, reference and index, then allows members with isolated cascades', async () => {
    // Rebuild a pre-0010 database from the real migration files.
    const existing = (
      await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
      ).all<{ name: string }>()
    ).results.map((r) => r.name);
    // Children first, so no implicit DELETE has a missing parent or a child to cascade into.
    const order = [
      // Router catalog from 0018 (T98): no foreign keys, recreated by the replay below.
      'paid_family_usage',
      'model_catalog',
      'profile_photos',
      'decision_memory',
      'knowledge_notes',
      'child_spend',
      'child_usage',
      'children',
      'model_evaluations',
      // Egress records from 0019 (T103) reference owners.
      'egress_records',
      // Agent tables from 0012+ (T29) reference owners; drop them first.
      'task_model_calls',
      'task_reports',
      'task_events',
      'approvals',
      'step_attempts',
      'task_steps',
      'tasks',
      'device_policies',
      'pairing_requests',
      'devices',
      ...[...TABLES].reverse(),
      'account_usage_buckets',
      'account_settings',
      'd1_migrations',
    ].filter((t) => existing.includes(t));
    await env.DB.batch([
      env.DB.prepare('PRAGMA defer_foreign_keys = on'),
      ...order.map((t) => env.DB.prepare(`DROP TABLE IF EXISTS ${t}`)),
    ]);
    const all = env.TEST_MIGRATIONS;
    const before = all.filter((m) => m.name < '0010');
    expect(all.map((m) => m.name)).toContain('0010_members.sql');
    expect(before.length).toBe(all.findIndex((m) => m.name === '0010_members.sql'));
    await applyD1Migrations(env.DB, before);
    expect(
      await env.DB.prepare("SELECT sql FROM sqlite_master WHERE name = 'owners'").first<{ sql: string }>(),
    ).toMatchObject({ sql: expect.stringContaining('singleton_key') });

    // Populated fixture: every table, self-references in turns, a lease held.
    const lease = 'e0000000-0000-4000-8000-000000000001';
    await env.DB.batch([
      env.DB.prepare(
        'INSERT INTO owners (id, access_sub, lease_request_id, lease_expires_at, created_at) VALUES (?1, ?2, ?3, 999, 1)',
      ).bind(OWNER, OWNER_SUB, lease),
      env.DB.prepare(
        "INSERT INTO settings (owner_id, theme, locale, revision, updated_at, memory_enabled) VALUES (?1, 'dark', 'en', 3, 5, 0)",
      ).bind(OWNER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, revision, created_at, updated_at) VALUES (?1, ?2, 'হিসাব', 4, 1, 9)",
      ).bind(C1, OWNER),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, requested_model, status, error_code, created_at, finished_at)
         VALUES (?1, ?2, ?3, ?4, 1, 'প্রশ্ন', 'openrouter/free', 'failed', 'PROVIDER_ERROR', 2, 3)`,
      ).bind(T1, crypto.randomUUID(), OWNER, C1),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, requested_model, status, error_code, retry_of, created_at, finished_at)
         VALUES (?1, ?2, ?3, ?4, 2, 'প্রশ্ন', 'openrouter/free', 'failed', 'LOCAL_QUOTA', ?5, 4, 5)`,
      ).bind(T2, crypto.randomUUID(), OWNER, C1, T1),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, status, retry_of, created_at, finished_at, billing_mode, estimate_micro_usd, actual_micro_usd, paid_attempt_of)
         VALUES (?1, ?2, ?3, ?4, 3, 'প্রশ্ন', 'উত্তর', 'vendor/ok', 'completed', ?5, 6, 7, 'paid', 100, 42, ?6)`,
      ).bind(T3, crypto.randomUUID(), OWNER, C1, T1, T2),
      env.DB.prepare(
        `INSERT INTO turn_attachments (id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored)
         VALUES (?1, ?2, ?3, 0, 'text', 'a.txt', 'text/plain', 5, ?4, 5, 'hello', 1)`,
      ).bind(crypto.randomUUID(), T3, OWNER, 'a'.repeat(64)),
      env.DB.prepare(
        "INSERT INTO memories (id, owner_id, kind, text, created_at, updated_at) VALUES (?1, ?2, 'profile', 'আমি', 1, 1)",
      ).bind(crypto.randomUUID(), OWNER),
      env.DB.prepare(
        "INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'gemini', 'day', 0, 3, 1)",
      ).bind(OWNER),
      env.DB.prepare(
        `INSERT INTO provider_keys (id, owner_id, provider_id, ciphertext, iv, last4, provider_limit_checked_at, created_at, updated_at)
         VALUES (?1, ?2, 'openrouter', randomblob(40), randomblob(12), 'ab12', 1, 1, 1)`,
      ).bind(crypto.randomUUID(), OWNER),
      env.DB.prepare(
        `INSERT INTO paid_policy (owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap, approved_models_json, updated_at, revision)
         VALUES (?1, 'ask', 1000000, 2, '[]', 1, 2)`,
      ).bind(OWNER),
      env.DB.prepare(
        "INSERT INTO paid_usage_buckets (owner_id, period, recorded_micro_usd, calls, updated_at) VALUES (?1, 'month:2026-11', 42, 1, 1)",
      ).bind(OWNER),
      env.DB.prepare(
        'INSERT INTO paid_confirmations (token_hash, owner_id, request_id, expires_at) VALUES (?1, ?2, ?3, 99)',
      ).bind('b'.repeat(64), OWNER, crypto.randomUUID()),
    ]);
    const countsBefore = await rowCounts();
    expect(Object.values(countsBefore).every((n) => n >= 1)).toBe(true);
    const refsBefore = await env.DB.prepare(
      'SELECT id, retry_of, paid_attempt_of FROM turns ORDER BY ordinal',
    ).all();
    const keyBefore = await env.DB.prepare(
      'SELECT hex(ciphertext) AS c, hex(iv) AS i FROM provider_keys',
    ).first();

    // Apply 0010 exactly as wrangler would (one file, one implicit transaction).
    await applyD1Migrations(env.DB, all);

    expect(await rowCounts()).toEqual(countsBefore);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    expect(
      (await env.DB.prepare('SELECT id, retry_of, paid_attempt_of FROM turns ORDER BY ordinal').all())
        .results,
    ).toEqual(refsBefore.results);
    expect(
      await env.DB.prepare('SELECT hex(ciphertext) AS c, hex(iv) AS i FROM provider_keys').first(),
    ).toEqual(keyBefore);
    expect(
      await env.DB.prepare(
        'SELECT id, access_sub, role, status, email, lease_request_id, lease_expires_at FROM owners',
      ).first(),
    ).toEqual({
      id: OWNER,
      access_sub: OWNER_SUB,
      role: 'owner',
      status: 'active',
      email: null,
      lease_request_id: lease,
      lease_expires_at: 999,
    });
    expect(
      await env.DB.prepare('SELECT theme, locale, revision, memory_enabled FROM settings').first(),
    ).toEqual({
      theme: 'dark',
      locale: 'en',
      revision: 3,
      memory_enabled: 0,
    });
    const ddl =
      (
        await env.DB.prepare(
          "SELECT group_concat(sql, ' ') AS s FROM sqlite_master WHERE sql IS NOT NULL",
        ).first<{
          s: string;
        }>()
      )?.s ?? '';
    // No rebuild copy name survives (the tool ID 'files.write_new' from 0014 is not one).
    expect(ddl).not.toMatch(new RegExp(`\\b(?:${TABLES.join('|')})_new\\b`));
    expect(ddl).not.toContain('singleton_key');
    for (const index of [
      'ux_owners_one_owner',
      'idx_conversations_owner_recent',
      'idx_turns_owner_status_created',
      'ux_turns_one_active_per_owner',
      'ux_memories_one_profile',
      'idx_memories_owner',
      'idx_turn_attachments_owner',
      'idx_paid_confirmations_owner_expires',
    ]) {
      expect(ddl).toContain(`INDEX ${index}`);
    }

    // A second owner is still impossible; a member is now possible and isolated.
    await expect(
      env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, 's2', 'owner', 1)")
        .bind(crypto.randomUUID())
        .run(),
    ).rejects.toThrow(/constraint/i);
    await expect(
      env.DB.prepare("INSERT INTO owners (id, role, created_at) VALUES (?1, 'member', 1)")
        .bind(crypto.randomUUID())
        .run(),
    ).rejects.toThrow(/CHECK/);
    await env.DB.batch([
      env.DB.prepare("INSERT INTO owners (id, email, role, created_at) VALUES (?1, ?2, 'member', 2)").bind(
        MEMBER,
        MEMBER_EMAIL,
      ),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 2)').bind(MEMBER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'm', 2, 2)",
      ).bind(crypto.randomUUID(), MEMBER),
    ]);
    await env.DB.prepare('DELETE FROM owners WHERE id = ?1').bind(MEMBER).run();
    expect(await rowCounts()).toEqual(countsBefore);
    // Turns still cascade from their conversation through the composite key.
    await env.DB.prepare('DELETE FROM conversations WHERE id = ?1').bind(C1).run();
    expect(await count('SELECT COUNT(*) AS n FROM turns')).toBe(0);
    expect(await count('SELECT COUNT(*) AS n FROM turn_attachments')).toBe(0);
  });
});

describe('identity resolution (T89)', () => {
  it('keeps the owner by OWNER_SUB and records the verified email once', async () => {
    const me = await call('GET', '/api/v1/me', ownerId);
    expect(me.status).toBe(200);
    expect(me.data).toEqual({ owner: true, role: 'owner', display_name: 'Owner', photo_version: null });
    expect(me.text).not.toContain(OWNER_EMAIL);
    expect(await env.DB.prepare('SELECT email FROM owners WHERE id = ?1').bind(OWNER).first()).toEqual({
      email: OWNER_EMAIL,
    });
    // A later token with another address does not overwrite it.
    await call('GET', '/api/v1/me', { sub: OWNER_SUB, email: 'changed@example.com' });
    expect(await env.DB.prepare('SELECT email FROM owners WHERE id = ?1').bind(OWNER).first()).toEqual({
      email: OWNER_EMAIL,
    });
  });

  it('binds an invited member on first sign-in by verified email, case-insensitively', async () => {
    expect((await invite(MEMBER, MEMBER_EMAIL)).status).toBe(201);
    const me = await call('GET', '/api/v1/me', { sub: MEMBER_SUB, email: '  Member.One@Example.COM ' });
    expect(me.status).toBe(200);
    expect(me.data).toEqual({ owner: false, role: 'member', display_name: 'সদস্য', photo_version: null });
    expect(me.text).not.toContain(MEMBER_EMAIL);
    expect(me.text).not.toContain(MEMBER);
    expect(
      await env.DB.prepare(
        'SELECT access_sub, last_active_at IS NOT NULL AS active FROM owners WHERE id = ?1',
      )
        .bind(MEMBER)
        .first(),
    ).toEqual({ access_sub: MEMBER_SUB, active: 1 });
    // Bound: the sub alone now identifies the member.
    expect((await call('GET', '/api/v1/me', { sub: MEMBER_SUB, email: null })).status).toBe(200);
  });

  it('binds exactly once under concurrent first sign-ins (binding race)', async () => {
    await invite(MEMBER, MEMBER_EMAIL);
    const results = await Promise.all(Array.from({ length: 6 }, () => call('GET', '/api/v1/me', memberId)));
    expect(results.map((r) => r.status)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(await count('SELECT COUNT(*) AS n FROM owners WHERE access_sub = ?1', MEMBER_SUB)).toBe(1);
  });

  it('refuses another identity presenting a bound member email, and anyone uninvited', async () => {
    await invite(MEMBER, MEMBER_EMAIL);
    await call('GET', '/api/v1/me', memberId);
    const stolen = await call('GET', '/api/v1/me', { sub: 'another-sub', email: MEMBER_EMAIL });
    expect([stolen.status, stolen.json.error?.code]).toEqual([403, 'FORBIDDEN']);
    const stranger = await call('GET', '/api/v1/me', { sub: 'stranger-sub', email: 'stranger@example.com' });
    expect([stranger.status, stranger.json.error?.code]).toEqual([403, 'FORBIDDEN']);
    // No email claim (e.g. a service token) cannot bind anything.
    await invite(OTHER, OTHER_EMAIL);
    expect((await call('GET', '/api/v1/me', { sub: 'other-sub', email: null })).status).toBe(403);
    expect(await count('SELECT COUNT(*) AS n FROM owners WHERE id = ?1 AND access_sub IS NULL', OTHER)).toBe(
      1,
    );
    // The owner's address presented by a non-owner sub is not the owner.
    await call('GET', '/api/v1/me', ownerId);
    expect((await call('GET', '/api/v1/me', { sub: 'fake-owner', email: OWNER_EMAIL })).status).toBe(403);
  });

  it('blocks suspended and removed members immediately; resuming restores access', async () => {
    const created = await invite(MEMBER, MEMBER_EMAIL);
    await call('GET', '/api/v1/me', memberId);
    const rev = (created.data?.revision as number) ?? 0;
    const suspended = await call('PATCH', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      status: 'suspended',
      expected_revision: rev,
    });
    expect(suspended.status).toBe(200);
    expect((await call('GET', '/api/v1/me', memberId)).status).toBe(403);
    // An unbound suspended invitation cannot bind either.
    await invite(OTHER, OTHER_EMAIL);
    await call('PATCH', `/api/v1/admin/members/${OTHER}`, ownerId, {
      status: 'suspended',
      expected_revision: 0,
    });
    expect((await call('GET', '/api/v1/me', { sub: 'other-sub', email: OTHER_EMAIL })).status).toBe(403);
    expect(await count('SELECT COUNT(*) AS n FROM owners WHERE id = ?1 AND access_sub IS NULL', OTHER)).toBe(
      1,
    );

    const resumed = await call('PATCH', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      status: 'active',
      expected_revision: suspended.data?.revision,
    });
    expect(resumed.status).toBe(200);
    expect((await call('GET', '/api/v1/me', memberId)).status).toBe(200);
    const removed = await call('DELETE', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      expected_revision: resumed.data?.revision,
      delete_data: true,
    });
    expect(removed.data).toEqual({ deleted: true });
    expect((await call('GET', '/api/v1/me', memberId)).status).toBe(403);
  });
});

describe('roles: members never reach owner-only routes (T89)', () => {
  beforeEach(async () => {
    await invite(MEMBER, MEMBER_EMAIL);
  });

  it.each([
    ['GET', '/api/v1/admin/members'],
    ['POST', '/api/v1/admin/members'],
    ['PATCH', `/api/v1/admin/members/${MEMBER}`],
    ['DELETE', `/api/v1/admin/members/${MEMBER}`],
    ['GET', '/api/v1/admin/provider-keys'],
    ['PUT', '/api/v1/admin/provider-keys/openrouter'],
    ['DELETE', '/api/v1/admin/provider-keys/openrouter'],
    ['POST', '/api/v1/admin/provider-keys/openrouter/refresh'],
    ['GET', '/api/v1/admin/paid-policy'],
    ['PATCH', '/api/v1/admin/paid-policy'],
    ['GET', '/api/v1/admin/paid-models'],
    ['GET', '/api/v1/admin/command-center'],
    ['POST', '/api/v1/admin/office/tally-reconcile'],
    ['POST', '/api/v1/admin/cascade-preview'],
    ['GET', '/api/v1/admin/jarvis/daily-brief'],
    ['POST', '/api/v1/admin/business/economics-simulate'],
    ['GET', '/api/v1/admin/rsi/studio'],
    ['POST', '/api/v1/admin/rsi/evaluate'],
  ])('%s %s -> 403 FORBIDDEN for a member, with no write', async (method, path) => {
    const before = await env.DB.prepare('SELECT COUNT(*) AS n, MAX(revision) AS r FROM owners').first();
    const res = await call(method, path, memberId, method === 'GET' ? undefined : { expected_revision: 0 });
    expect([res.status, res.json.error?.code]).toEqual([403, 'FORBIDDEN']);
    expect(await env.DB.prepare('SELECT COUNT(*) AS n, MAX(revision) AS r FROM owners').first()).toEqual(
      before,
    );
    expect(upstreamCalls).toBe(0);
  });
});

describe('per-person isolation on every Chat endpoint (T89)', () => {
  const OWNER_CONV = 'c1c1c1c1-c1c1-4c1c-8c1c-c1c1c1c1c1c1';
  const OWNER_NOTE = 'f1f1f1f1-f1f1-4f1f-8f1f-f1f1f1f1f1f1';
  let ownerTurn: string;

  beforeEach(async () => {
    await invite(MEMBER, MEMBER_EMAIL, 5);
    await call('GET', '/api/v1/me', memberId);
    expect(
      (await call('POST', '/api/v1/conversations', ownerId, { id: OWNER_CONV, title: 'owner-only' })).status,
    ).toBe(201);
    const sent = await call('POST', `/api/v1/conversations/${OWNER_CONV}/turns`, ownerId, {
      request_id: crypto.randomUUID(),
      text: 'গোপন প্রশ্ন',
      model_id: 'openrouter/free',
      expected_revision: 0,
    });
    expect(sent.status).toBe(200);
    await Promise.all(pending);
    ownerTurn =
      (await env.DB.prepare('SELECT id FROM turns WHERE owner_id = ?1').bind(OWNER).first<{ id: string }>())
        ?.id ?? '';
    expect(ownerTurn).not.toBe('');
    expect(
      (await call('POST', '/api/v1/memories', ownerId, { id: OWNER_NOTE, text: 'owner note' })).status,
    ).toBe(201);
  });

  it("answers another person's IDs with 404 exactly like nonexistent IDs, and writes nothing", async () => {
    const ownerRows = async () =>
      env.DB.batch([
        env.DB.prepare('SELECT id, title, revision FROM conversations WHERE owner_id = ?1').bind(OWNER),
        env.DB.prepare('SELECT id, status, output_text FROM turns WHERE owner_id = ?1').bind(OWNER),
        env.DB.prepare('SELECT id, text, revision FROM memories WHERE owner_id = ?1').bind(OWNER),
      ]);
    const before = JSON.stringify((await ownerRows()).map((r) => r.results));
    const missing = crypto.randomUUID();
    const probes: [string, string, unknown?][] = [
      ['GET', `/api/v1/conversations/${OWNER_CONV}`],
      ['PATCH', `/api/v1/conversations/${OWNER_CONV}`, { title: 'x', expected_revision: 1 }],
      ['DELETE', `/api/v1/conversations/${OWNER_CONV}`, { expected_revision: 1 }],
      [
        'POST',
        `/api/v1/conversations/${OWNER_CONV}/turns`,
        { request_id: crypto.randomUUID(), text: 'x', model_id: 'openrouter/free', expected_revision: 1 },
      ],
      ['GET', `/api/v1/turns/${ownerTurn}`],
      ['POST', `/api/v1/turns/${ownerTurn}/cancel`, {}],
      ['PATCH', `/api/v1/memories/${OWNER_NOTE}`, { text: 'x', expected_revision: 0 }],
      ['DELETE', `/api/v1/memories/${OWNER_NOTE}`, { expected_revision: 0 }],
    ];
    for (const [method, path, body] of probes) {
      const theirs = await call(method, path, memberId, body);
      const nothing = await call(method, path.replace(/[0-9a-f-]{36}/, missing), memberId, body);
      expect([path, theirs.status, theirs.json.error?.code]).toEqual([path, 404, 'NOT_FOUND']);
      expect(theirs.text.replace(/"request_id":"[^"]+"/, '')).toBe(
        nothing.text.replace(/"request_id":"[^"]+"/, ''),
      );
    }
    expect(JSON.stringify((await ownerRows()).map((r) => r.results))).toBe(before);
    expect(upstreamCalls).toBe(1);
  });

  it("lists, searches, exports and counts only the signed-in person's own data", async () => {
    const list = await call('GET', '/api/v1/conversations?q=owner', memberId);
    expect(list.status).toBe(200);
    expect(list.text).not.toContain(OWNER_CONV);
    const memories = await call('GET', '/api/v1/memories', memberId);
    expect(memories.text).not.toContain('owner note');
    const exported = await call('GET', '/api/v1/export', memberId);
    expect(exported.status).toBe(200);
    expect(exported.text).not.toContain('গোপন প্রশ্ন');
    expect(exported.text).not.toContain(OWNER_CONV);
    const usage = await call('GET', '/api/v1/usage', memberId);
    expect(usage.data).toMatchObject({ attempts: 0, local_limit: 5 });
    const settings = await call('GET', '/api/v1/settings', memberId);
    expect(settings.data).toMatchObject({ theme: 'system', locale: 'bn', revision: 0 });
  });

  it("imports a backup only into the importing person's account", async () => {
    const backup = await call('GET', '/api/v1/export', ownerId);
    expect(backup.status).toBe(200);
    const ownerCount = await count('SELECT COUNT(*) AS n FROM conversations WHERE owner_id = ?1', OWNER);
    const imported = await call('POST', '/api/v1/import', memberId, JSON.parse(backup.text));
    expect(imported.status).toBe(200);
    expect(await count('SELECT COUNT(*) AS n FROM conversations WHERE owner_id = ?1', OWNER)).toBe(
      ownerCount,
    );
    expect(await count('SELECT COUNT(*) AS n FROM conversations WHERE owner_id = ?1', MEMBER)).toBe(
      ownerCount,
    );
    // Imported copies get new IDs; the owner's conversation ID is still unreachable for the member.
    expect((await call('GET', `/api/v1/conversations/${OWNER_CONV}`, memberId)).status).toBe(404);
  });

  it("runs a member turn under the member's own cap and never offers paid fallback", async () => {
    const conv = crypto.randomUUID();
    expect((await call('POST', '/api/v1/conversations', memberId, { id: conv })).status).toBe(201);
    const ok = await call('POST', `/api/v1/conversations/${conv}/turns`, memberId, {
      request_id: crypto.randomUUID(),
      text: 'আমার প্রশ্ন',
      model_id: 'openrouter/free',
      expected_revision: 0,
    });
    expect(ok.status).toBe(200);
    await Promise.all(pending);
    expect(await count('SELECT COUNT(*) AS n FROM turns WHERE owner_id = ?1', MEMBER)).toBe(1);
    // Owner opts into ask-mode paid fallback; a member at their cap still gets LOCAL_QUOTA only.
    await env.DB.prepare(
      `INSERT INTO paid_policy (owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap, approved_models_json, updated_at)
       VALUES (?1, 'ask', 1000000, 5, '[{"provider_id":"openrouter","model_id":"vendor/ok","prompt_price":1,"completion_price":1,"approved_at":1}]', 1)`,
    )
      .bind(OWNER)
      .run();
    await env.DB.prepare('UPDATE owners SET daily_free_limit = 1 WHERE id = ?1').bind(MEMBER).run();
    const capped = await call('POST', `/api/v1/conversations/${conv}/turns`, memberId, {
      request_id: crypto.randomUUID(),
      text: 'আবার',
      model_id: 'openrouter/free',
      expected_revision: await count('SELECT revision AS n FROM conversations WHERE id = ?1', conv),
    });
    expect([capped.status, capped.json.error?.code]).toEqual([429, 'LOCAL_QUOTA']);
    expect(upstreamCalls).toBe(2);
    expect(await count('SELECT COUNT(*) AS n FROM paid_confirmations')).toBe(0);
    // T87c: a member can neither see nor request the owner's paid models.
    const asked = await call('POST', `/api/v1/conversations/${conv}/turns`, memberId, {
      request_id: crypto.randomUUID(),
      text: 'paid দিন',
      model_id: 'vendor/ok',
      paid_on_request: true,
      expected_revision: await count('SELECT revision AS n FROM conversations WHERE id = ?1', conv),
    });
    expect([asked.status, asked.json.error?.code]).toEqual([403, 'FORBIDDEN']);
    const list = await call('GET', '/api/v1/models', memberId);
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.json)).not.toContain('paid_models');
    expect(upstreamCalls).toBe(2);
    expect(await count('SELECT COUNT(*) AS n FROM paid_confirmations')).toBe(0);
  });

  it('gives a member with no assigned share no free answers (default 0)', async () => {
    await invite(OTHER, OTHER_EMAIL, 0);
    const other: Who = { sub: 'other-sub', email: OTHER_EMAIL };
    const conv = crypto.randomUUID();
    await call('POST', '/api/v1/conversations', other, { id: conv });
    const res = await call('POST', `/api/v1/conversations/${conv}/turns`, other, {
      request_id: crypto.randomUUID(),
      text: 'প্রশ্ন',
      model_id: 'openrouter/free',
      expected_revision: 0,
    });
    expect([res.status, res.json.error?.code]).toEqual([429, 'LOCAL_QUOTA']);
    expect(upstreamCalls).toBe(1);
  });
});

describe('member admin API (T89)', () => {
  it('creates, replays and lists members without any content fields', async () => {
    const created = await invite(MEMBER, ' Member.One@Example.com ', 5, '  রহিম  ');
    expect(created.status).toBe(201);
    expect(created.data).toEqual({
      id: MEMBER,
      email: MEMBER_EMAIL,
      display_name: 'রহিম',
      status: 'active',
      daily_free_limit: 5,
      used_today: 0,
      bound: false,
      last_active_at: null,
      created_at: expect.any(Number),
      revision: 0,
    });
    expect((await invite(MEMBER, MEMBER_EMAIL, 5, 'রহিম')).status).toBe(200);
    const conflict = await invite(MEMBER, MEMBER_EMAIL, 6, 'রহিম');
    expect([conflict.status, conflict.json.error?.code]).toEqual([409, 'IDEMPOTENCY_CONFLICT']);
    const dup = await invite(OTHER, MEMBER_EMAIL);
    expect([dup.status, dup.json.error?.code]).toEqual([409, 'MEMBER_EXISTS']);
    // The owner's own (recorded) address cannot be invited.
    await call('GET', '/api/v1/me', ownerId);
    expect((await invite(OTHER, OWNER_EMAIL)).json.error?.code).toBe('MEMBER_EXISTS');
    // The owner's ID is never a member ID.
    expect((await invite(OWNER, 'x@example.com')).json.error?.code).toBe('IDEMPOTENCY_CONFLICT');

    // Activity: the member signs in and uses one free answer; the owner sees only the count.
    await call('GET', '/api/v1/me', memberId);
    await env.DB.prepare(
      "INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'openrouter', 'day', ?2, 2, ?2)",
    )
      .bind(MEMBER, utcDayStart(Date.now()))
      .run();
    await env.DB.prepare(
      "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'সদস্যের গোপন শিরোনাম', 1, 1)",
    )
      .bind(crypto.randomUUID(), MEMBER)
      .run();
    const list = await call('GET', '/api/v1/admin/members', ownerId);
    expect(list.status).toBe(200);
    expect(list.data).toMatchObject({
      pool: { daily_pool: 45, assigned: 5, owner_reserve: 40, max_members: 25 },
      members: [{ id: MEMBER, bound: true, used_today: 2, last_active_at: expect.any(Number) }],
    });
    expect(list.text).not.toContain('সদস্যের গোপন শিরোনাম');
    expect(list.text).not.toContain(MEMBER_SUB);
    expect(list.text).not.toContain(OWNER);
  });

  it('rejects malformed bodies with 400 and writes nothing', async () => {
    const bad = [
      { id: 'nope', email: MEMBER_EMAIL, display_name: '', daily_free_limit: 1 },
      { id: MEMBER, email: 'not-an-email', display_name: '', daily_free_limit: 1 },
      { id: MEMBER, email: MEMBER_EMAIL, display_name: 'ক'.repeat(61), daily_free_limit: 1 },
      { id: MEMBER, email: MEMBER_EMAIL, display_name: 'a\nb', daily_free_limit: 1 },
      { id: MEMBER, email: MEMBER_EMAIL, display_name: '', daily_free_limit: -1 },
      { id: MEMBER, email: MEMBER_EMAIL, display_name: '', daily_free_limit: 1001 },
      { id: MEMBER, email: MEMBER_EMAIL, display_name: '', daily_free_limit: 1.5 },
      { id: MEMBER, email: MEMBER_EMAIL, display_name: '', daily_free_limit: 1, role: 'owner' },
      { id: MEMBER, email: MEMBER_EMAIL, display_name: '', daily_free_limit: 1, access_sub: 'x' },
    ];
    for (const body of bad) {
      const res = await call('POST', '/api/v1/admin/members', ownerId, body);
      expect([res.status, res.json.error?.code]).toEqual([400, 'VALIDATION']);
    }
    await invite(MEMBER, MEMBER_EMAIL);
    for (const body of [
      { expected_revision: 0 },
      { status: 'owner', expected_revision: 0 },
      { role: 'owner', expected_revision: 0 },
    ]) {
      expect((await call('PATCH', `/api/v1/admin/members/${MEMBER}`, ownerId, body)).status).toBe(400);
    }
    expect(
      (await call('DELETE', `/api/v1/admin/members/${MEMBER}`, ownerId, { expected_revision: 0 })).status,
    ).toBe(400);
    expect(await count("SELECT COUNT(*) AS n FROM owners WHERE role = 'member'")).toBe(1);
    expect(
      (
        await call('PATCH', `/api/v1/admin/members/${OWNER}`, ownerId, {
          status: 'suspended',
          expected_revision: 0,
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await call('PATCH', '/api/v1/admin/members/not-a-uuid', ownerId, {
          status: 'suspended',
          expected_revision: 0,
        })
      ).status,
    ).toBe(404);
  });

  it('holds the 25-member cap (T158) and the free pool under concurrent invitations', async () => {
    const ids = Array.from({ length: 29 }, () => crypto.randomUUID());
    const results = await Promise.all(ids.map((id, i) => invite(id, `m${i}@example.com`, 1)));
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 201)).toHaveLength(25);
    expect(results.filter((r) => r.json.error?.code === 'MEMBER_LIMIT')).toHaveLength(4);
    expect(await count("SELECT COUNT(*) AS n FROM owners WHERE role = 'member'")).toBe(25);
    expect(await count('SELECT COUNT(*) AS n FROM settings')).toBe(26);

    await resetDb(env.DB);
    await seedOwnerOnly();
    const pool = await Promise.all(
      Array.from({ length: 6 }, (_, i) => invite(crypto.randomUUID(), `p${i}@example.com`, 10)),
    );
    expect(pool.filter((r) => r.status === 201)).toHaveLength(4);
    expect(pool.filter((r) => r.json.error?.code === 'POOL_EXCEEDED')).toHaveLength(2);
    expect(
      await count("SELECT COALESCE(SUM(daily_free_limit), 0) AS n FROM owners WHERE role = 'member'"),
    ).toBe(40);
  });

  it('edits with revisions and keeps raised limits inside the pool', async () => {
    await invite(MEMBER, MEMBER_EMAIL, 20);
    await invite(OTHER, OTHER_EMAIL, 20);
    const stale = await call('PATCH', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      display_name: 'x',
      expected_revision: 5,
    });
    expect([stale.status, stale.json.error?.code]).toEqual([409, 'REVISION_CONFLICT']);
    const over = await call('PATCH', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      daily_free_limit: 26,
      expected_revision: 0,
    });
    expect([over.status, over.json.error?.code]).toEqual([409, 'POOL_EXCEEDED']);
    const fits = await call('PATCH', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      daily_free_limit: 25,
      display_name: 'নতুন নাম',
      expected_revision: 0,
    });
    expect(fits.data).toMatchObject({ daily_free_limit: 25, display_name: 'নতুন নাম', revision: 1 });
    // Concurrent edits with the same revision: exactly one wins.
    const both = await Promise.all([
      call('PATCH', `/api/v1/admin/members/${OTHER}`, ownerId, { display_name: 'a', expected_revision: 0 }),
      call('PATCH', `/api/v1/admin/members/${OTHER}`, ownerId, { display_name: 'b', expected_revision: 0 }),
    ]);
    expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
  });

  it('removes a member keeping their data (suspended) or deleting all of it, never touching the owner', async () => {
    await invite(MEMBER, MEMBER_EMAIL, 5);
    await call('GET', '/api/v1/me', memberId);
    const memberConvs = Array.from({ length: 30 }, () => crypto.randomUUID());
    for (const id of memberConvs) {
      await call('POST', '/api/v1/conversations', memberId, { id, title: 'সদস্য' });
    }
    await call('POST', '/api/v1/memories', memberId, { id: crypto.randomUUID(), text: 'member note' });
    await call('POST', '/api/v1/conversations', ownerId, { id: crypto.randomUUID(), title: 'owner' });
    const rev =
      (
        await env.DB.prepare('SELECT revision FROM owners WHERE id = ?1')
          .bind(MEMBER)
          .first<{ revision: number }>()
      )?.revision ?? 0;

    const kept = await call('DELETE', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      expected_revision: rev,
      delete_data: false,
    });
    expect(kept.data).toMatchObject({ status: 'suspended', revision: rev + 1 });
    expect((await call('GET', '/api/v1/me', memberId)).status).toBe(403);
    expect(await count('SELECT COUNT(*) AS n FROM conversations WHERE owner_id = ?1', MEMBER)).toBe(30);

    const stale = await call('DELETE', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      expected_revision: rev,
      delete_data: true,
    });
    expect(stale.json.error?.code).toBe('REVISION_CONFLICT');
    const gone = await call('DELETE', `/api/v1/admin/members/${MEMBER}`, ownerId, {
      expected_revision: rev + 1,
      delete_data: true,
    });
    expect(gone.data).toEqual({ deleted: true });
    for (const table of [
      'owners',
      'settings',
      'conversations',
      'turns',
      'memories',
      'usage_buckets',
      'turn_attachments',
      'profile_photos',
      'decision_memory',
      'knowledge_notes',
    ]) {
      const column = table === 'owners' ? 'id' : 'owner_id';
      expect([table, await count(`SELECT COUNT(*) AS n FROM ${table} WHERE ${column} = ?1`, MEMBER)]).toEqual(
        [table, 0],
      );
    }
    expect(await count('SELECT COUNT(*) AS n FROM conversations WHERE owner_id = ?1', OWNER)).toBe(1);
    expect(await count('SELECT COUNT(*) AS n FROM owners WHERE id = ?1', OWNER)).toBe(1);
    expect(
      (
        await call('DELETE', `/api/v1/admin/members/${MEMBER}`, ownerId, {
          expected_revision: 0,
          delete_data: true,
        })
      ).status,
    ).toBe(404);
    // The same address can be invited again later as a new, unbound record.
    expect((await invite(OTHER, MEMBER_EMAIL)).status).toBe(201);
    expect((await call('GET', '/api/v1/me', memberId)).status).toBe(200);
  });
});
