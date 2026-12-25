/**
 * T90 — per-user leases, the account free pool, member shares, the owner's
 * remainder and the account concurrency cap (docs/04_TRD.md ADR11 "Leases and
 * quota", R34). Acceptance is exercised directly (leases stay held, nothing is
 * dispatched) and through the HTTP API. Synthetic people only.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { TurnRequest } from '../../worker/src/validation/turns';
import { handleRequest } from '../../worker/src/index';
import { reserveTurn, type Acceptance } from '../../worker/src/repositories/turns';
import { utcDayStart, utcMinuteStart } from '../../worker/src/services/quota';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = '0f0f0f0f-0f0f-4f0f-8f0f-0f0f0f0f0f0f';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const NOW = Date.UTC(2026, 10, 5, 8, 0, 30);
const DAY = utcDayStart(NOW);
const MINUTE = utcMinuteStart(NOW);
const LIMITS = { providerCap: 45, poolCap: 45 };

let signer: TestSigner;

interface Person {
  id: string;
  conv: string;
}

const people = new Map<number, Person>();

function member(n: number): Person {
  let p = people.get(n);
  if (!p) {
    p = { id: crypto.randomUUID(), conv: crypto.randomUUID() };
    people.set(n, p);
  }
  return p;
}
const owner: Person = { id: OWNER, conv: crypto.randomUUID() };

async function seed(memberShares: number[]) {
  await resetDb(env.DB);
  people.clear();
  const stmts: D1PreparedStatement[] = [
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
    env.DB.prepare(
      "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'o', 1, 1)",
    ).bind(owner.conv, OWNER),
  ];
  memberShares.forEach((share, i) => {
    const m = member(i + 1);
    stmts.push(
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, email, role, daily_free_limit, created_at) VALUES (?1, ?2, ?3, 'member', ?4, 1)",
      ).bind(m.id, `sub-m${i + 1}`, `m${i + 1}@example.com`, share),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(m.id),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'm', 1, 1)",
      ).bind(m.conv, m.id),
    );
  });
  await env.DB.batch(stmts);
}

function req(provider: TurnRequest['providerId'] = 'openrouter', expectedRevision = 0): TurnRequest {
  return {
    requestId: crypto.randomUUID(),
    text: 'প্রশ্ন',
    modelId: provider === 'openrouter' ? 'openrouter/free' : `${provider}-model`,
    providerId: provider,
    expectedRevision,
    retryOf: null,
    attachments: [],
  };
}

type Outcome = { ok: true; a: Acceptance } | { ok: false; code: string };

async function attempt(
  p: Person,
  opts: { provider?: TurnRequest['providerId']; now?: number; limits?: typeof LIMITS } = {},
): Promise<Outcome> {
  const revision =
    (
      await env.DB.prepare('SELECT revision FROM conversations WHERE id = ?1')
        .bind(p.conv)
        .first<{ revision: number }>()
    )?.revision ?? 0;
  try {
    const a = await reserveTurn(env.DB, p.id, p.conv, req(opts.provider, revision), {
      now: opts.now ?? NOW,
      limits: opts.limits ?? LIMITS,
    });
    return { ok: true, a };
  } catch (err) {
    return { ok: false, code: (err as { code?: string }).code ?? String(err) };
  }
}

/** Finishes the person's live turn so the next attempt is not refused by their own lease. */
async function finish(p: Person) {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE turns SET status = 'completed', output_text = 'ok', finished_at = created_at
        WHERE owner_id = ?1 AND status IN ('accepted', 'dispatching')`,
    ).bind(p.id),
    env.DB.prepare('UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL WHERE id = ?1').bind(
      p.id,
    ),
  ]);
}

async function attemptAndFinish(p: Person, opts: Parameters<typeof attempt>[1] = {}): Promise<Outcome> {
  const r = await attempt(p, opts);
  if (r.ok) await finish(p);
  return r;
}

async function accountDay(provider = 'openrouter'): Promise<number> {
  return (
    (
      await env.DB.prepare(
        "SELECT attempts FROM account_usage_buckets WHERE provider_id = ?1 AND kind = 'day' AND bucket_start = ?2",
      )
        .bind(provider, DAY)
        .first<{ attempts: number }>()
    )?.attempts ?? 0
  );
}

async function setAccount(provider: string, kind: 'day' | 'minute', attempts: number) {
  await env.DB.prepare(
    `INSERT INTO account_usage_buckets (provider_id, kind, bucket_start, attempts, updated_at)
     VALUES (?1, ?2, ?3, ?4, ?3)
     ON CONFLICT (provider_id, kind, bucket_start) DO UPDATE SET attempts = excluded.attempts`,
  )
    .bind(provider, kind, kind === 'day' ? DAY : MINUTE, attempts)
    .run();
}

const codes = (rs: Outcome[]) => rs.map((r) => (r.ok ? 'ok' : r.code)).sort();

beforeAll(async () => {
  signer = await makeSigner();
});

describe('account concurrency and per-user leases (T90)', () => {
  beforeEach(() => seed([5, 5, 5, 5]));

  it('lets at most three people generate at once, and one generation per person', async () => {
    const all = [owner, member(1), member(2), member(3), member(4)];
    const results = await Promise.all(all.map((p) => attempt(p)));
    expect(codes(results)).toEqual(['BUSY', 'BUSY', 'ok', 'ok', 'ok']);
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM owners WHERE lease_request_id IS NOT NULL').first(),
    ).toEqual({ n: 3 });
    // A person already generating cannot start a second answer.
    const holder = all[results.findIndex((r) => r.ok)] as Person;
    expect(await attempt(holder)).toEqual({ ok: false, code: 'BUSY' });
    // Losers wrote nothing: no turn, no attempt counted.
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM turns').first()).toEqual({ n: 3 });
    expect(await accountDay()).toBe(3);
  });

  it('follows the owner-set cap (1) and frees slots when leases end or expire', async () => {
    await env.DB.prepare('UPDATE account_settings SET max_concurrent_generations = 1').run();
    expect((await attempt(member(1))).ok).toBe(true);
    expect(await attempt(owner)).toEqual({ ok: false, code: 'BUSY' });
    await finish(member(1));
    expect((await attempt(owner)).ok).toBe(true);
    // Stale lease recovery is per person: an expired lease frees the slot for someone else...
    const later = NOW + 120_001;
    expect((await attempt(member(2), { now: later })).ok).toBe(true);
    // ...and the owner's stale turn is recovered (interrupted) only by the owner's own next request.
    expect(
      await env.DB.prepare("SELECT COUNT(*) AS n FROM turns WHERE owner_id = ?1 AND status = 'accepted'")
        .bind(OWNER)
        .first(),
    ).toEqual({ n: 1 });
    await finish(member(2));
    // Recovery bumps the owner's conversation revision, so the stale device refreshes once (409).
    expect(await attempt(owner, { now: later + 1 })).toEqual({ ok: false, code: 'REVISION_CONFLICT' });
    expect((await attempt(owner, { now: later + 2 })).ok).toBe(true);
    expect(
      await env.DB.prepare(
        'SELECT status, error_code FROM turns WHERE owner_id = ?1 ORDER BY created_at LIMIT 1',
      )
        .bind(OWNER)
        .first(),
    ).toEqual({ status: 'interrupted', error_code: 'LEASE_EXPIRED' });
  });
});

describe('free pool, member shares and the owner remainder (T90)', () => {
  it('stops a member at their share, counting every provider', async () => {
    await seed([3]);
    const m = member(1);
    expect((await attemptAndFinish(m)).ok).toBe(true);
    expect(
      (await attemptAndFinish(m, { provider: 'gemini', limits: { providerCap: 20, poolCap: 45 } })).ok,
    ).toBe(true);
    expect((await attemptAndFinish(m)).ok).toBe(true);
    expect(await attempt(m)).toEqual({ ok: false, code: 'LOCAL_QUOTA' });
    expect(await attempt(m, { provider: 'gemini', limits: { providerCap: 20, poolCap: 45 } })).toEqual({
      ok: false,
      code: 'LOCAL_QUOTA',
    });
    // The owner is not affected by a member's share.
    expect((await attemptAndFinish(owner)).ok).toBe(true);
    // The next UTC day starts fresh.
    expect((await attempt(m, { now: NOW + 86_400_000 })).ok).toBe(true);
  });

  it("keeps the owner's OpenRouter use to pool minus members' shares; other providers stay open", async () => {
    await seed([10, 10, 10, 10]); // assigned 40 of 45: the owner keeps 5
    for (let i = 0; i < 5; i += 1) expect((await attemptAndFinish(owner)).ok).toBe(true);
    expect(await attempt(owner)).toEqual({ ok: false, code: 'LOCAL_QUOTA' });
    expect(
      (await attemptAndFinish(owner, { provider: 'gemini', limits: { providerCap: 20, poolCap: 45 } })).ok,
    ).toBe(true);
    // Members still have their full shares (the owner never used them).
    expect((await attemptAndFinish(member(1))).ok).toBe(true);
  });

  it('a lower stored pool lowers the owner remainder; a missing settings row fails closed', async () => {
    await seed([5]);
    await env.DB.prepare('UPDATE account_settings SET free_daily_pool = 7').run();
    expect((await attemptAndFinish(owner)).ok).toBe(true);
    expect((await attemptAndFinish(owner)).ok).toBe(true);
    expect(await attempt(owner)).toEqual({ ok: false, code: 'LOCAL_QUOTA' });
    await env.DB.prepare('DELETE FROM account_settings').run();
    expect(await attempt(member(1))).toEqual({ ok: false, code: 'LOCAL_QUOTA' });
  });

  it('never lets concurrent people pass the account pool or the account minute cap', async () => {
    await seed([5, 5, 5, 5]);
    await setAccount('openrouter', 'day', 44); // one free answer left for the whole account
    const day = await Promise.all([1, 2, 3].map((n) => attempt(member(n))));
    expect(codes(day)).toEqual(['LOCAL_QUOTA', 'LOCAL_QUOTA', 'ok']);
    expect(await accountDay()).toBe(45);

    await seed([5, 5, 5, 5]);
    await setAccount('openrouter', 'minute', 9); // one attempt left this minute for everyone
    const minute = await Promise.all([owner, member(1), member(2)].map((p) => attempt(p)));
    expect(codes(minute)).toEqual(['LOCAL_QUOTA', 'LOCAL_QUOTA', 'ok']);
    expect((await attempt(member(3), { now: NOW + 60_000 })).ok).toBe(true);
  });

  it("does not give a deleted member's attempts back to today's pool", async () => {
    await seed([5]);
    for (let i = 0; i < 3; i += 1) expect((await attemptAndFinish(member(1))).ok).toBe(true);
    expect(await accountDay()).toBe(3);
    await env.DB.prepare('DELETE FROM owners WHERE id = ?1').bind(member(1).id).run();
    expect(await accountDay()).toBe(3);
    expect(
      await env.DB.prepare('SELECT COUNT(*) AS n FROM usage_buckets WHERE owner_id = ?1')
        .bind(member(1).id)
        .first(),
    ).toEqual({ n: 0 });
  });
});

describe('account settings API and usage (T90)', () => {
  async function call(
    method: string,
    path: string,
    sub = OWNER_SUB,
    body?: unknown,
    email?: string,
    workerEnv: typeof env = env,
  ) {
    const h = new Headers({
      'cf-access-jwt-assertion': await signer.sign(email ? { email } : {}, { subject: sub }),
    });
    if (method !== 'GET') {
      h.set('origin', APP_ORIGIN);
      h.set('content-type', 'application/json');
    }
    const init: RequestInit = { method, headers: h };
    if (body !== undefined) init.body = JSON.stringify(body);
    const res = await handleRequest(new Request(`${HOST}${path}`, init), workerEnv, {
      getKey: signer.getKey,
    });
    const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
    return { status: res.status, data: json.data, code: json.error?.code };
  }

  beforeEach(() => seed([10, 5]));

  it('T158: a raised DAILY_ATTEMPT_LIMIT lets the pool grow up to 1,000 and no further', async () => {
    const raised = { ...env, DAILY_ATTEMPT_LIMIT: '950' };
    const got = await call('GET', '/api/v1/admin/account-settings', OWNER_SUB, undefined, undefined, raised);
    expect(got.data?.pool_max).toBe(950);
    expect(
      (
        await call(
          'PATCH',
          '/api/v1/admin/account-settings',
          OWNER_SUB,
          { free_daily_pool: 951, expected_revision: 0 },
          undefined,
          raised,
        )
      ).code,
    ).toBe('VALIDATION');
    const saved = await call(
      'PATCH',
      '/api/v1/admin/account-settings',
      OWNER_SUB,
      { free_daily_pool: 800, expected_revision: 0 },
      undefined,
      raised,
    );
    expect(saved.data?.free_daily_pool).toBe(800);
    expect(saved.data?.owner_reserve).toBe(785);
    // Above the schema's 1,000 the configuration is clamped, never trusted.
    const huge = { ...env, DAILY_ATTEMPT_LIMIT: '5000' };
    expect(
      (await call('GET', '/api/v1/admin/account-settings', OWNER_SUB, undefined, undefined, huge)).data
        ?.pool_max,
    ).toBe(1_000);
  });

  it('reports and edits the pool and the concurrency cap with revisions and bounds', async () => {
    const got = await call('GET', '/api/v1/admin/account-settings');
    expect(got.data).toEqual({
      free_daily_pool: 45,
      pool_max: 45,
      effective_pool: 45,
      assigned: 15,
      owner_reserve: 30,
      max_concurrent_generations: 3,
      updated_at: 0,
      revision: 0,
    });
    for (const body of [
      { free_daily_pool: 46, expected_revision: 0 },
      { free_daily_pool: 0, expected_revision: 0 },
      { max_concurrent_generations: 4, expected_revision: 0 },
      { max_concurrent_generations: 0, expected_revision: 0 },
      { expected_revision: 0 },
      { free_daily_pool: 20, expected_revision: 0, extra: 1 },
    ]) {
      expect((await call('PATCH', '/api/v1/admin/account-settings', OWNER_SUB, body)).code).toBe(
        'VALIDATION',
      );
    }
    expect(
      (
        await call('PATCH', '/api/v1/admin/account-settings', OWNER_SUB, {
          free_daily_pool: 14,
          expected_revision: 0,
        })
      ).code,
    ).toBe('POOL_EXCEEDED');
    const lowered = await call('PATCH', '/api/v1/admin/account-settings', OWNER_SUB, {
      free_daily_pool: 20,
      max_concurrent_generations: 2,
      expected_revision: 0,
    });
    expect(lowered.data).toMatchObject({
      free_daily_pool: 20,
      owner_reserve: 5,
      max_concurrent_generations: 2,
      revision: 1,
    });
    expect(
      (
        await call('PATCH', '/api/v1/admin/account-settings', OWNER_SUB, {
          free_daily_pool: 30,
          expected_revision: 0,
        })
      ).code,
    ).toBe('REVISION_CONFLICT');
    // Invitations and raised shares now fit the stored pool of 20 (15 assigned).
    const invite = await call('POST', '/api/v1/admin/members', OWNER_SUB, {
      id: crypto.randomUUID(),
      email: 'new@example.com',
      display_name: '',
      daily_free_limit: 6,
    });
    expect(invite.code).toBe('POOL_EXCEEDED');
    const list = await call('GET', '/api/v1/admin/members');
    expect(list.data?.pool).toEqual({ daily_pool: 20, assigned: 15, owner_reserve: 5, max_members: 25 });
  });

  it('is owner-only', async () => {
    const asMember = await call(
      'GET',
      '/api/v1/admin/account-settings',
      'sub-m1',
      undefined,
      'm1@example.com',
    );
    expect([asMember.status, asMember.code]).toEqual([403, 'FORBIDDEN']);
    const patch = await call(
      'PATCH',
      '/api/v1/admin/account-settings',
      'sub-m1',
      { free_daily_pool: 1, expected_revision: 0 },
      'm1@example.com',
    );
    expect([patch.status, patch.code]).toEqual([403, 'FORBIDDEN']);
    expect(await env.DB.prepare('SELECT free_daily_pool FROM account_settings').first()).toEqual({
      free_daily_pool: 45,
    });
  });

  it("shows each person what they can still use: a member's share, the owner's remainder", async () => {
    const today = utcDayStart(Date.now());
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'openrouter', 'day', ?2, 4, ?2)",
      ).bind(member(1).id, today),
      env.DB.prepare(
        "INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'openrouter', 'day', ?2, 2, ?2)",
      ).bind(OWNER, today),
      env.DB.prepare(
        "INSERT INTO account_usage_buckets (provider_id, kind, bucket_start, attempts, updated_at) VALUES ('openrouter', 'day', ?1, 6, ?1)",
      ).bind(today),
    ]);
    const mine = await call('GET', '/api/v1/usage', 'sub-m1', undefined, 'm1@example.com');
    expect(mine.data).toMatchObject({
      attempts: 4,
      local_limit: 10,
      share: { used: 4, limit: 10 },
      providers: [{ provider_id: 'openrouter', attempts: 4, local_limit: 10 }],
    });
    const owners = await call('GET', '/api/v1/usage');
    // Pool 45 − assigned 15 = 30 for the owner, 2 used.
    expect(owners.data).toMatchObject({ attempts: 2, local_limit: 30, share: null });
  });
});
