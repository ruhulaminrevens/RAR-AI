import { describe, expect, it } from 'vitest';
import { dailyLimit, utcDayLabel, utcDayStart, utcMinuteStart } from '../../worker/src/services/quota';
import { parseTurnRequest } from '../../worker/src/validation/turns';

const BASE = {
  request_id: '00000000-0000-4000-8000-000000000001',
  text: '  হ্যালো\nworld  ',
  model_id: 'openrouter/free',
  expected_revision: 0,
};

describe('turn request validation (T10)', () => {
  it('accepts the contract, defaulting provider to openrouter and keeping text as typed', () => {
    expect(parseTurnRequest(BASE)).toEqual({
      ok: true,
      value: {
        requestId: BASE.request_id,
        text: BASE.text,
        modelId: 'openrouter/free',
        providerId: 'openrouter',
        expectedRevision: 0,
        retryOf: null,
      },
    });
  });

  it.each([
    ['blank text', { ...BASE, text: ' \n\t ' }],
    ['12,001 code points', { ...BASE, text: 'অ'.repeat(12_001) }],
    ['lone surrogate', { ...BASE, text: 'a\ud800' }],
    ['bad request_id', { ...BASE, request_id: 'x' }],
    ['unknown provider', { ...BASE, provider_id: 'openai' }],
    ['bad retry_of', { ...BASE, retry_of: 'nope' }],
    ['empty model', { ...BASE, model_id: '' }],
    ['unknown field', { ...BASE, owner_id: 'x' }],
    ['missing revision', { request_id: BASE.request_id, text: 'x', model_id: 'openrouter/free' }],
  ])('rejects %s', (_n, body) => {
    expect(parseTurnRequest(body)).toEqual({ ok: false });
  });

  it('accepts exactly 12,000 code points', () => {
    expect(parseTurnRequest({ ...BASE, text: '🙂'.repeat(12_000) }).ok).toBe(true);
  });
});

describe('UTC quota buckets (T10)', () => {
  it('normalizes to UTC day and minute starts', () => {
    const t = Date.UTC(2026, 9, 31, 23, 59, 59, 999);
    expect(utcDayStart(t)).toBe(Date.UTC(2026, 9, 31));
    expect(utcMinuteStart(t)).toBe(Date.UTC(2026, 9, 31, 23, 59));
    expect(utcDayLabel(t)).toBe('2026-10-31');
  });

  it('never raises the daily cap above 45', () => {
    expect(dailyLimit('45')).toBe(45);
    expect(dailyLimit('100')).toBe(45);
    expect(dailyLimit('10')).toBe(10);
    expect(dailyLimit('0')).toBe(45);
    expect(dailyLimit('abc')).toBe(45);
    expect(dailyLimit(undefined)).toBe(45);
  });
});
