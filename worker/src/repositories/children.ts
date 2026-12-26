/**
 * The owner's site bots (T152, migration 0026). A child call takes the owner's model lease and free quota
 * like any other call of the owner, plus the child's own daily count, all in one batch before any provider
 * request. Only counts are stored: never a question, an answer or who asked.
 */
import { CHILDREN, type ChildDto, type ChildId } from '../../../shared/contracts/children';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { MINUTE_LIMIT, USAGE_RETENTION_MS, utcDayStart, utcMinuteStart } from '../services/quota';
import { abortUnless, guardedBatch } from './agent/guard';
import { accountBucketIncrement, freeDayOkSql, minuteOkSql, slotOkSql } from './quotaSql';

async function storage<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

export type ChildState = Omit<ChildDto, 'connected'>;

/** Every known child; one without a row has never been switched on. */
export async function readChildren(db: D1Database, now: number): Promise<ChildState[]> {
  const { results } = await storage(
    db
      .prepare(
        `SELECT c.id, c.enabled, c.daily_limit, c.revision, COALESCE(u.attempts, 0) AS used
           FROM children c LEFT JOIN child_usage u ON u.child_id = c.id AND u.day = ?1`,
      )
      .bind(utcDayStart(now))
      .all<{ id: string; enabled: number; daily_limit: number; revision: number; used: number }>(),
  );
  return CHILDREN.map(({ id, name }) => {
    const row = results.find((r) => r.id === id);
    return {
      id,
      name,
      enabled: row?.enabled === 1,
      daily_limit: row?.daily_limit ?? LIMITS.childDailyDefault,
      used_today: row?.used ?? 0,
      revision: row?.revision ?? 0,
    };
  });
}

export async function readChild(db: D1Database, id: ChildId, now: number): Promise<ChildState> {
  const child = (await readChildren(db, now)).find((c) => c.id === id);
  if (!child) throw new ApiError('NOT_FOUND');
  return child;
}

/** Revision-guarded; the first change creates the row (revision 0 stands for "no row yet"). */
export async function updateChild(
  db: D1Database,
  id: ChildId,
  patch: { enabled?: boolean; daily_limit?: number; expected_revision: number },
  now: number,
): Promise<void> {
  const row = await storage(
    db
      .prepare(
        `INSERT INTO children (id, enabled, daily_limit, revision, updated_at)
         SELECT ?1, COALESCE(?2, 0), COALESCE(?3, ${LIMITS.childDailyDefault}), 1, ?5
          WHERE ?4 = 0 OR EXISTS (SELECT 1 FROM children WHERE id = ?1)
         ON CONFLICT (id) DO UPDATE
            SET enabled = COALESCE(?2, enabled), daily_limit = COALESCE(?3, daily_limit),
                revision = revision + 1, updated_at = max(updated_at, ?5)
          WHERE revision = ?4
         RETURNING id`,
      )
      .bind(
        id,
        patch.enabled === undefined ? null : Number(patch.enabled),
        patch.daily_limit ?? null,
        patch.expected_revision,
        now,
      )
      .first(),
  );
  if (!row) throw new ApiError('REVISION_CONFLICT');
}

export async function accountOwnerId(db: D1Database): Promise<string> {
  const row = await storage(
    db.prepare("SELECT id FROM owners WHERE role = 'owner' AND status = 'active'").first<{ id: string }>(),
  );
  if (!row) throw new ApiError('FORBIDDEN');
  return row.id;
}

export async function sharedNoteCount(db: D1Database, ownerId: string): Promise<number> {
  const row = await storage(
    db
      .prepare('SELECT COUNT(*) AS n FROM knowledge_notes WHERE owner_id = ?1 AND shared = 1')
      .bind(ownerId)
      .first<{ n: number }>(),
  );
  return row?.n ?? 0;
}

export interface ChildCall {
  ownerId: string;
  child: ChildId;
  /** Server-made ID that holds the owner's lease. */
  callId: string;
  providerId: string;
  providerCap: number;
  poolCap: number;
  now: number;
}

/** Lease + child count + free quota, or nothing at all. */
export async function reserveChildCall(db: D1Database, r: ChildCall): Promise<boolean> {
  const day = utcDayStart(r.now);
  const minute = utcMinuteStart(r.now);
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND role = 'owner' AND status = 'active'
                AND (lease_request_id IS NULL OR lease_expires_at <= ?2))
       AND EXISTS (SELECT 1 FROM children c WHERE c.id = ?3 AND c.enabled = 1
                AND COALESCE((SELECT attempts FROM child_usage WHERE child_id = ?3 AND day = ?4), 0) < c.daily_limit)
       AND ${freeDayOkSql({ owner: 1, provider: 5, day: 4, providerCap: 6, poolCap: 7 })}
       AND ${minuteOkSql({ minute: 8, minuteCap: 9 })}
       AND ${slotOkSql({ owner: 1, now: 2 })}`,
      r.ownerId,
      r.now,
      r.child,
      day,
      r.providerId,
      r.providerCap,
      r.poolCap,
      minute,
      MINUTE_LIMIT,
    ),
    db
      .prepare('UPDATE owners SET lease_request_id = ?2, lease_expires_at = ?3 WHERE id = ?1')
      .bind(r.ownerId, r.callId, r.now + LIMITS.modelLeaseMs),
    db
      .prepare(
        `INSERT INTO child_usage (child_id, day, attempts) VALUES (?1, ?2, 1)
         ON CONFLICT (child_id, day) DO UPDATE SET attempts = attempts + 1`,
      )
      .bind(r.child, day),
    db
      .prepare('DELETE FROM child_usage WHERE child_id = ?1 AND day < ?2')
      .bind(r.child, day - USAGE_RETENTION_MS),
    ...(['day', 'minute'] as const).flatMap((kind) => {
      const bucket = kind === 'day' ? day : minute;
      return [
        db
          .prepare(
            `INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
             VALUES (?1, ?2, ?3, ?4, 1, ?5)
             ON CONFLICT (owner_id, provider_id, kind, bucket_start)
             DO UPDATE SET attempts = attempts + 1, updated_at = max(updated_at, excluded.updated_at)`,
          )
          .bind(r.ownerId, r.providerId, kind, bucket, r.now),
        accountBucketIncrement(db, '1', [r.providerId, kind, bucket, r.now], {
          provider: 1,
          kind: 2,
          bucket: 3,
          now: 4,
        }),
      ];
    }),
  ]);
  return outcome.ok;
}

/** Why a reservation was refused, read afterwards for the error code only. */
export async function childBlocker(
  db: D1Database,
  r: ChildCall,
): Promise<'FORBIDDEN' | 'BUSY' | 'LOCAL_QUOTA'> {
  const child = await readChild(db, r.child, r.now);
  if (!child.enabled) return 'FORBIDDEN';
  if (child.used_today >= child.daily_limit) return 'LOCAL_QUOTA';
  const row = await storage(
    db
      .prepare(
        `SELECT (lease_request_id IS NULL OR lease_expires_at <= ?2) AND ${slotOkSql({ owner: 1, now: 2 })} AS open
           FROM owners WHERE id = ?1`,
      )
      .bind(r.ownerId, r.now)
      .first<{ open: number }>(),
  );
  return row?.open ? 'LOCAL_QUOTA' : 'BUSY';
}

export interface PaidChildCall {
  ownerId: string;
  child: ChildId;
  callId: string;
  /** Worst-case cost of this call, reserved before it is sent (micro-USD). */
  estimateMicroUsd: number;
  capMicroUsd: number;
  month: number;
  now: number;
}

/**
 * T163 (ADR18): lease + child count + account concurrency + the month's money, or nothing at all. The free
 * quota buckets are not touched: this call is paid by the owner's own child key, never by the free pool.
 */
export async function reservePaidChildCall(db: D1Database, r: PaidChildCall): Promise<boolean> {
  const day = utcDayStart(r.now);
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND role = 'owner' AND status = 'active'
                AND (lease_request_id IS NULL OR lease_expires_at <= ?2))
       AND EXISTS (SELECT 1 FROM children c WHERE c.id = ?3 AND c.enabled = 1
                AND COALESCE((SELECT attempts FROM child_usage WHERE child_id = ?3 AND day = ?4), 0) < c.daily_limit)
       AND COALESCE((SELECT reserved_micro_usd FROM child_spend WHERE month = ?5), 0) + ?6 <= ?7
       AND ${slotOkSql({ owner: 1, now: 2 })}`,
      r.ownerId,
      r.now,
      r.child,
      day,
      r.month,
      r.estimateMicroUsd,
      r.capMicroUsd,
    ),
    db
      .prepare('UPDATE owners SET lease_request_id = ?2, lease_expires_at = ?3 WHERE id = ?1')
      .bind(r.ownerId, r.callId, r.now + LIMITS.modelLeaseMs),
    db
      .prepare(
        `INSERT INTO child_usage (child_id, day, attempts) VALUES (?1, ?2, 1)
         ON CONFLICT (child_id, day) DO UPDATE SET attempts = attempts + 1`,
      )
      .bind(r.child, day),
    db
      .prepare('DELETE FROM child_usage WHERE child_id = ?1 AND day < ?2')
      .bind(r.child, day - USAGE_RETENTION_MS),
    db
      .prepare(
        `INSERT INTO child_spend (month, reserved_micro_usd, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (month) DO UPDATE SET reserved_micro_usd = reserved_micro_usd + excluded.reserved_micro_usd,
           updated_at = max(updated_at, excluded.updated_at)`,
      )
      .bind(r.month, r.estimateMicroUsd, r.now),
  ]);
  return outcome.ok;
}

/** Replaces the reservation with what the provider reported (or keeps it when it reported nothing). */
export async function settlePaidChildCall(
  db: D1Database,
  r: PaidChildCall,
  actualMicroUsd: number | null,
): Promise<void> {
  if (actualMicroUsd === null || actualMicroUsd === r.estimateMicroUsd) return;
  await storage(
    db
      .prepare(
        'UPDATE child_spend SET reserved_micro_usd = max(0, reserved_micro_usd - ?2 + ?3), updated_at = max(updated_at, ?4) WHERE month = ?1',
      )
      .bind(r.month, r.estimateMicroUsd, actualMicroUsd, r.now)
      .run(),
  );
}

/** This month's money for the paid child model, for Settings (micro-USD). */
export async function childSpendThisMonth(db: D1Database, month: number): Promise<number> {
  const row = await storage(
    db
      .prepare('SELECT reserved_micro_usd AS n FROM child_spend WHERE month = ?1')
      .bind(month)
      .first<{ n: number }>(),
  );
  return row?.n ?? 0;
}

/** Why a paid reservation was refused, read afterwards for the error code only. */
export async function paidChildBlocker(
  db: D1Database,
  r: PaidChildCall,
): Promise<'FORBIDDEN' | 'BUSY' | 'LOCAL_QUOTA'> {
  if ((await childSpendThisMonth(db, r.month)) + r.estimateMicroUsd > r.capMicroUsd) return 'LOCAL_QUOTA';
  return childBlocker(db, { ...r, providerId: 'gemini', providerCap: 0, poolCap: 0 });
}
