/**
 * What the signed-in person can still use today (T90): the same rules as the
 * acceptance guard (repositories/quotaSql.ts), read in one statement for the
 * usage line, the "another free model can answer" hint and free-first paid
 * routing. Advisory only: acceptance re-checks everything in its transaction.
 */
import { workersAiDailyLimit, type WorkersAiEnv } from '../services/providers/cloudflare';
import { ApiError } from '../errors';
import {
  geminiDailyLimit,
  groqDailyLimit,
  dailyLimit,
  MINUTE_LIMIT,
  utcDayStart,
  utcMinuteStart,
} from '../services/quota';

export type FreeProviderId = 'openrouter' | 'gemini' | 'groq' | 'cloudflare';
const PROVIDERS: readonly FreeProviderId[] = ['openrouter', 'gemini', 'groq', 'cloudflare'];

export interface ProviderAllowance {
  /** The person's own free attempts on this provider today. */
  used: number;
  /** How many more free attempts the rules allow right now (0 = capped). */
  remaining: number;
}

export interface Allowance {
  providers: Record<FreeProviderId, ProviderAllowance>;
  /** Everyone's attempts this minute reached the account minute cap. */
  minuteFull: boolean;
  /** Members: their daily share summed over providers. Owner: null. */
  share: { used: number; limit: number } | null;
  /** The account pool (OpenRouter free answers per day) and what is assigned to members. */
  pool: number;
  assigned: number;
}

interface Row {
  role: string | null;
  share: number | null;
  stored_pool: number | null;
  assigned: number;
  user_total: number;
  minute: number;
  u_openrouter: number;
  u_gemini: number;
  u_groq: number;
  u_cloudflare: number;
  a_openrouter: number;
  a_gemini: number;
  a_groq: number;
  a_cloudflare: number;
}

type CapEnv = {
  DAILY_ATTEMPT_LIMIT: string;
  GEMINI_DAILY_LIMIT?: string;
  GROQ_DAILY_LIMIT?: string;
} & WorkersAiEnv;

/** The configured per-provider caps (each person's own cap; the account cap for Gemini and Groq). */
export function providerCaps(env: CapEnv): Record<FreeProviderId, number> {
  return {
    openrouter: dailyLimit(env.DAILY_ATTEMPT_LIMIT),
    gemini: geminiDailyLimit(env.GEMINI_DAILY_LIMIT),
    groq: groqDailyLimit(env.GROQ_DAILY_LIMIT),
    cloudflare: workersAiDailyLimit(env),
  };
}

export async function readAllowance(
  db: D1Database,
  env: CapEnv,
  personId: string,
  now: number,
): Promise<Allowance> {
  const userDay = (p: string) =>
    `(SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets
       WHERE owner_id = ?1 AND provider_id = '${p}' AND kind = 'day' AND bucket_start = ?2) AS u_${p}`;
  const accountDay = (p: string) =>
    `COALESCE((SELECT attempts FROM account_usage_buckets
                WHERE provider_id = '${p}' AND kind = 'day' AND bucket_start = ?2), 0) AS a_${p}`;
  let row: Row | null;
  try {
    row = await db
      .prepare(
        `SELECT (SELECT role FROM owners WHERE id = ?1) AS role,
                (SELECT daily_free_limit FROM owners WHERE id = ?1) AS share,
                (SELECT free_daily_pool FROM account_settings WHERE id = 1) AS stored_pool,
                (SELECT COALESCE(SUM(daily_free_limit), 0) FROM owners WHERE role = 'member') AS assigned,
                (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets
                  WHERE owner_id = ?1 AND kind = 'day' AND bucket_start = ?2) AS user_total,
                COALESCE((SELECT SUM(attempts) FROM account_usage_buckets
                           WHERE kind = 'minute' AND bucket_start = ?3), 0) AS minute,
                ${PROVIDERS.map(userDay).join(', ')},
                ${PROVIDERS.map(accountDay).join(', ')}`,
      )
      .bind(personId, utcDayStart(now), utcMinuteStart(now))
      .first<Row>();
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  if (!row) throw new ApiError('STORAGE_UNAVAILABLE');

  const caps = providerCaps(env);
  // A missing settings row fails closed (pool 0), as the acceptance guard does.
  const pool = row.stored_pool === null ? 0 : Math.min(caps.openrouter, row.stored_pool);
  const member = row.role === 'member';
  const shareLimit = member ? (row.share ?? 0) : 0;
  const providers = {} as Record<FreeProviderId, ProviderAllowance>;
  for (const p of PROVIDERS) {
    const used = row[`u_${p}`];
    const accountCap = p === 'openrouter' ? pool : caps[p];
    let remaining = Math.min(caps[p] - used, accountCap - row[`a_${p}`]);
    if (member) remaining = Math.min(remaining, shareLimit - row.user_total);
    else if (row.role === 'owner' && p === 'openrouter')
      remaining = Math.min(remaining, pool - row.assigned - used);
    else if (row.role !== 'owner') remaining = 0;
    providers[p] = { used, remaining: Math.max(0, remaining) };
  }
  return {
    providers,
    minuteFull: row.minute >= MINUTE_LIMIT,
    share: member ? { used: row.user_total, limit: shareLimit } : null,
    pool,
    assigned: row.assigned,
  };
}
