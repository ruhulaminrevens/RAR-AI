/**
 * Ask-mode confirmation tokens (docs/04_TRD.md ADR10 step 4). A token is
 * `v1.<payload>.<mac>` (base64url) with an HMAC-SHA-256 over the payload, bound
 * to the request ID, conversation, conversation revision, paid model, worst-case
 * estimate and an expiry of at most 10 minutes. The MAC key is derived with HKDF
 * from KEY_ENCRYPTION_KEY (no new secret); without the secret no token can be
 * made or checked. Only the token's SHA-256 is stored, and single use is enforced
 * by a guarded update inside the acceptance batch.
 */
import { ApiError } from '../../errors';

export const CONFIRMATION_TTL_MS = 10 * 60_000;
export const CONFIRMATION_TOKEN_MAX_CHARS = 1_024;

export interface ConfirmationClaims {
  requestId: string;
  conversationId: string;
  revision: number;
  modelId: string;
  estimate: number;
  expiresAt: number;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const HKDF_INFO = enc.encode('rar-ai paid confirmation v1');

function b64url(bytes: Uint8Array): string {
  let bin = '';
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromB64url(text: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text)) return null;
  try {
    const bin = atob(text.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((text.length + 3) % 4));
    return Uint8Array.from(bin, (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
}

/** HMAC key derived from the vault secret; missing or malformed secret = PAID_UNAVAILABLE. */
export async function confirmationKey(secret: string | undefined): Promise<CryptoKey> {
  if (!secret) throw new ApiError('PAID_UNAVAILABLE');
  let raw: Uint8Array<ArrayBuffer>;
  try {
    raw = Uint8Array.from(atob(secret.trim()), (c) => c.charCodeAt(0));
  } catch {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  if (raw.length !== 32) throw new ApiError('PAID_UNAVAILABLE');
  const base = await crypto.subtle.importKey('raw', raw, 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(32), info: HKDF_INFO },
    base,
    { name: 'HMAC', hash: 'SHA-256', length: 256 },
    false,
    ['sign', 'verify'],
  );
}

export async function tokenHash(token: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(token)));
  return Array.from(digest, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function issueConfirmation(key: CryptoKey, claims: ConfirmationClaims): Promise<string> {
  const payload = enc.encode(
    JSON.stringify({
      r: claims.requestId,
      c: claims.conversationId,
      v: claims.revision,
      m: claims.modelId,
      e: claims.estimate,
      x: claims.expiresAt,
      n: b64url(crypto.getRandomValues(new Uint8Array(12))),
    }),
  );
  const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, payload));
  return `v1.${b64url(payload)}.${b64url(mac)}`;
}

/**
 * Verifies the MAC and returns the claims, or null for anything forged,
 * malformed or tampered. Expiry and binding to the current request are checked
 * by the caller against the server's own decision.
 */
export async function readConfirmation(key: CryptoKey, token: string): Promise<ConfirmationClaims | null> {
  if (token.length > CONFIRMATION_TOKEN_MAX_CHARS) return null;
  const parts = token.split('.');
  if (parts.length !== 3 || parts[0] !== 'v1') return null;
  const payload = fromB64url(parts[1] ?? '');
  const mac = fromB64url(parts[2] ?? '');
  if (!payload || !mac || mac.length !== 32) return null;
  // crypto.subtle.verify compares in constant time.
  if (!(await crypto.subtle.verify('HMAC', key, mac, payload))) return null;
  let raw: unknown;
  try {
    raw = JSON.parse(dec.decode(payload));
  } catch {
    return null;
  }
  if (typeof raw !== 'object' || raw === null) return null;
  const p = raw as Record<string, unknown>;
  if (
    typeof p.r !== 'string' ||
    typeof p.c !== 'string' ||
    typeof p.m !== 'string' ||
    !Number.isSafeInteger(p.v) ||
    !Number.isSafeInteger(p.e) ||
    !Number.isSafeInteger(p.x)
  ) {
    return null;
  }
  return {
    requestId: p.r,
    conversationId: p.c,
    revision: p.v as number,
    modelId: p.m,
    estimate: p.e as number,
    expiresAt: p.x as number,
  };
}
