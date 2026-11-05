/**
 * Account-wide free quota and concurrency predicates (docs/04_TRD.md ADR11
 * "Leases and quota", T90). They are SQL fragments so the acceptance batch can
 * check and reserve in one transaction: no combination of concurrent requests
 * can pass the account pool, a member's share, the owner's remainder, the
 * account minute cap or the account concurrency cap.
 *
 * Rules for a free attempt on provider p today (UTC):
 * - the person's own attempts on p stay below the configured provider cap;
 * - everyone's attempts on p stay below the account cap for p (OpenRouter: the
 *   pool = min(account_settings.free_daily_pool, DAILY_ATTEMPT_LIMIT); Gemini
 *   and Groq: their own configured caps, now shared by the account);
 * - a member's attempts summed over all providers stay below daily_free_limit;
 * - the owner's OpenRouter attempts stay below the remainder = pool − the sum of
 *   all members' daily limits (members cannot use it; suspended members keep
 *   their share).
 * Every attempt, free or paid: everyone's attempts this minute stay below the
 * minute cap, and fewer than max_concurrent_generations other people hold a
 * live lease (the person's own lease is the per-user lease rule).
 */

/** min(?pool, stored pool); NULL (fail closed) if the settings row is missing. */
function poolExpr(poolParam: number): string {
  return `MIN(?${poolParam}, (SELECT free_daily_pool FROM account_settings WHERE id = 1))`;
}

const ASSIGNED = `(SELECT COALESCE(SUM(daily_free_limit), 0) FROM owners WHERE role = 'member')`;

export interface FreeDayParams {
  owner: number;
  provider: number;
  day: number;
  /** The configured cap for this provider (providerDailyLimit). */
  providerCap: number;
  /** The configured OpenRouter cap (dailyLimit(DAILY_ATTEMPT_LIMIT)); the pool never exceeds it. */
  poolCap: number;
}

export function freeDayOkSql(p: FreeDayParams): string {
  const o = `?${p.owner}`;
  const prov = `?${p.provider}`;
  const day = `?${p.day}`;
  const pool = poolExpr(p.poolCap);
  return `(
    (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets
      WHERE owner_id = ${o} AND provider_id = ${prov} AND kind = 'day' AND bucket_start = ${day}) < ?${p.providerCap}
    AND COALESCE((SELECT attempts FROM account_usage_buckets
                   WHERE provider_id = ${prov} AND kind = 'day' AND bucket_start = ${day}), 0)
        < (CASE WHEN ${prov} = 'openrouter' THEN ${pool} ELSE ?${p.providerCap} END)
    AND (CASE (SELECT role FROM owners WHERE id = ${o})
          WHEN 'member' THEN
            (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets
              WHERE owner_id = ${o} AND kind = 'day' AND bucket_start = ${day})
              < (SELECT daily_free_limit FROM owners WHERE id = ${o})
          WHEN 'owner' THEN
            (${prov} <> 'openrouter'
             OR (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets
                  WHERE owner_id = ${o} AND provider_id = 'openrouter' AND kind = 'day' AND bucket_start = ${day})
                < ${pool} - ${ASSIGNED})
          ELSE 0
        END)
  )`;
}

export function minuteOkSql(p: { minute: number; minuteCap: number }): string {
  return `(COALESCE((SELECT SUM(attempts) FROM account_usage_buckets
                     WHERE kind = 'minute' AND bucket_start = ?${p.minute}), 0) < ?${p.minuteCap})`;
}

export function slotOkSql(p: { owner: number; now: number }): string {
  return `((SELECT COUNT(*) FROM owners
             WHERE id <> ?${p.owner} AND lease_request_id IS NOT NULL AND lease_expires_at > ?${p.now})
           < (SELECT max_concurrent_generations FROM account_settings WHERE id = 1))`;
}

/** Account bucket increment for one attempt; `guard` decides (same transaction as the person's bucket). */
export function accountBucketIncrement(
  db: D1Database,
  guard: string,
  binds: unknown[],
  at: { provider: number; kind: number; bucket: number; now: number },
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO account_usage_buckets (provider_id, kind, bucket_start, attempts, updated_at)
       SELECT ?${at.provider}, ?${at.kind}, ?${at.bucket}, 1, ?${at.now} WHERE ${guard}
       ON CONFLICT (provider_id, kind, bucket_start)
       DO UPDATE SET attempts = attempts + 1, updated_at = max(updated_at, excluded.updated_at)`,
    )
    .bind(...binds);
}
