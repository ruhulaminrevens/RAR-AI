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

export const MINUTE_LIMIT = LIMITS.minuteAttemptLimit;

/** Usage rows older than this are removed opportunistically (bounded batches). */
export const USAGE_RETENTION_MS = LIMITS.usageRetentionDays * DAY_MS;
