import { describe, expect, it } from 'vitest';
import { dailyLimit, utcDayLabel, utcDayStart, utcMinuteStart } from '../../worker/src/services/quota';
import { isAttachmentName, parseAttachments, turnInputChars } from '../../worker/src/validation/attachments';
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
        attachments: [],
      },
    });
  });

  it('keeps the Auto flag (T153) only as true and never together with a paid pick', () => {
    const parsed = parseTurnRequest({ ...BASE, auto: true });
    expect(parsed.ok && parsed.value.auto).toBe(true);
    expect(parseTurnRequest({ ...BASE, auto: false })).toEqual({ ok: false });
    expect(parseTurnRequest({ ...BASE, auto: 'yes' })).toEqual({ ok: false });
    expect(parseTurnRequest({ ...BASE, auto: true, paid_on_request: true })).toEqual({ ok: false });
    const plain = parseTurnRequest(BASE);
    expect(plain.ok && 'auto' in plain.value).toBe(false);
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

  it('accepts an optional paid confirmation token (T85) and rejects malformed ones', () => {
    const parsed = parseTurnRequest({ ...BASE, paid_confirmation: 'v1.abc.def' });
    expect(parsed.ok && parsed.value.paidConfirmation).toBe('v1.abc.def');
    expect(parseTurnRequest({ ...BASE, paid_confirmation: null }).ok).toBe(true);
    for (const bad of ['', 'x'.repeat(1_025), 42, {}]) {
      expect(parseTurnRequest({ ...BASE, paid_confirmation: bad }).ok).toBe(false);
    }
  });

  it('accepts exactly 12,000 code points', () => {
    expect(parseTurnRequest({ ...BASE, text: '🙂'.repeat(12_000) }).ok).toBe(true);
  });
});

describe('attachment validation (T80)', () => {
  const att = (over: Record<string, unknown> = {}) => ({
    id: '00000000-0000-4000-8000-0000000000a1',
    kind: 'text',
    name: 'বিক্রি.csv',
    mime: 'text/csv',
    bytes: 10,
    sha256: 'f'.repeat(64),
    chars: 4,
    text: 'ক,খ\n',
    ...over,
  });

  it('accepts a valid list, recomputing chars by code points', () => {
    const parsed = parseAttachments([att({ text: '🙂🙂', chars: 2 })]);
    expect(parsed).toEqual({ ok: true, value: [att({ text: '🙂🙂', chars: 2 })] });
    expect(parseAttachments(undefined)).toEqual({ ok: true, value: [] });
    expect(parseTurnRequest({ ...BASE, attachments: [att()] }).ok).toBe(true);
  });

  it.each([
    ['chars as UTF-16 length', att({ text: '🙂', chars: 2 })],
    ['lone surrogate', att({ text: 'a\ud800', chars: 2 })],
    ['zero bytes', att({ bytes: 0 })],
    ['fractional bytes', att({ bytes: 1.5 })],
    ['uppercase hash', att({ sha256: 'F'.repeat(64) })],
    ['image mime', att({ mime: 'image/jpeg' })],
    ['xls legacy mime', att({ mime: 'application/vnd.ms-excel' })],
    ['non-UUID id', att({ id: 'file-1' })],
  ])('rejects %s', (_n, a) => {
    expect(parseAttachments([a])).toEqual({ ok: false });
  });

  it('checks names: one line, no path separators, trimmed, at most 120 code points', () => {
    expect(isAttachmentName('রিপোর্ট ২০২৬.pdf')).toBe(true);
    expect(isAttachmentName('অ'.repeat(120))).toBe(true);
    for (const bad of ['', ' a.txt', 'a/b.txt', 'a\\b.txt', 'a\nb', 'অ'.repeat(121), 7]) {
      expect(isAttachmentName(bad)).toBe(false);
    }
  });

  it('sums the prompt and attachment text for the 32,000 budget', () => {
    const list = parseAttachments([att({ text: 'ক'.repeat(10), chars: 10 })]);
    expect(list.ok && turnInputChars('আমি', list.value)).toBe(13);
  });
});

describe('UTC quota buckets (T10)', () => {
  it('normalizes to UTC day and minute starts', () => {
    const t = Date.UTC(2026, 9, 31, 23, 59, 59, 999);
    expect(utcDayStart(t)).toBe(Date.UTC(2026, 9, 31));
    expect(utcMinuteStart(t)).toBe(Date.UTC(2026, 9, 31, 23, 59));
    expect(utcDayLabel(t)).toBe('2026-10-31');
  });

  it('defaults the daily cap to 45 and never raises it above 1,000 (T158)', () => {
    expect(dailyLimit('45')).toBe(45);
    expect(dailyLimit('100')).toBe(100);
    expect(dailyLimit('950')).toBe(950);
    expect(dailyLimit('5000')).toBe(1_000);
    expect(dailyLimit('')).toBe(45);
    expect(dailyLimit('10')).toBe(10);
    expect(dailyLimit('0')).toBe(45);
    expect(dailyLimit('abc')).toBe(45);
    expect(dailyLimit(undefined)).toBe(45);
  });
});
