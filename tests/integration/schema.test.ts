import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { atomicBatch, snapshotRead } from '../../worker/src/repositories/db';
import { claimLease, readLease, releaseLease } from '../../worker/src/repositories/leases';
import { acceptanceLikeBatch, CONV_ID, OWNER_ID, seedConversation, seedOwner, uuid } from './helpers';

const db = env.DB;

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await db
    .prepare(sql)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? -1;
}

async function insertTurn(fields: Record<string, unknown>) {
  const base: Record<string, unknown> = {
    id: uuid(),
    request_id: uuid(),
    owner_id: OWNER_ID,
    conversation_id: CONV_ID,
    ordinal: 1,
    input_text: 'hello',
    requested_model: 'openrouter/free',
    created_at: 2_000,
    ...fields,
  };
  const cols = Object.keys(base);
  return db
    .prepare(`INSERT INTO turns (${cols.join(',')}) VALUES (${cols.map((_, i) => `?${i + 1}`).join(',')})`)
    .bind(...Object.values(base))
    .run();
}

describe('schema: migrations 0001-0005', () => {
  beforeEach(async () => {
    await seedOwner(db);
    await seedConversation(db);
  });

  it('applies all tables; D1 hides the engine version string', async () => {
    const tables = await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_%' ESCAPE '\\' ORDER BY name",
      )
      .all<{ name: string }>();
    const names = tables.results.map((r) => r.name);
    for (const t of ['owners', 'settings', 'conversations', 'turns', 'usage_buckets']) {
      expect(names).toContain(t);
    }
    await expect(db.prepare('SELECT sqlite_version()').first()).rejects.toThrow(/not authorized/);
  });

  it('allows exactly one owner (partial unique index since 0010)', async () => {
    await expect(
      db
        .prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)")
        .bind(uuid(), 'another-sub')
        .run(),
    ).rejects.toThrow(/constraint/i);
  });

  it('enforces settings enums and defaults (bn, system)', async () => {
    const s = await db.prepare('SELECT theme, locale, revision FROM settings').first();
    expect(s).toEqual({ theme: 'system', locale: 'bn', revision: 0 });
    await expect(db.prepare("UPDATE settings SET theme = 'neon'").run()).rejects.toThrow(/CHECK/);
    await expect(db.prepare("UPDATE settings SET locale = 'fr'").run()).rejects.toThrow(/CHECK/);
  });

  it('bounds conversation titles by Unicode characters, not bytes', async () => {
    const bangla120 = 'ক'.repeat(120);
    await db.prepare('UPDATE conversations SET title = ?1').bind(bangla120).run();
    await expect(
      db.prepare('UPDATE conversations SET title = ?1').bind(`${bangla120}খ`).run(),
    ).rejects.toThrow(/CHECK/);
    await expect(db.prepare("UPDATE conversations SET title = '  padded  '").run()).rejects.toThrow(/CHECK/);
    await expect(db.prepare("UPDATE conversations SET title = ''").run()).rejects.toThrow(/CHECK/);
  });

  it('enforces turn state invariants', async () => {
    // completed requires non-empty output and finished_at
    await expect(insertTurn({ status: 'completed', output_text: '', finished_at: 3_000 })).rejects.toThrow(
      /CHECK/,
    );
    await expect(insertTurn({ status: 'completed', output_text: 'ok' })).rejects.toThrow(/CHECK/);
    // failed/interrupted require a safe error code
    await expect(insertTurn({ status: 'failed', finished_at: 3_000 })).rejects.toThrow(/CHECK/);
    // active states must not carry finished_at
    await expect(insertTurn({ status: 'accepted', finished_at: 3_000 })).rejects.toThrow(/CHECK/);
    // blank (whitespace/newline-only) prompt rejected
    await expect(insertTurn({ input_text: ' \n\t ' })).rejects.toThrow(/CHECK/);
    // prompt and output length caps (Unicode chars)
    await expect(insertTurn({ input_text: 'অ'.repeat(12_001) })).rejects.toThrow(/CHECK/);
    await insertTurn({
      input_text: 'অ'.repeat(12_000),
      status: 'completed',
      output_text: 'x',
      finished_at: 3_000,
    });
    // provider enum from migration 0005
    await expect(
      insertTurn({
        ordinal: 2,
        provider_id: 'paid-provider',
        status: 'failed',
        error_code: 'X',
        finished_at: 3_000,
      }),
    ).rejects.toThrow(/CHECK/);
    const row = await db.prepare('SELECT provider_id FROM turns').first<{ provider_id: string }>();
    expect(row?.provider_id).toBe('openrouter');
  });

  it('rejects a turn whose owner does not match its conversation (composite FK)', async () => {
    await expect(insertTurn({ owner_id: uuid() })).rejects.toThrow(/FOREIGN KEY/);
  });

  it('allows at most one active turn per owner (partial unique index)', async () => {
    const otherConv = uuid();
    await seedConversation(db, otherConv);
    await insertTurn({ status: 'accepted' });
    await expect(insertTurn({ conversation_id: otherConv, status: 'dispatching' })).rejects.toThrow(/UNIQUE/);
    await db.prepare("UPDATE turns SET status = 'completed', output_text = 'done', finished_at = 3000").run();
    await insertTurn({ conversation_id: otherConv, status: 'accepted' });
    expect(await count("SELECT count(*) AS n FROM turns WHERE status IN ('accepted','dispatching')")).toBe(1);
  });

  it('hard-deletes turns with their conversation and nulls retry links', async () => {
    const first = uuid();
    await insertTurn({ id: first, status: 'failed', error_code: 'PROVIDER_ERROR', finished_at: 3_000 });
    const otherConv = uuid();
    await seedConversation(db, otherConv);
    await insertTurn({
      conversation_id: otherConv,
      retry_of: first,
      status: 'failed',
      error_code: 'X',
      finished_at: 3_000,
    });
    await db.prepare('DELETE FROM conversations WHERE id = ?1').bind(CONV_ID).run();
    expect(await count('SELECT count(*) AS n FROM turns WHERE conversation_id = ?1', CONV_ID)).toBe(0);
    const retry = await db.prepare('SELECT retry_of FROM turns').first<{ retry_of: string | null }>();
    expect(retry?.retry_of).toBeNull();
  });

  it('keys usage buckets by owner, provider, kind and bucket start', async () => {
    const ins = (provider: string, kind: string) =>
      db
        .prepare(
          'INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, updated_at) VALUES (?1, ?2, ?3, 0, 0)',
        )
        .bind(OWNER_ID, provider, kind)
        .run();
    await ins('openrouter', 'day');
    await ins('groq', 'day');
    await ins('openrouter', 'minute');
    await expect(ins('openrouter', 'day')).rejects.toThrow(/UNIQUE|PRIMARY/);
    await expect(ins('openrouter', 'week')).rejects.toThrow(/CHECK/);
    // deleting a conversation never resets quota
    await db.prepare('DELETE FROM conversations').run();
    expect(await count('SELECT count(*) AS n FROM usage_buckets')).toBe(3);
  });
});

describe('repository primitives: atomic batches and the model lease', () => {
  beforeEach(async () => {
    await seedOwner(db);
    await seedConversation(db);
  });

  it('rolls back an earlier lease claim when a later statement violates a constraint', async () => {
    const existing = uuid();
    await insertTurn({ request_id: existing, status: 'failed', error_code: 'X', finished_at: 3_000 });
    const batch = acceptanceLikeBatch(db, {
      requestId: existing,
      ordinal: 2,
      now: 5_000,
      expectedRevision: 0,
    });
    await expect(atomicBatch(db, batch)).rejects.toThrow(/UNIQUE/);
    expect(await readLease(db, OWNER_ID)).toEqual({ requestId: null, expiresAt: null });
    expect(await count('SELECT revision AS n FROM conversations WHERE id = ?1', CONV_ID)).toBe(0);
  });

  it('persists nothing for a request that loses the lease', async () => {
    const holder = uuid();
    await db.batch([claimLease(db, OWNER_ID, holder, 5_000, 120_000)]);
    const loser = uuid();
    const out = await atomicBatch(
      db,
      acceptanceLikeBatch(db, { requestId: loser, ordinal: 1, now: 6_000, expectedRevision: 0 }),
    );
    expect(out.changes).toEqual([0, 0, 0]);
    expect(await count('SELECT count(*) AS n FROM turns')).toBe(0);
    expect((await readLease(db, OWNER_ID))?.requestId).toBe(holder);
  });

  it('rejects a stale conversation revision without inserting a turn', async () => {
    const out = await atomicBatch(
      db,
      acceptanceLikeBatch(db, { requestId: uuid(), ordinal: 1, now: 5_000, expectedRevision: 7 }),
    );
    // The lease claim itself may win, but no dependent write happens; caller must release it (T10 maps 409).
    expect(out.changes.slice(1)).toEqual([0, 0]);
    expect(await count('SELECT count(*) AS n FROM turns')).toBe(0);
  });

  it('lets an expired lease be reclaimed and only the holder release it', async () => {
    const first = uuid();
    await db.batch([claimLease(db, OWNER_ID, first, 1_000, 120_000)]);
    const second = uuid();
    const early = await atomicBatch(db, [claimLease(db, OWNER_ID, second, 100_000, 120_000)]);
    expect(early.changes[0]).toBe(0);
    const late = await atomicBatch(db, [claimLease(db, OWNER_ID, second, 121_000, 120_000)]);
    expect(late.changes[0]).toBe(1);
    const staleRelease = await atomicBatch(db, [releaseLease(db, OWNER_ID, first)]);
    expect(staleRelease.changes[0]).toBe(0);
    expect((await readLease(db, OWNER_ID))?.requestId).toBe(second);
    const ownRelease = await atomicBatch(db, [releaseLease(db, OWNER_ID, second)]);
    expect(ownRelease.changes[0]).toBe(1);
    expect(await readLease(db, OWNER_ID)).toEqual({ requestId: null, expiresAt: null });
  });

  it('accepts exactly one of several concurrent acceptance batches', async () => {
    const requests = Array.from({ length: 6 }, () => uuid());
    const outcomes = await Promise.allSettled(
      requests.map((requestId) =>
        atomicBatch(db, acceptanceLikeBatch(db, { requestId, ordinal: 1, now: 9_000, expectedRevision: 0 })),
      ),
    );
    const winners = outcomes.filter((o) => o.status === 'fulfilled' && o.value.changes[1] === 1);
    expect(winners).toHaveLength(1);
    expect(await count('SELECT count(*) AS n FROM turns')).toBe(1);
    const turn = await db.prepare('SELECT request_id FROM turns').first<{ request_id: string }>();
    expect((await readLease(db, OWNER_ID))?.requestId).toBe(turn?.request_id);
    expect(await count('SELECT revision AS n FROM conversations WHERE id = ?1', CONV_ID)).toBe(1);
  });

  it('reads a consistent multi-table snapshot in one batch', async () => {
    const [settings, conversations, turns] = await snapshotRead(db, [
      db.prepare('SELECT theme, locale FROM settings WHERE owner_id = ?1').bind(OWNER_ID),
      db.prepare('SELECT id FROM conversations WHERE owner_id = ?1').bind(OWNER_ID),
      db
        .prepare("SELECT id FROM turns WHERE owner_id = ?1 AND status NOT IN ('accepted','dispatching')")
        .bind(OWNER_ID),
    ]);
    expect(settings?.results).toHaveLength(1);
    expect(conversations?.results).toHaveLength(1);
    expect(turns?.results).toHaveLength(0);
  });
});
