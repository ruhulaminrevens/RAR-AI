/**
 * Revision5 per-turn budget (R29): prompt plus attachment text <= 32,000 code
 * points. Attachments are filled in order; a file that does not fit whole is
 * cut with a visible marker so the model knows it saw only the beginning.
 */
import { LIMITS } from '../../../../shared/limits';

export const TRUNCATION_MARKER = '\n[… truncated: the rest of this file was not sent]';
const MARKER_CHARS = Array.from(TRUNCATION_MARKER).length;

export interface Allocation {
  /** Text to send, or null when nothing of this file fits. */
  text: string | null;
  chars: number;
  cut: boolean;
}

export function allocate(promptChars: number, texts: readonly string[]): Allocation[] {
  let room = LIMITS.turnInputMaxChars - promptChars;
  return texts.map((full) => {
    const cps = Array.from(full);
    if (cps.length <= room) {
      room -= cps.length;
      return { text: full, chars: cps.length, cut: false };
    }
    const keep = room - MARKER_CHARS;
    if (keep < 1) {
      room = 0;
      return { text: null, chars: 0, cut: true };
    }
    const text = cps.slice(0, keep).join('').trimEnd() + TRUNCATION_MARKER;
    const chars = Array.from(text).length;
    room -= chars;
    return { text, chars, cut: true };
  });
}
