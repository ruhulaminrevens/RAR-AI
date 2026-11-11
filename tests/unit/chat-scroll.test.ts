import { describe, expect, it } from 'vitest';
import {
  isNearBottom,
  NEAR_BOTTOM_PX,
  parseMemory,
  restoreTarget,
} from '../../web/src/features/chat/chatScroll';

/** T127 — smart scrolling decisions (pure). */
describe('chat scroll decisions', () => {
  it('near the bottom within the threshold only', () => {
    expect(isNearBottom(1000, 800, 1800)).toBe(true);
    expect(isNearBottom(1000 - NEAR_BOTTOM_PX, 800, 1800)).toBe(true);
    expect(isNearBottom(1000 - NEAR_BOTTOM_PX - 1, 800, 1800)).toBe(false);
    expect(isNearBottom(0, 800, 600)).toBe(true); // shorter than the screen
  });

  it('restores a reading position only when nothing new arrived', () => {
    expect(restoreTarget(null, 10)).toBe('bottom');
    expect(restoreTarget({ y: 400, turns: 10, atBottom: true }, 10)).toBe('bottom');
    expect(restoreTarget({ y: 400, turns: 10, atBottom: false }, 10)).toBe(400);
    expect(restoreTarget({ y: 400, turns: 10, atBottom: false }, 11)).toBe('bottom'); // new turn since
    expect(restoreTarget({ y: -5, turns: 3, atBottom: false }, 3)).toBe(0);
  });

  it('accepts only well-formed stored values', () => {
    expect(parseMemory({ y: 12.5, turns: 3, atBottom: false })).toEqual({
      y: 12.5,
      turns: 3,
      atBottom: false,
    });
    for (const bad of [
      null,
      'x',
      7,
      {},
      { y: '1', turns: 1, atBottom: true },
      { y: 1, turns: -1, atBottom: true },
      { y: 1, turns: 1.5, atBottom: true },
      { y: Number.NaN, turns: 1, atBottom: true },
      { y: 1, turns: 1, atBottom: 'yes' },
    ]) {
      expect(parseMemory(bad)).toBeNull();
    }
  });
});
