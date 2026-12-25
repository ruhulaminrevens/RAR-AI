import type { UsageDto } from '../../../../shared/contracts/usage';

/**
 * T160: the small ring beside the account row that shows how much of today's free answers the
 * signed-in person has used. Pure helpers here; the hook and the drawing live in UsageRing.tsx.
 * The numbers come only from GET /api/v1/usage (no new limit system).
 */

/** Window event that asks the ring to read GET /api/v1/usage again (after an answer). */
export const USAGE_CHANGED = 'rar:usage-changed';

export function notifyUsageChanged(): void {
  window.dispatchEvent(new Event(USAGE_CHANGED));
}

/** Plenty left, getting low, or (nearly) used up. Colour is never the only signal: text says the numbers. */
export type UsageTone = 'plenty' | 'low' | 'empty';

export interface UsageRingState {
  used: number;
  limit: number;
  left: number;
  /** 0 to 100, whole numbers; 0 only when nothing is left, 100 only when nothing is used. */
  leftPercent: number;
  tone: UsageTone;
}

/** At or above this share left the ring is calm (success colour). */
export const LOW_BELOW_PERCENT = 40;
/** Below this share left (or nothing left) the ring turns to the danger colour. */
export const EMPTY_BELOW_PERCENT = 15;

/**
 * The person's free answers today. A member: their daily share over all free providers. The
 * owner: OpenRouter, whose limit is what the family pool still leaves the owner ("For you" on
 * the Members page); Gemini and Groq keep their own lines in Settings.
 */
export function todayFreeUsage(usage: UsageDto): { used: number; limit: number } {
  if (usage.share) return { used: usage.share.used, limit: usage.share.limit };
  return { used: usage.attempts, limit: usage.local_limit };
}

const whole = (n: number) => (Number.isFinite(n) && n > 0 ? Math.floor(n) : 0);

export function usageRingState(usedRaw: number, limitRaw: number): UsageRingState {
  const limit = whole(limitRaw);
  // A lowered limit can leave someone above it; the ring never shows more than full.
  const used = Math.min(whole(usedRaw), limit);
  const left = limit - used;
  if (limit === 0) return { used: whole(usedRaw), limit: 0, left: 0, leftPercent: 0, tone: 'empty' };
  let leftPercent = Math.round((left * 100) / limit);
  // Rounding must not claim "0% left" while answers remain, or "100%" after one was used.
  if (left > 0 && leftPercent === 0) leftPercent = 1;
  if (used > 0 && leftPercent === 100) leftPercent = 99;
  const tone: UsageTone =
    left === 0 || leftPercent < EMPTY_BELOW_PERCENT
      ? 'empty'
      : leftPercent < LOW_BELOW_PERCENT
        ? 'low'
        : 'plenty';
  return { used, limit, left, leftPercent, tone };
}
