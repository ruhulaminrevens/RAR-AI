import { describe, expect, it } from 'vitest';
import { formatUsd, formatUsdApprox, microToUsdInput, usdToMicro } from '../../../web/src/lib/money';

describe('money display (T86/T87)', () => {
  it('formats micro-USD with locale digits and up to four decimals under a dollar', () => {
    expect(formatUsd('en', 174_720)).toBe('$0.1747');
    expect(formatUsd('en', 2_500_000)).toBe('$2.50');
    expect(formatUsd('bn', 4_321)).toBe('$০.০০৪৩');
  });

  it('never shows a real cost as $0.00: below $0.0001 it says "<$0.0001"', () => {
    expect(formatUsdApprox('en', 3)).toBe('<$0.0001');
    expect(formatUsdApprox('en', 99)).toBe('<$0.0001');
    expect(formatUsdApprox('en', 100)).toBe('~$0.0001');
    expect(formatUsdApprox('en', 0)).toBe('~$0.00');
    expect(formatUsdApprox('bn', 3)).toBe('<$০.০০০১');
  });

  it('converts typed USD exactly and back', () => {
    expect(usdToMicro('2.5')).toBe(2_500_000);
    expect(usdToMicro('0.000001')).toBe(1);
    expect(usdToMicro('1e3')).toBeNull();
    expect(usdToMicro('0.0000001')).toBeNull();
    expect(microToUsdInput(2_500_000)).toBe('2.5');
    expect(microToUsdInput(1_000_000)).toBe('1');
  });
});
