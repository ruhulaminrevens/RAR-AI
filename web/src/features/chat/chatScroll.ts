/**
 * T127 — pure decisions for smart chat scrolling (no DOM, unit-tested). The hook that applies
 * them is useChatScroll.ts.
 */

/** Within this many pixels of the end counts as "reading the latest" (follow new text). */
export const NEAR_BOTTOM_PX = 80;

export interface ScrollMemory {
  /** window.scrollY when the person left the chat. */
  y: number;
  /** How many turns the chat had then. */
  turns: number;
  /** Whether they were at the latest message. */
  atBottom: boolean;
}

export function isNearBottom(scrollTop: number, viewportHeight: number, scrollHeight: number): boolean {
  return scrollHeight - (scrollTop + viewportHeight) <= NEAR_BOTTOM_PX;
}

/**
 * Where to put a chat that is opened again: the saved spot if the person was reading older
 * messages and nothing new arrived since; otherwise the latest message.
 */
export function restoreTarget(saved: ScrollMemory | null, turnsNow: number): 'bottom' | number {
  if (!saved || saved.atBottom || saved.turns !== turnsNow) return 'bottom';
  return Math.max(0, saved.y);
}

/** Validates a value read back from sessionStorage (it can be anything). */
export function parseMemory(raw: unknown): ScrollMemory | null {
  if (!raw || typeof raw !== 'object') return null;
  const m = raw as Record<string, unknown>;
  if (typeof m.y !== 'number' || !Number.isFinite(m.y)) return null;
  if (typeof m.turns !== 'number' || !Number.isInteger(m.turns) || m.turns < 0) return null;
  if (typeof m.atBottom !== 'boolean') return null;
  return { y: m.y, turns: m.turns, atBottom: m.atBottom };
}
