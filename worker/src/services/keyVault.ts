/**
 * Provider-key vault crypto (docs/04_TRD.md ADR10 Key vault, T84). AES-256-GCM
 * with a random 96-bit IV and additional data owner_id|provider_id|record_id,
 * so a ciphertext copied to another owner, provider or record cannot be
 * decrypted. The key-encryption key is the Worker secret KEY_ENCRYPTION_KEY
 * (32 random bytes, base64); without it the vault fails closed.
 */
import { ApiError } from '../errors';

const enc = new TextEncoder();
const dec = new TextDecoder();

export function additionalData(ownerId: string, providerId: string, recordId: string): Uint8Array {
  return enc.encode(`${ownerId}|${providerId}|${recordId}`);
}

/** Imports the KEK; a missing or malformed secret is PAID_UNAVAILABLE (never a fallback key). */
export async function importKek(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new ApiError('PAID_UNAVAILABLE');
  let raw: Uint8Array;
  try {
    const bin = atob(secret.trim());
    raw = Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  if (raw.length !== 32) throw new ApiError('PAID_UNAVAILABLE');
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(
  kek: CryptoKey,
  plaintext: string,
  aad: Uint8Array,
): Promise<{ ciphertext: Uint8Array; iv: Uint8Array }> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, kek, enc.encode(plaintext)),
  );
  return { ciphertext, iv };
}

/** Used only inside the generation path for one request (T85). A failure is PAID_UNAVAILABLE. */
export async function decryptSecret(
  kek: CryptoKey,
  ciphertext: Uint8Array,
  iv: Uint8Array,
  aad: Uint8Array,
): Promise<string> {
  try {
    return dec.decode(
      await crypto.subtle.decrypt({ name: 'AES-GCM', iv, additionalData: aad }, kek, ciphertext),
    );
  } catch {
    throw new ApiError('PAID_UNAVAILABLE');
  }
}
