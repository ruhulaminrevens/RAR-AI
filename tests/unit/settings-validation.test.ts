import { describe, expect, it } from 'vitest';
import { parseSettingsPatch } from '../../worker/src/validation/settings';

describe('settings PATCH validation (T06)', () => {
  it('accepts the exact contract', () => {
    expect(parseSettingsPatch({ theme: 'dark', locale: 'en', expected_revision: 0 })).toEqual({
      ok: true,
      value: { theme: 'dark', locale: 'en', expected_revision: 0 },
    });
  });

  it.each([
    ['unknown theme', { theme: 'blue', locale: 'bn', expected_revision: 0 }],
    ['unknown locale', { theme: 'light', locale: 'fr', expected_revision: 0 }],
    ['case variant', { theme: 'Dark', locale: 'bn', expected_revision: 0 }],
    ['missing revision', { theme: 'light', locale: 'bn' }],
    ['missing theme', { locale: 'bn', expected_revision: 0 }],
    ['negative revision', { theme: 'light', locale: 'bn', expected_revision: -1 }],
    ['fractional revision', { theme: 'light', locale: 'bn', expected_revision: 1.5 }],
    ['string revision', { theme: 'light', locale: 'bn', expected_revision: '1' }],
    ['unsafe integer', { theme: 'light', locale: 'bn', expected_revision: 2 ** 53 }],
    ['unknown field', { theme: 'light', locale: 'bn', expected_revision: 0, owner_id: 'x' }],
    ['array', [{ theme: 'light', locale: 'bn', expected_revision: 0 }]],
    ['null', null],
  ])('rejects %s', (_name, body) => {
    expect(parseSettingsPatch(body)).toEqual({ ok: false });
  });
});
