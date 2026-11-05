import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { handleRequest } from '../../worker/src/index';
import { deleteConversation } from '../../worker/src/repositories/conversations';
import { readLease, releaseLease } from '../../worker/src/repositories/leases';
import {
  markDispatching,
  recoverStaleTurns,
  reserveTurn,
  STALE_TURN_ERROR,
  type Acceptance,
} from '../../worker/src/repositories/turns';
import type { TurnRequest } from '../../worker/src/validation/turns';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CONV_A = '00000000-0000-4000-8000-00000000000a';
const CONV_B = '00000000-0000-4000-8000-00000000000b';
const NOW = Date.UTC(2026, 9, 31, 10, 0, 30);
const DAY = Date.UTC(2026, 9, 31);
const MINUTE = Date.UTC(2026, 9, 31, 10, 0);
const LIMIT = 45;

function req(over: Partial<TurnRequest> = {}): TurnRequest {
  return {
    requestId: crypto.randomUUID(),
    text: 'বাজেট বিশ্লেষণ করুন 🙂',
    modelId: 'openrouter/free',
    providerId: 'openrouter',
    expectedRevision: 0,
    retryOf: null,
    attachments: [],
    ...over,
  };
}

const reserve = (r: TurnRequest, conv = CONV_A, now = NOW, dailyLimit = LIMIT) =>
  reserveTurn(env.DB, OWNER, conv, r, { now, limits: { providerCap: dailyLimit, poolCap: dailyLimit } });

async function settle(p: Promise<Acceptance>) {
  try {
    return { ok: true as const, value: await p };
  } catch (err) {
    return { ok: false as const, code: (err as { code?: string }).code };
  }
}

async function scalar(sql: string, ...binds: unknown[]): Promise<unknown> {
  const row = await env.DB.prepare(sql)
    .bind(...binds)
    .first<Record<string, unknown>>();
  return row ? Object.values(row)[0] : null;
}

const turnCount = () => scalar('SELECT COUNT(*) FROM turns');
const dayUsage = () =>
  scalar("SELECT COALESCE(SUM(attempts),0) FROM usage_buckets WHERE kind='day' AND bucket_start=?1", DAY);
const revisionOf = (conv: string) => scalar('SELECT revision FROM conversations WHERE id = ?1', conv);

/** Simulates T12 finalization so the next acceptance can proceed. */
async function finish(a: Acceptance, requestId: string, now = NOW + 1_000) {
  await env.DB.batch([
    env.DB.prepare(
      "UPDATE turns SET status = 'completed', output_text = 'উত্তর', finished_at = ?2 WHERE id = ?1",
    ).bind(a.turn.id, now),
    releaseLease(env.DB, OWNER, requestId),
  ]);
}

/** The owner's attempts, also counted for the account as acceptance does (T90). */
async function setUsage(provider: string, kind: 'day' | 'minute', start: number, attempts: number) {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?4)`,
    ).bind(OWNER, provider, kind, start, attempts),
    env.DB.prepare(
      `INSERT INTO account_usage_buckets (provider_id, kind, bucket_start, attempts, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?3)`,
    ).bind(provider, kind, start, attempts),
  ]);
}

describe('turn reservation and local quota (T10)', () => {
  beforeEach(async () => {
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'A', 1, 1), (?3, ?2, 'B', 1, 1)",
      ).bind(CONV_A, OWNER, CONV_B),
    ]);
  });

  it('accepts atomically: turn, lease, revision and day/minute buckets', async () => {
    const r = req();
    const a = await reserve(r);
    expect(a.replay).toBe(false);
    expect(a.conversationRevision).toBe(1);
    expect(a.turn).toMatchObject({
      conversation_id: CONV_A,
      input_text: r.text,
      requested_model: 'openrouter/free',
      provider_id: 'openrouter',
      status: 'accepted',
      output_text: '',
      finished_at: null,
      retry_of: null,
      created_at: NOW,
    });
    expect(await readLease(env.DB, OWNER)).toEqual({ requestId: r.requestId, expiresAt: NOW + 120_000 });
    expect(await scalar('SELECT ordinal FROM turns WHERE id = ?1', a.turn.id)).toBe(1);
    expect(await dayUsage()).toBe(1);
    expect(
      await scalar("SELECT attempts FROM usage_buckets WHERE kind='minute' AND bucket_start=?1", MINUTE),
    ).toBe(1);
  });

  it('allocates increasing ordinals and rejects a second turn while the lease is live (BUSY)', async () => {
    const r1 = req();
    const a1 = await reserve(r1);
    const busy = await settle(reserve(req({ expectedRevision: 1 }), CONV_A, NOW + 5));
    expect(busy).toEqual({ ok: false, code: 'BUSY' });
    expect(await turnCount()).toBe(1);
    expect(await dayUsage()).toBe(1);

    await finish(a1, r1.requestId);
    const a2 = await reserve(req({ expectedRevision: 1 }), CONV_A, NOW + 2_000);
    expect(await scalar('SELECT ordinal FROM turns WHERE id = ?1', a2.turn.id)).toBe(2);
    expect(a2.conversationRevision).toBe(2);
  });

  it('replays an identical duplicate request_id without a new dispatch or quota use', async () => {
    const r = req();
    const first = await reserve(r);
    await finish(first, r.requestId);
    const again = await reserve(r, CONV_A, NOW + 9_000);
    expect(again.replay).toBe(true);
    expect(again.turn.id).toBe(first.turn.id);
    expect(again.turn.status).toBe('completed');
    expect(await turnCount()).toBe(1);
    expect(await dayUsage()).toBe(1);
  });

  it.each([
    ['text', { text: 'অন্য প্রশ্ন' }],
    ['model', { modelId: 'vendor/other:free' }],
    ['provider', { providerId: 'groq' as const }],
    ['retry_of', { retryOf: '00000000-0000-4000-8000-0000000000ff' }],
  ])('rejects a reused request_id with a different %s (IDEMPOTENCY_CONFLICT)', async (_n, change) => {
    const r = req();
    await reserve(r);
    expect(await settle(reserve({ ...r, ...change }))).toEqual({ ok: false, code: 'IDEMPOTENCY_CONFLICT' });
    expect(await turnCount()).toBe(1);
  });

  it('rejects a reused request_id against a different conversation', async () => {
    const r = req();
    await reserve(r);
    expect(await settle(reserve(r, CONV_B))).toEqual({ ok: false, code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('lets exactly one of six concurrent devices dispatch', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () => settle(reserve(req()))));
    const accepted = results.filter((x) => x.ok && !x.value.replay);
    expect(accepted).toHaveLength(1);
    for (const r of results.filter((x) => !x.ok)) expect(['BUSY', 'REVISION_CONFLICT']).toContain(r.code);
    expect(await turnCount()).toBe(1);
    expect(await dayUsage()).toBe(1);
    expect(await revisionOf(CONV_A)).toBe(1);
  });

  it('resolves six concurrent duplicates of one request_id to a single accepted turn', async () => {
    const r = req();
    const results = await Promise.all(Array.from({ length: 6 }, () => settle(reserve(r))));
    expect(results.every((x) => x.ok)).toBe(true);
    const values = results.flatMap((x) => (x.ok ? [x.value] : []));
    expect(new Set(values.map((v) => v.turn.id)).size).toBe(1);
    expect(values.filter((v) => !v.replay)).toHaveLength(1);
    expect(await turnCount()).toBe(1);
    expect(await dayUsage()).toBe(1);
  });

  it('rejects a stale expected revision and an unknown conversation without writing', async () => {
    expect(await settle(reserve(req({ expectedRevision: 3 })))).toEqual({
      ok: false,
      code: 'REVISION_CONFLICT',
    });
    expect(await settle(reserve(req(), '00000000-0000-4000-8000-0000000000ee'))).toEqual({
      ok: false,
      code: 'NOT_FOUND',
    });
    expect(await turnCount()).toBe(0);
    expect(await dayUsage()).toBe(0);
    expect(await readLease(env.DB, OWNER)).toEqual({ requestId: null, expiresAt: null });
  });

  it('enforces the UTC daily cap per provider (LOCAL_QUOTA); other providers do not consume it (T95)', async () => {
    await setUsage('openrouter', 'day', DAY, 45);
    await setUsage('groq', 'day', DAY, 5);
    expect(await settle(reserve(req()))).toEqual({ ok: false, code: 'LOCAL_QUOTA' });
    expect(await turnCount()).toBe(0);
    expect(await readLease(env.DB, OWNER)).toEqual({ requestId: null, expiresAt: null });
    // 40 OpenRouter attempts stay below its own cap even though another provider used 5.
    await env.DB.batch([
      env.DB.prepare("UPDATE usage_buckets SET attempts = 40 WHERE provider_id = 'openrouter'"),
      env.DB.prepare("UPDATE account_usage_buckets SET attempts = 40 WHERE provider_id = 'openrouter'"),
    ]);
    expect((await reserve(req())).replay).toBe(false);
    await env.DB.prepare('DELETE FROM turns').run();
    await env.DB.prepare('UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL').run();
    await env.DB.prepare('UPDATE conversations SET revision = 0').run();
    // Next UTC day starts a fresh bucket.
    const tomorrow = DAY + 86_400_000 + 5_000;
    expect((await reserve(req(), CONV_A, tomorrow)).replay).toBe(false);
  });

  it('applies a lower operator daily limit', async () => {
    await setUsage('openrouter', 'day', DAY, 10);
    expect(await settle(reserve(req(), CONV_A, NOW, 10))).toEqual({ ok: false, code: 'LOCAL_QUOTA' });
  });

  it('enforces 10 attempts per UTC minute', async () => {
    await setUsage('openrouter', 'minute', MINUTE, 10);
    expect(await settle(reserve(req()))).toEqual({ ok: false, code: 'LOCAL_QUOTA' });
    expect((await reserve(req(), CONV_A, MINUTE + 60_000)).replay).toBe(false);
  });

  it('never resets quota when the conversation is deleted', async () => {
    const r = req();
    const a = await reserve(r);
    await finish(a, r.requestId);
    await deleteConversation(env.DB, OWNER, CONV_A, 1, NOW + 2_000);
    expect(await turnCount()).toBe(0);
    expect(await dayUsage()).toBe(1);
  });

  it('recovers a stale turn (expired lease) as interrupted without replaying, keeping its attempt', async () => {
    const r1 = req();
    const stale = await reserve(r1);
    const later = NOW + 120_001;
    const a2 = await reserve(req(), CONV_B, later);
    expect(a2.replay).toBe(false);
    const old = await env.DB.prepare('SELECT status, error_code, finished_at FROM turns WHERE id = ?1')
      .bind(stale.turn.id)
      .first();
    expect(old).toEqual({ status: 'interrupted', error_code: STALE_TURN_ERROR, finished_at: later });
    expect(await revisionOf(CONV_A)).toBe(2);
    expect(await dayUsage()).toBe(2);
    expect(await turnCount()).toBe(2);
  });

  it('makes a device holding the pre-recovery revision refresh (409) after stale recovery', async () => {
    await reserve(req());
    const res = await settle(reserve(req({ expectedRevision: 1 }), CONV_A, NOW + 120_001));
    expect(res).toEqual({ ok: false, code: 'REVISION_CONFLICT' });
    expect(await scalar("SELECT COUNT(*) FROM turns WHERE status = 'interrupted'")).toBe(1);
    expect((await reserve(req({ expectedRevision: 2 }), CONV_A, NOW + 120_002)).replay).toBe(false);
  });

  it('does not recover a turn whose lease is still live', async () => {
    await reserve(req());
    expect(await recoverStaleTurns(env.DB, OWNER, NOW + 119_999)).toBe(0);
    expect(await scalar("SELECT COUNT(*) FROM turns WHERE status = 'accepted'")).toBe(1);
  });

  it('recovers an active turn that does not hold the lease', async () => {
    await reserve(req());
    await env.DB.prepare('UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL').run();
    expect(await recoverStaleTurns(env.DB, OWNER, NOW + 1)).toBe(1);
  });

  it('accepts retry_of only for a terminal turn in the same conversation', async () => {
    const r1 = req();
    const a1 = await reserve(r1);
    await finish(a1, r1.requestId);
    const retry = await reserve(req({ expectedRevision: 1, retryOf: a1.turn.id }), CONV_A, NOW + 2_000);
    expect(retry.turn.retry_of).toBe(a1.turn.id);
    await env.DB.prepare('UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL').run();
    await env.DB.prepare(
      "UPDATE turns SET status='failed', error_code='PROVIDER_ERROR', finished_at=?1 WHERE id=?2",
    )
      .bind(NOW + 3_000, retry.turn.id)
      .run();
    expect(await settle(reserve(req({ retryOf: a1.turn.id }), CONV_B, NOW + 4_000))).toEqual({
      ok: false,
      code: 'VALIDATION',
    });
    expect(
      await settle(
        reserve(
          req({ expectedRevision: 2, retryOf: '00000000-0000-4000-8000-0000000000ff' }),
          CONV_A,
          NOW + 4_000,
        ),
      ),
    ).toEqual({ ok: false, code: 'VALIDATION' });
  });

  it('marks dispatching exactly once, only for the live lease holder', async () => {
    const r = req();
    const a = await reserve(r);
    expect(await markDispatching(env.DB, OWNER, a.turn.id, crypto.randomUUID(), NOW + 1)).toBe(false);
    expect(await markDispatching(env.DB, OWNER, a.turn.id, r.requestId, NOW + 120_000)).toBe(false);
    expect(await markDispatching(env.DB, OWNER, a.turn.id, r.requestId, NOW + 1)).toBe(true);
    expect(await markDispatching(env.DB, OWNER, a.turn.id, r.requestId, NOW + 2)).toBe(false);
    expect(await scalar('SELECT status FROM turns WHERE id = ?1', a.turn.id)).toBe('dispatching');
  });
});

describe('GET /api/v1/usage (T10)', () => {
  let signer: TestSigner;
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await resetDb(env.DB);
    await env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)")
      .bind(OWNER, OWNER_SUB)
      .run();
  });

  async function usage(token: string | null) {
    const headers = new Headers();
    if (token) headers.set('cf-access-jwt-assertion', token);
    const res = await handleRequest(
      new Request('https://rar-ai.example.workers.dev/api/v1/usage', { headers }),
      env,
      {
        getKey: signer.getKey,
      },
    );
    return { status: res.status, body: (await res.json()) as { data?: Record<string, unknown> } };
  }

  it("reports today's OpenRouter attempts and per-provider usage, and prunes rows older than 30 days", async () => {
    const today = Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth(), new Date().getUTCDate());
    await setUsage('openrouter', 'day', today, 3);
    await setUsage('groq', 'day', today, 2);
    await setUsage('openrouter', 'day', today - 31 * 86_400_000, 9);
    const res = await usage(await signer.sign({}));
    expect(res.status).toBe(200);
    expect(res.body.data).toEqual({
      utc_day: new Date(today).toISOString().slice(0, 10),
      attempts: 3,
      local_limit: 45,
      provider_limit_known: false,
      providers: [{ provider_id: 'openrouter', attempts: 3, local_limit: 45 }],
      share: null,
    });
    expect(await scalar('SELECT COUNT(*) FROM usage_buckets')).toBe(2);
    expect(await scalar('SELECT COUNT(*) FROM account_usage_buckets')).toBe(2);
  });

  it('requires a verified JWT', async () => {
    expect((await usage(null)).status).toBe(401);
  });
});
