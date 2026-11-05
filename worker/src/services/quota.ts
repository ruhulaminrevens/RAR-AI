import { LIMITS } from '../../../shared/limits';

const DAY_MS = 86_400_000;
const MINUTE_MS = 60_000;

export function utcDayStart(now: number): number {
  return Math.floor(now / DAY_MS) * DAY_MS;
}

export function utcMinuteStart(now: number): number {
  return Math.floor(now / MINUTE_MS) * MINUTE_MS;
}

export function utcDayLabel(now: number): string {
  return new Date(utcDayStart(now)).toISOString().slice(0, 10);
}

/**
 * Operator DAILY_ATTEMPT_LIMIT, never above the documented safe default (45 < 50
 * OpenRouter free/day). Invalid values fall back to the default; the cap can only
 * be lowered by configuration.
 */
export function dailyLimit(raw: string | undefined): number {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) return LIMITS.dailyAttemptLimit;
  return Math.min(n, LIMITS.dailyAttemptLimit);
}

/**
 * Gemini app-local daily cap: operator GEMINI_DAILY_LIMIT, default 20, never
 * above 250. The owner sets it at or below the free limit AI Studio shows for
 * the project (Google publishes free limits only there and does not guarantee them).
 */
export function geminiDailyLimit(raw: string | undefined): number {
  const n = Number(raw);
  if (raw === undefined || raw === '' || !Number.isSafeInteger(n) || n < 1)
    return LIMITS.geminiDailyAttemptDefault;
  return Math.min(n, LIMITS.geminiDailyAttemptMax);
}

/** Groq app-local daily cap: GROQ_DAILY_LIMIT, default 50, never above 1,000. */
export function groqDailyLimit(raw: string | undefined): number {
  const n = Number(raw);
  if (raw === undefined || raw === '' || !Number.isSafeInteger(n) || n < 1)
    return LIMITS.groqDailyAttemptDefault;
  return Math.min(n, LIMITS.groqDailyAttemptMax);
}

/** Daily cap for one provider. Day buckets are per provider; the minute cap is shared. */
export function providerDailyLimit(
  env: { DAILY_ATTEMPT_LIMIT: string; GEMINI_DAILY_LIMIT?: string; GROQ_DAILY_LIMIT?: string },
  providerId: string,
): number {
  if (providerId === 'gemini') return geminiDailyLimit(env.GEMINI_DAILY_LIMIT);
  if (providerId === 'groq') return groqDailyLimit(env.GROQ_DAILY_LIMIT);
  return dailyLimit(env.DAILY_ATTEMPT_LIMIT);
}

/**
 * The signed-in person's day cap for one provider (ADR11). The owner keeps the
 * provider cap; a member is also bounded by the daily share the owner set
 * (default 0 = no free answers until the owner assigns one). T90 replaces this
 * interim rule with the account pool, the owner remainder and per-user buckets.
 */
export function personDailyLimit(
  env: { DAILY_ATTEMPT_LIMIT: string; GEMINI_DAILY_LIMIT?: string; GROQ_DAILY_LIMIT?: string },
  providerId: string,
  person: { role: 'owner' | 'member'; dailyFreeLimit: number },
): number {
  const cap = providerDailyLimit(env, providerId);
  return person.role === 'owner' ? cap : Math.min(cap, Math.max(0, person.dailyFreeLimit));
}

export const MINUTE_LIMIT = LIMITS.minuteAttemptLimit;

/** Usage rows older than this are removed opportunistically (bounded batches). */
export const USAGE_RETENTION_MS = LIMITS.usageRetentionDays * DAY_MS;
