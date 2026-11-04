import { describe, expect, it } from 'vitest';
import { nfc } from '../../shared/validation/normalize';
import { parseListQuery, parseTitle } from '../../worker/src/validation/conversations';

describe('Bangla NFC normalization (T18b)', () => {
  it('maps both encodings of য় ড় ঢ় ো ৌ to one form, idempotently', () => {
    const pairs: [string, string][] = [
      ['য়', 'য়'],
      ['ড়', 'ড়'],
      ['ঢ়', 'ঢ়'],
      ['ো', 'ো'],
      ['ৌ', 'ৌ'],
    ];
    for (const [a, b] of pairs) {
      expect(nfc(a)).toBe(nfc(b));
      expect(nfc(nfc(a))).toBe(nfc(a));
    }
    // Mixed script and other text are unchanged.
    expect(nfc('Q3 বিক্রয় report 🙂')).toBe('Q3 বিক্রয় report 🙂');
    expect(nfc('আয়ের Budget')).toBe('আয়ের Budget');
  });

  it('parseTitle normalizes before trimming and counting', () => {
    expect(parseTitle('  বড় বই ')).toEqual({ ok: true, value: 'বড় বই' });
    expect(parseTitle('য়'.repeat(60))).toEqual({ ok: true, value: 'য়'.repeat(60) });
    expect(parseTitle('য়'.repeat(61)).ok).toBe(false);
  });

  it('parseListQuery returns the normalized query', () => {
    const parsed = parseListQuery(new URLSearchParams({ query: ' আয়ের ' }));
    expect(parsed.ok && parsed.value.query).toBe('আয়ের');
  });
});
