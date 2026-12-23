import { describe, expect, it } from 'vitest';
import { sizeOf } from '../../../web/src/features/settings/deviceApp';
import { centreSquare } from '../../../web/src/features/settings/photo';
import { RELEASES } from '../../../web/src/features/settings/releases';
import { SETTINGS_BN, SETTINGS_EN } from '../../../web/src/features/settings/text';

describe('Settings profile and app helpers (T149)', () => {
  it('has the same non-empty strings in both languages', () => {
    expect(Object.keys(SETTINGS_BN).sort()).toEqual(Object.keys(SETTINGS_EN).sort());
    for (const text of [...Object.values(SETTINGS_BN), ...Object.values(SETTINGS_EN)])
      expect(text.trim()).not.toBe('');
  });

  it('lists releases newest first, with notes in both languages', () => {
    const numbers = RELEASES.map((r) => Number(/^1\.(\d+)$/.exec(r.version)?.[1]));
    expect(numbers).toEqual([...numbers].sort((a, b) => b - a));
    for (const release of RELEASES) {
      expect(release.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(release.notes.bn.length).toBeGreaterThan(0);
      expect(release.notes.bn.length).toBe(release.notes.en.length);
    }
  });

  it('crops the centre and shows sizes in KB, then MB', () => {
    expect(centreSquare(400, 200)).toEqual({ x: 100, y: 0, side: 200 });
    expect(centreSquare(101, 300)).toEqual({ x: 0, y: 99, side: 101 });
    expect(sizeOf(233_400)).toEqual({ value: 233, unit: 'KB' });
    expect(sizeOf(1_260_000)).toEqual({ value: 1.3, unit: 'MB' });
  });
});
