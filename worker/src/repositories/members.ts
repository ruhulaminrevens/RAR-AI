/**
 * Owner-only member administration (docs/04_TRD.md ADR11). Every write is one
 * guarded statement, so concurrent admin requests cannot pass the member cap or
 * the free pool. Reads return counts and dates only, never anybody's content.
 */
import type { MemberDto, MemberPatch } from '../../../shared/contracts/admin';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { utcDayStart } from '../services/quota';

interface MemberRow {
  id: string;
  email: string;
  display_name: string;
  status: 'active' | 'suspended';
  daily_free_limit: number;
  used_today: number;
  bound: number;
  last_active_at: number | null;
  created_at: number;
  revision: number;
}

const MEMBER_COLUMNS = `o.id, o.email, o.display_name, o.status, o.daily_free_limit,
  (SELECT COALESCE(SUM(u.attempts), 0) FROM usage_buckets u
    WHERE u.owner_id = o.id AND u.kind = 'day' AND u.bucket_start = ?{day}) AS used_today,
  (o.access_sub IS NOT NULL) AS bound, o.last_active_at, o.created_at, o.revision`;

function columns(dayParam: number): string {
  return MEMBER_COLUMNS.replace('{day}', String(dayParam));
}

function toDto(row: MemberRow): MemberDto {
  return {
    id: row.id,
    email: row.email,
    display_name: row.display_name,
    status: row.status,
    daily_free_limit: row.daily_free_limit,
    used_today: row.used_today,
    bound: row.bound === 1,
    last_active_at: row.last_active_at,
    created_at: row.created_at,
    revision: row.revision,
  };
}

function storage<T>(promise: Promise<T>): Promise<T> {
  return promise.catch((err: unknown) => {
    throw err instanceof ApiError ? err : new ApiError('STORAGE_UNAVAILABLE');
  });
}

export async function listMembers(db: D1Database, now: number): Promise<MemberDto[]> {
  const res = await storage(
    db
      .prepare(`SELECT ${columns(1)} FROM owners o WHERE o.role = 'member' ORDER BY o.created_at, o.id`)
      .bind(utcDayStart(now))
      .all<MemberRow>(),
  );
  return res.results.map(toDto);
}

/** Sum of every member's daily limit (suspended members keep their share, so resuming never overflows). */
export async function assignedLimits(db: D1Database): Promise<number> {
  const row = await storage(
    db
      .prepare(`SELECT COALESCE(SUM(daily_free_limit), 0) AS n FROM owners WHERE role = 'member'`)
      .first<{ n: number }>(),
  );
  return row?.n ?? 0;
}

async function readMember(db: D1Database, id: string, now: number): Promise<MemberDto | null> {
  const row = await storage(
    db
      .prepare(`SELECT ${columns(2)} FROM owners o WHERE o.id = ?1 AND o.role = 'member'`)
      .bind(id, utcDayStart(now))
      .first<MemberRow>(),
  );
  return row ? toDto(row) : null;
}

export interface NewMember {
  id: string;
  email: string;
  display_name: string;
  daily_free_limit: number;
}

/**
 * Creates an invitation. A retry with the same id and body returns the existing
 * member (created: false). Misses are classified after the guarded insert.
 */
export async function createMember(
  db: D1Database,
  input: NewMember,
  pool: number,
  now: number,
): Promise<{ member: MemberDto; created: boolean }> {
  // One transaction: the guarded invitation plus the member's own settings row (defaults bn/system).
  const [insertRes] = await storage(
    db.batch([
      db
        .prepare(
          `INSERT INTO owners (id, email, display_name, role, status, daily_free_limit, revision, created_at)
           SELECT ?1, ?2, ?3, 'member', 'active', ?4, 0, ?5
            WHERE (SELECT COUNT(*) FROM owners WHERE role = 'member') < ?6
              AND (SELECT COALESCE(SUM(daily_free_limit), 0) FROM owners WHERE role = 'member') + ?4 <= ?7
           ON CONFLICT DO NOTHING
           RETURNING id`,
        )
        .bind(
          input.id,
          input.email,
          input.display_name,
          input.daily_free_limit,
          now,
          LIMITS.maxMembers,
          pool,
        ),
      db
        .prepare(
          `INSERT INTO settings (owner_id, updated_at)
           SELECT ?1, ?2 WHERE EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND role = 'member')
           ON CONFLICT DO NOTHING`,
        )
        .bind(input.id, now),
    ]),
  );
  const inserted = insertRes?.results[0] as { id: string } | undefined;
  if (inserted) {
    const member = await readMember(db, input.id, now);
    if (!member) throw new ApiError('STORAGE_UNAVAILABLE');
    return { member, created: true };
  }

  const [byId, byEmail, count] = await storage(
    db.batch([
      db
        .prepare('SELECT role, email, display_name, daily_free_limit FROM owners WHERE id = ?1')
        .bind(input.id),
      db.prepare('SELECT 1 AS hit FROM owners WHERE email = ?1').bind(input.email),
      db.prepare(`SELECT COUNT(*) AS n FROM owners WHERE role = 'member'`),
    ]),
  );
  const same = byId?.results[0] as
    { role: string; email: string | null; display_name: string; daily_free_limit: number } | undefined;
  if (same) {
    if (
      same.role === 'member' &&
      same.email === input.email &&
      same.display_name === input.display_name &&
      same.daily_free_limit === input.daily_free_limit
    ) {
      const member = await readMember(db, input.id, now);
      if (member) return { member, created: false };
    }
    throw new ApiError('IDEMPOTENCY_CONFLICT');
  }
  if ((byEmail?.results.length ?? 0) > 0) throw new ApiError('MEMBER_EXISTS');
  if (((count?.results[0] as { n: number } | undefined)?.n ?? 0) >= LIMITS.maxMembers)
    throw new ApiError('MEMBER_LIMIT');
  throw new ApiError('POOL_EXCEEDED');
}

async function classifyMiss(db: D1Database, id: string, expectedRevision: number): Promise<never> {
  const row = await storage(
    db
      .prepare(`SELECT revision FROM owners WHERE id = ?1 AND role = 'member'`)
      .bind(id)
      .first<{ revision: number }>(),
  );
  if (!row) throw new ApiError('NOT_FOUND');
  if (row.revision !== expectedRevision) throw new ApiError('REVISION_CONFLICT');
  throw new ApiError('POOL_EXCEEDED');
}

/** Guarded edit: name, status and limit; a raised limit must still fit the pool. */
export async function updateMember(
  db: D1Database,
  id: string,
  patch: MemberPatch,
  pool: number,
  now: number,
): Promise<MemberDto> {
  const updated = await storage(
    db
      .prepare(
        `UPDATE owners
            SET display_name = COALESCE(?3, display_name),
                status = COALESCE(?4, status),
                daily_free_limit = COALESCE(?5, daily_free_limit),
                revision = revision + 1
          WHERE id = ?1 AND role = 'member' AND revision = ?2
            AND (?5 IS NULL
                 OR (SELECT COALESCE(SUM(daily_free_limit), 0) FROM owners
                      WHERE role = 'member' AND id <> ?1) + ?5 <= ?6)
          RETURNING id`,
      )
      .bind(
        id,
        patch.expected_revision,
        patch.display_name ?? null,
        patch.status ?? null,
        patch.daily_free_limit ?? null,
        pool,
      )
      .first<{ id: string }>(),
  );
  if (!updated) return classifyMiss(db, id, patch.expected_revision);
  const member = await readMember(db, id, now);
  if (!member) throw new ApiError('NOT_FOUND');
  return member;
}

/**
 * Removes a member. Access is blocked first (status suspended, revision bumped)
 * so no new request of theirs is accepted. Without delete_data the record stays
 * suspended and their data is kept. With delete_data their conversations are
 * deleted in bounded batches (turns and attachments cascade), then the record,
 * which cascades into settings, memories, usage and any remaining rows. A retry
 * after an interruption continues from the suspended record (current revision).
 */
export async function removeMember(
  db: D1Database,
  id: string,
  expectedRevision: number,
  deleteData: boolean,
  now: number,
): Promise<{ deleted: true } | { member: MemberDto }> {
  const blocked = await storage(
    db
      .prepare(
        `UPDATE owners SET status = 'suspended', revision = revision + 1
          WHERE id = ?1 AND role = 'member' AND revision = ?2
          RETURNING id`,
      )
      .bind(id, expectedRevision)
      .first<{ id: string }>(),
  );
  if (!blocked) return classifyMiss(db, id, expectedRevision);
  if (!deleteData) {
    const member = await readMember(db, id, now);
    if (!member) throw new ApiError('NOT_FOUND');
    return { member };
  }

  // Per person: at most importMaxConversations conversations, so this loop is bounded.
  const maxRounds = Math.ceil(LIMITS.importMaxConversations / LIMITS.memberDeleteBatch) + 1;
  for (let round = 0; round < maxRounds; round += 1) {
    const res = await storage(
      db
        .prepare(
          `DELETE FROM conversations WHERE id IN (
             SELECT id FROM conversations WHERE owner_id = ?1 LIMIT ?2)
           RETURNING id`,
        )
        .bind(id, LIMITS.memberDeleteBatch)
        .all<{ id: string }>(),
    );
    if (res.results.length < LIMITS.memberDeleteBatch) break;
  }
  await storage(
    db.prepare(`DELETE FROM owners WHERE id = ?1 AND role = 'member' RETURNING id`).bind(id).all(),
  );
  return { deleted: true };
}
