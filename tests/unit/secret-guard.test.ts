import { describe, expect, it } from 'vitest';
import { detectSecrets, maskSecrets, type SecretKind } from '../../shared/router/dataClass';
import {
  blockedHistory,
  CONFIRM_KINDS,
  detectAll,
  evaluateSecrets,
  SECRET_TIERS,
  secretTextHash,
  secretTier,
} from '../../shared/router/secretGuard';

// T128a: tiers, mask, hash-bound override. Secret-shaped fixtures are assembled at run time from
// harmless pieces, so this file never contains a real-looking secret.

const x = (n: number, c = 'a') => c.repeat(n);
const KEY = `${'sk-'}${'or'}-v1-${x(40, '7')}`;
const GROQ = `${'gs'}k_${x(44, 'Q')}`;
const PEM = `-----BEGIN ${'RSA PRIVATE'} KEY-----\nMIIBOgIBAAJBAK${x(40, 'Q')}\n-----END ${'RSA PRIVATE'} KEY-----`;
const BEARER = `Authorization: Bearer ${x(30, 'T')}`;
const CARD = `${'4111'} ${'1111'} ${'1111'} ${'1111'}`;
const CARD_BN = `${'৪১১১'}${'১১১১'}${'১১১১'}${'১১১১'}`;
const PASSWORD = 'password: Dhaka2026!';
const ACCOUNT = 'account no: 1234 5678 9012';

describe('tiers', () => {
  it('maps every kind to a fixed tier', () => {
    expect(SECRET_TIERS).toEqual({
      api_key: 'block',
      private_key: 'block',
      bearer_token: 'block',
      card_number: 'confirm',
      password: 'confirm',
      account_number: 'confirm',
    });
    expect(Object.isFrozen(SECRET_TIERS)).toBe(true);
    expect([...CONFIRM_KINDS]).toEqual(['card_number', 'password', 'account_number']);
  });

  it('Block wins over Confirm; nothing found is no tier', () => {
    expect(secretTier(detectSecrets(`${KEY} and ${CARD}`))).toBe('block');
    expect(secretTier(detectSecrets(CARD))).toBe('confirm');
    expect(secretTier(detectSecrets('আজকের বিক্রি ১২,৫০০ টাকা, ফোন 01712345678'))).toBeNull();
  });

  it('merges findings across texts in a fixed order', () => {
    expect(detectAll([PASSWORD, `${CARD} / ${GROQ}`, CARD_BN])).toEqual([
      { kind: 'api_key', count: 1 },
      { kind: 'card_number', count: 2 },
      { kind: 'password', count: 1 },
    ]);
  });
});

describe('maskSecrets', () => {
  const kinds = (t: string) => detectSecrets(t).map((f) => f.kind);

  it('removes every detected secret and keeps the rest', () => {
    for (const secret of [KEY, GROQ, PEM, BEARER, CARD, CARD_BN, PASSWORD, ACCOUNT]) {
      const text = `শুরু 🙂 ${secret} শেষ 🙂`;
      const { text: out, masked } = maskSecrets(text);
      expect(masked, secret).toBeGreaterThan(0);
      expect(kinds(out), secret).toEqual([]);
      expect(out.startsWith('শুরু 🙂 '), secret).toBe(true);
      expect(out.endsWith(' শেষ 🙂'), secret).toBe(true);
    }
  });

  it('masks a labelled password whole and only the digits of an account number', () => {
    expect(maskSecrets(PASSWORD).text).toBe('[removed]');
    expect(maskSecrets('পাসওয়ার্ড: গোপন১২৩').text).toBe('[removed]');
    expect(maskSecrets(ACCOUNT).text).toBe('account no: [removed]');
  });

  it('detects quoted fields from tool output and masks the entire quoted password', () => {
    const text = '{"password": "example with spaces", "account no": "১২৩৪৫৬৭৮"}';
    expect(kinds(text)).toEqual(['password', 'account_number']);
    const clean = maskSecrets(text).text;
    expect(clean).not.toMatch(/example|spaces|১২৩৪৫৬৭৮/);
    expect(kinds(clean)).toEqual([]);
  });

  it('masks a whole private key block and merges overlapping hits', () => {
    expect(maskSecrets(`before\n${PEM}\nafter`).text).toBe('before\n[removed]\nafter');
    const r = maskSecrets(`Bearer ${KEY}`);
    expect(r.masked).toBe(1);
    expect(r.text).toBe('[removed]');
  });

  it('uses a given label and leaves clean text unchanged', () => {
    expect(maskSecrets(CARD, '[সরানো হয়েছে]').text).toBe('[সরানো হয়েছে]');
    expect(maskSecrets('সাধারণ প্রশ্ন: order 1234567890123 কবে আসবে?')).toEqual({
      text: 'সাধারণ প্রশ্ন: order 1234567890123 কবে আসবে?',
      masked: 0,
    });
  });

  it('stays fast on long hostile input (regex time)', () => {
    const inputs = [
      x(12_000, '1'),
      `password:${x(11_990, ' ')}`,
      `${'Bearer '.repeat(1_500)}`,
      `${'sk-'.repeat(4_000)}`,
      `${'1 '.repeat(6_000)}`,
    ];
    const started = Date.now();
    for (const t of inputs) {
      detectSecrets(t);
      maskSecrets(t);
    }
    expect(Date.now() - started).toBeLessThan(2_000);
  });
});

describe('evaluateSecrets', () => {
  const docs = ['ইনভয়েস তালিকা'];

  it('allows clean text and ignores an override when nothing is found', async () => {
    expect(await evaluateSecrets('হ্যালো', docs, null)).toEqual({ action: 'allow' });
    expect(await evaluateSecrets('হ্যালো', docs, { kinds: ['card_number'], textSha256: x(64, '0') })).toEqual(
      { action: 'allow' },
    );
  });

  it('blocks keys even with a matching override', async () => {
    const text = `${KEY} ${CARD}`;
    const override = { kinds: ['card_number'] as SecretKind[], textSha256: await secretTextHash(text, docs) };
    const v = await evaluateSecrets(text, docs, override);
    expect(v.action).toBe('block');
  });

  it('needs an override bound to the exact text and the exact Confirm kinds', async () => {
    const text = `কার্ড ${CARD}`;
    const hash = await secretTextHash(text, docs);
    expect((await evaluateSecrets(text, docs, null)).action).toBe('confirm');
    expect(
      (await evaluateSecrets(text, docs, { kinds: ['card_number'], textSha256: x(64, 'f') })).action,
    ).toBe('confirm');
    expect(
      (await evaluateSecrets(`${text}!`, docs, { kinds: ['card_number'], textSha256: hash })).action,
    ).toBe('confirm');
    expect(
      (await evaluateSecrets(text, ['অন্য ফাইল'], { kinds: ['card_number'], textSha256: hash })).action,
    ).toBe('confirm');
    expect(
      (await evaluateSecrets(text, docs, { kinds: ['card_number', 'password'], textSha256: hash })).action,
    ).toBe('confirm');
    const ok = await evaluateSecrets(text, docs, { kinds: ['card_number'], textSha256: hash });
    expect(ok).toMatchObject({ action: 'allow_override', kinds: ['card_number'] });
  });

  it('finds a secret inside an attachment text', async () => {
    expect((await evaluateSecrets('এই ফাইল দেখুন', [`config ${GROQ}`], null)).action).toBe('block');
    expect((await evaluateSecrets('এই ফাইল দেখুন', [PASSWORD], null)).action).toBe('confirm');
  });

  it('hash covers text and attachment order, not a secret alone', async () => {
    const a = await secretTextHash('a', ['b', 'c']);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    expect(await secretTextHash('a', ['c', 'b'])).not.toBe(a);
    expect(await secretTextHash('ab', ['c'])).not.toBe(a);
  });
});

describe('blockedHistory', () => {
  it('flags Block-tier history only', () => {
    expect(blockedHistory(['প্রশ্ন', `উত্তর ${BEARER}`])).toBe(true);
    expect(blockedHistory([`কার্ড ${CARD}`, 'ঠিক আছে'])).toBe(false);
    expect(blockedHistory(['সাধারণ', 'কথা'])).toBe(false);
  });
});
