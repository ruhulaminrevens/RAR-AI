import { describe, expect, it } from 'vitest';
import {
  classify,
  detectSecrets,
  luhnValid,
  maxClass,
  redactionPreview,
} from '../../shared/router/dataClass';

// T103: deterministic data classes and P3 detectors. Every secret-shaped fixture is assembled
// at run time from harmless pieces, so this file itself never contains a real-looking secret.

const x = (n: number, c = 'a') => c.repeat(n);
const SECRETS: Record<string, string> = {
  anthropic: `কী এটা: ${'sk-'}${'ant-'}api03-${x(40)}`,
  openai: `key ${'sk-'}${'proj-'}${x(40, 'B')}`,
  openrouter: `${'sk-or'}-v1-${x(40, '7')}`,
  deepseek: `${'sk-'}${x(32, 'f')}`,
  groq: `${'gs'}k_${x(44, 'Q')}`,
  google: `${'AI'}za${x(35, 'z')}`,
  github: `${'gh'}p_${x(36, 'Z')}`,
  aws: `${'AK'}IA${x(16, 'X')}`,
  device: `${'rar'}d_${x(43, 'k')}`,
  pem: `-----BEGIN ${'RSA PRIVATE'} KEY-----\nMIIB`,
  bearer: `Authorization: Bearer ${x(30, 'T')}`,
  jwt: `eyJ${x(12)}.eyJ${x(12)}.${x(12)}`,
  cardSpaced: `কার্ড ${'4111'} ${'1111'} ${'1111'} ${'1111'}`,
  cardBangla: `কার্ড নম্বর ${'৪১১১'}${'১১১১'}${'১১১১'}${'১১১১'}`,
  cardDashed: `${'5500'}-${'0000'}-${'0000'}-${'0004'}`,
  password: 'Facebook password: Dhaka2026!',
  passwordBn: 'আমার পাসওয়ার্ড: ঢাকা১২৩৪',
  pin: 'bKash PIN = 48213',
  account: 'Account No: 1234 5678 9012',
  accountBn: 'হিসাব নম্বর: ১২৩৪৫৬৭৮৯০১২',
};

const CLEAN = [
  'অক্টোবরের বিক্রি ১২,৫০,০০০ টাকা; গত মাসের চেয়ে ১০% বেশি।',
  'মিটিং ০৮/১১/২০২৬ বিকাল ৩টায়, ফোন 01711-000000।',
  'Invoice INV-2026-000123 paid on 2026-11-08.',
  `Order ${'1234567890123456'} is not a card (fails Luhn).`,
  'password reset এর নিয়ম জানতে চাই',
  'Spin the wheel; the pin is in the drawer.',
  'skeleton key, sk- prefix alone, ask-me-anything',
  'GSK লিমিটেড-এর সরবরাহ মূল্য',
];

describe('P3 detectors', () => {
  it('finds every secret fixture, by kind only', () => {
    for (const [name, text] of Object.entries(SECRETS)) {
      const found = detectSecrets(text);
      expect(found.length, name).toBeGreaterThan(0);
      expect(JSON.stringify(found), name).not.toContain(text.slice(-10)); // never the matched text
    }
    expect(detectSecrets(SECRETS.cardSpaced as string)).toEqual([{ kind: 'card_number', count: 1 }]);
    expect(detectSecrets(SECRETS.passwordBn as string)).toEqual([{ kind: 'password', count: 1 }]);
    expect(detectSecrets(SECRETS.accountBn as string)).toEqual([{ kind: 'account_number', count: 1 }]);
  });

  it('leaves ordinary Bangla and English business text alone', () => {
    for (const text of CLEAN) expect(detectSecrets(text), text).toEqual([]);
  });

  it('checks cards with Luhn and refuses repeated digits', () => {
    expect(luhnValid('4111111111111111')).toBe(true);
    expect(luhnValid('4111111111111112')).toBe(false);
    expect(luhnValid('0000000000000000')).toBe(false);
    expect(luhnValid('411111111111')).toBe(false); // too short
  });

  it('sees through full-width look-alikes (NFKC)', () => {
    expect(detectSecrets('password： Dhaka2026')).toEqual([{ kind: 'password', count: 1 }]);
    expect(detectSecrets(`ｓｋ-ｐｒｏｊ-${x(40)}`).map((f) => f.kind)).toEqual(['api_key']);
  });
});

describe('classification', () => {
  it('defaults to P1, takes the highest mark, and any secret makes it P3', () => {
    expect(classify({ texts: ['হ্যালো'] }).dataClass).toBe('P1');
    expect(classify({ texts: ['হ্যালো'], defaultClass: 'P0' }).dataClass).toBe('P0');
    expect(classify({ texts: ['হ্যালো'], marks: ['P2'] }).dataClass).toBe('P2');
    const p3 = classify({ texts: ['ঠিক আছে', SECRETS.password as string], marks: ['P2'], requested: 'P0' });
    expect(p3).toMatchObject({ dataClass: 'P3', floor: 'P3', loweringRefused: true });
  });

  it('lets the owner raise the class but never lower it below the floor', () => {
    expect(classify({ texts: ['x'], requested: 'P2' })).toMatchObject({ dataClass: 'P2', floor: 'P1' });
    expect(classify({ texts: ['x'], marks: ['P2'], requested: 'P1' })).toMatchObject({
      dataClass: 'P2',
      loweringRefused: true,
    });
    expect(classify({ texts: ['x'], defaultClass: 'P0', requested: 'P0' }).dataClass).toBe('P0');
    expect(maxClass('P0', 'P2', 'P1')).toBe('P2');
  });

  it('adds up findings across all texts', () => {
    const c = classify({
      texts: [SECRETS.password as string, SECRETS.pin as string, SECRETS.github as string],
    });
    expect(c.secrets).toEqual(
      expect.arrayContaining([
        { kind: 'password', count: 2 },
        { kind: 'api_key', count: 1 },
      ]),
    );
  });
});

describe('redaction preview', () => {
  it('masks emails, phone numbers and long numbers and counts them', () => {
    const r = redactionPreview('রহিম ভাই rahim@example.com, ০১৭১১-২২৩৩৪৪, দর ১২৫০০০ টাকা, কোড AB-12');
    expect(r.preview).toContain('[email]');
    expect(r.preview).toContain('[phone]');
    expect(r.preview).toContain('[number]');
    expect(r.preview).not.toContain('rahim@example.com');
    expect(r.preview).toContain('AB-12');
    expect(r.masked).toBe(3);
  });

  it('caps the preview length', () => {
    expect(Array.from(redactionPreview('অ'.repeat(5000), 100).preview)).toHaveLength(100);
  });
});
