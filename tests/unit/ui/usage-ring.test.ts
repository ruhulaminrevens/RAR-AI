import { describe, expect, it } from 'vitest';
import type { UsageDto } from '../../../shared/contracts/usage';
import { resetsIn, todayFreeUsage, usageRingState } from '../../../web/src/features/usage/todayUsage';

const usage = (over: Partial<UsageDto>): UsageDto => ({
  utc_day: '2026-12-25',
  attempts: 0,
  local_limit: 0,
  provider_limit_known: false,
  providers: [],
  share: null,
  ...over,
});

describe('usage ring beside the account row (T160)', () => {
  it('reads a member share, else the owner OpenRouter remainder', () => {
    expect(todayFreeUsage(usage({ attempts: 9, local_limit: 30, share: { used: 4, limit: 20 } }))).toEqual({
      used: 4,
      limit: 20,
    });
    expect(todayFreeUsage(usage({ attempts: 12, local_limit: 946 }))).toEqual({ used: 12, limit: 946 });
  });

  it('turns from calm to warning to danger as the share left shrinks', () => {
    expect(usageRingState(30, 100)).toMatchObject({
      left: 70,
      leftPercent: 70,
      usedPercent: 30,
      tone: 'plenty',
    });
    expect(usageRingState(60, 100)).toMatchObject({ leftPercent: 40, tone: 'plenty' });
    expect(usageRingState(61, 100)).toMatchObject({ leftPercent: 39, tone: 'low' });
    expect(usageRingState(85, 100)).toMatchObject({ leftPercent: 15, tone: 'low' });
    expect(usageRingState(86, 100)).toMatchObject({ leftPercent: 14, tone: 'empty' });
    expect(usageRingState(100, 100)).toMatchObject({
      left: 0,
      leftPercent: 0,
      usedPercent: 100,
      tone: 'empty',
    });
  });

  it('never rounds to 0% while answers remain or to 100% after one was used', () => {
    expect(usageRingState(945, 946)).toMatchObject({ left: 1, leftPercent: 1, tone: 'empty' });
    expect(usageRingState(1, 946)).toMatchObject({
      left: 945,
      leftPercent: 99,
      usedPercent: 1,
      tone: 'plenty',
    });
    expect(usageRingState(0, 946)).toMatchObject({ leftPercent: 100, usedPercent: 0, tone: 'plenty' });
  });

  it('caps use above a lowered limit and treats no limit as nothing left', () => {
    expect(usageRingState(25, 20)).toMatchObject({ used: 20, left: 0, leftPercent: 0, tone: 'empty' });
    expect(usageRingState(3, 0)).toMatchObject({ used: 3, limit: 0, left: 0, leftPercent: 0, tone: 'empty' });
    expect(usageRingState(Number.NaN, -5)).toMatchObject({ used: 0, limit: 0, tone: 'empty' });
  });

  it('counts down to the next UTC midnight, 06:00 in Dhaka', () => {
    expect(resetsIn(Date.UTC(2026, 11, 25, 9, 40, 0))).toEqual({ hours: 14, minutes: 20 });
    expect(resetsIn(Date.UTC(2026, 11, 25, 23, 59, 30))).toEqual({ hours: 0, minutes: 1 });
    expect(resetsIn(Date.UTC(2026, 11, 26, 0, 0, 0))).toEqual({ hours: 24, minutes: 0 });
  });
});
