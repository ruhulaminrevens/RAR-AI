import { ApiError } from '../errors';
import { USAGE_RETENTION_MS, utcDayStart } from '../services/quota';

/** Today's attempts for one provider (app-local estimate). */
export async function dayAttempts(
  db: D1Database,
  ownerId: string,
  now: number,
  providerId: 'openrouter' | 'gemini' | 'groq' | 'cloudflare' = 'openrouter',
): Promise<number> {
  try {
    const row = await db
      .prepare(
        `SELECT COALESCE(SUM(attempts), 0) AS n FROM usage_buckets
          WHERE owner_id = ?1 AND provider_id = ?3 AND kind = 'day' AND bucket_start = ?2`,
      )
      .bind(ownerId, utcDayStart(now), providerId)
      .first<{ n: number }>();
    return row?.n ?? 0;
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/** Opportunistic retention: deletes at most 100 person and 100 account rows older than 30 days per call. */
export async function pruneUsage(db: D1Database, ownerId: string, now: number): Promise<number> {
  try {
    const [res] = await db.batch([
      db
        .prepare(
          `DELETE FROM usage_buckets WHERE rowid IN (
             SELECT rowid FROM usage_buckets WHERE owner_id = ?1 AND bucket_start < ?2 LIMIT 100)`,
        )
        .bind(ownerId, now - USAGE_RETENTION_MS),
      // Account-wide counts (T90) follow the same 30-day retention.
      db
        .prepare(
          `DELETE FROM account_usage_buckets WHERE rowid IN (
             SELECT rowid FROM account_usage_buckets WHERE bucket_start < ?1 LIMIT 100)`,
        )
        .bind(now - USAGE_RETENTION_MS),
    ]);
    return res?.meta.changes ?? 0;
  } catch {
    // Retention is best-effort and must never fail the request.
    return 0;
  }
}
