/**
 * T83 gate: WebCrypto primitives the paid-fallback key vault (ADR10) needs,
 * proved inside workerd (the same runtime as production), not Node.
 * Synthetic values only; no real key is ever used.
 */
import { describe, expect, it } from 'vitest';

const enc = new TextEncoder();
const dec = new TextDecoder();

describe('T83 crypto gate in workerd', () => {
  it('AES-256-GCM encrypts and decrypts with a 96-bit IV and additional data', async () => {
    const raw = crypto.getRandomValues(new Uint8Array(32));
    const key = await crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = enc.encode('owner-id|openrouter|key-record-id');
    const secret = 'sk-or-v1-synthetic-not-a-real-key-0000';
    const ciphertext = await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: aad },
      key,
      enc.encode(secret),
    );
    expect(ciphertext.byteLength).toBe(enc.encode(secret).byteLength + 16); // 128-bit tag
    expect(dec.decode(new Uint8Array(ciphertext))).not.toContain('synthetic');
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, ciphertext);
    expect(dec.decode(plain)).toBe(secret);
  });

  it('AES-GCM refuses a record moved to another owner (different additional data) or tampered', async () => {
    const key = (await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, false, [
      'encrypt',
      'decrypt',
    ])) as CryptoKey;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = new Uint8Array(
      await crypto.subtle.encrypt(
        { name: 'AES-GCM', iv, additionalData: enc.encode('a|openrouter|1') },
        key,
        enc.encode('x'),
      ),
    );
    await expect(
      crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('b|openrouter|1') }, key, ct),
    ).rejects.toThrow();
    ct[0] = (ct[0] ?? 0) ^ 1;
    await expect(
      crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('a|openrouter|1') }, key, ct),
    ).rejects.toThrow();
  });

  it('HMAC-SHA-256 signs and verifies confirmation tokens; timingSafeEqual exists', async () => {
    const key = await crypto.subtle.importKey(
      'raw',
      crypto.getRandomValues(new Uint8Array(32)),
      { name: 'HMAC', hash: 'SHA-256' },
      false,
      ['sign', 'verify'],
    );
    const payload = enc.encode('request-id|revision|model|estimate|expiry');
    const sig = await crypto.subtle.sign('HMAC', key, payload);
    expect(sig.byteLength).toBe(32);
    expect(await crypto.subtle.verify('HMAC', key, sig, payload)).toBe(true);
    expect(
      await crypto.subtle.verify('HMAC', key, sig, enc.encode('request-id|revision|model|estimate|later')),
    ).toBe(false);
    const subtle = crypto.subtle as SubtleCrypto & {
      timingSafeEqual?: (a: ArrayBuffer, b: ArrayBuffer) => boolean;
    };
    expect(typeof subtle.timingSafeEqual).toBe('function');
    expect(subtle.timingSafeEqual?.(sig, sig.slice(0))).toBe(true);
  });
});
