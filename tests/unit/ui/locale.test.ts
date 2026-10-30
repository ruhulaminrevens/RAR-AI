import { describe, expect, it } from 'vitest';
import { ERROR_STATUS } from '../../../shared/contracts/errors';
import { bn } from '../../../web/src/locales/bn';
import { en } from '../../../web/src/locales/en';
import { formatDateTime, formatNumber, translate } from '../../../web/src/locales';

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

describe('locale dictionaries (T15)', () => {
  it('have identical keys', () => {
    expect(Object.keys(bn).sort()).toEqual(Object.keys(en).sort());
  });

  it('have no empty strings and identical placeholders per key', () => {
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(en[key].trim(), key).not.toBe('');
      expect(bn[key].trim(), key).not.toBe('');
      expect(placeholders(bn[key]), key).toEqual(placeholders(en[key]));
    }
  });

  it('cover every API and turn error code with a recovery message', () => {
    const codes = [
      ...Object.keys(ERROR_STATUS),
      'CONTEXT_LIMIT',
      'OUTPUT_LIMIT',
      'LEASE_EXPIRED',
      'CANCELLED',
      'CLIENT_DISCONNECTED',
    ];
    for (const code of codes) expect(Object.keys(en), code).toContain(`error.${code}`);
  });

  it('keeps Bengali in Bengali script (no romanized Bangla in core labels)', () => {
    for (const key of [
      'nav.chat',
      'action.send',
      'action.stop',
      'history.title',
      'settings.title',
    ] as const) {
      expect(bn[key]).toMatch(/[ঀ-৿]/);
    }
  });

  it('fills placeholders without guessing missing values', () => {
    expect(translate('en', 'chat.counter', { count: 10, max: 12_000 })).toBe('10 / 12000 characters');
    expect(translate('bn', 'status.requestId', {})).toBe('রেফারেন্স: {id}');
  });

  it('formats numbers and Asia/Dhaka dates per locale', () => {
    expect(formatNumber('bn', 45)).toBe('৪৫');
    expect(formatNumber('en', 45)).toBe('45');
    const t = Date.UTC(2026, 9, 30, 18, 30); // 00:30 next day in Dhaka (UTC+6)
    expect(formatDateTime('en', t)).toContain('31 Oct 2026');
    expect(formatDateTime('bn', t)).toMatch(/৩১/);
  });
});
