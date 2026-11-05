/**
 * Account singleton (docs/04_TRD.md ADR11 "Leases and quota", T90): the free
 * pool for everyone together and the account concurrency cap. Owner only.
 */
import type { AccountSettingsDto, AccountSettingsPatch } from '../../../shared/contracts/admin';
import { ApiError } from '../errors';

interface Row {
  free_daily_pool: number;
  max_concurrent_generations: number;
  revision: number;
  updated_at: number;
  assigned: number;
}

const SELECT = `SELECT s.free_daily_pool, s.max_concurrent_generations, s.revision, s.updated_at,
  (SELECT COALESCE(SUM(daily_free_limit), 0) FROM owners WHERE role = 'member') AS assigned
  FROM account_settings s WHERE s.id = 1`;

function toDto(row: Row, poolMax: number): AccountSettingsDto {
  const effective = Math.min(row.free_daily_pool, poolMax);
  return {
    free_daily_pool: row.free_daily_pool,
    pool_max: poolMax,
    effective_pool: effective,
    assigned: row.assigned,
    owner_reserve: Math.max(0, effective - row.assigned),
    max_concurrent_generations: row.max_concurrent_generations,
    updated_at: row.updated_at,
    revision: row.revision,
  };
}

export async function readAccountSettings(db: D1Database, poolMax: number): Promise<AccountSettingsDto> {
  let row: Row | null;
  try {
    row = await db.prepare(SELECT).first<Row>();
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  // The row is created by migration 0011; its absence is a storage fault (fail closed).
  if (!row) throw new ApiError('STORAGE_UNAVAILABLE');
  return toDto(row, poolMax);
}

/**
 * Revision-guarded update. A lowered pool must still cover every member's daily
 * limit (POOL_EXCEEDED); the pool never exceeds poolMax (VALIDATION in the API).
 */
export async function updateAccountSettings(
  db: D1Database,
  patch: AccountSettingsPatch,
  poolMax: number,
  now: number,
): Promise<AccountSettingsDto> {
  let updated: { id: number } | null;
  try {
    updated = await db
      .prepare(
        `UPDATE account_settings
            SET free_daily_pool = COALESCE(?2, free_daily_pool),
                max_concurrent_generations = COALESCE(?3, max_concurrent_generations),
                revision = revision + 1, updated_at = max(updated_at, ?4)
          WHERE id = 1 AND revision = ?1
            AND (?2 IS NULL OR MIN(?2, ?5) >= (SELECT COALESCE(SUM(daily_free_limit), 0) FROM owners WHERE role = 'member'))
          RETURNING id`,
      )
      .bind(
        patch.expected_revision,
        patch.free_daily_pool ?? null,
        patch.max_concurrent_generations ?? null,
        now,
        poolMax,
      )
      .first<{ id: number }>();
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  const current = await readAccountSettings(db, poolMax);
  if (updated) return current;
  if (current.revision !== patch.expected_revision) throw new ApiError('REVISION_CONFLICT');
  throw new ApiError('POOL_EXCEEDED');
}
