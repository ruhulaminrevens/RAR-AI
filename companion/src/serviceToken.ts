/**
 * Per-PC Cloudflare Access service token (T44a; docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md,
 * Option B approved by the owner on 2026-11-11). The owner creates one token per computer in
 * the Zero Trust dashboard and types its Client ID and Secret into `access-token set`; both are
 * kept only in Windows Credential Manager (separate entry from the device key). Every request to
 * the app's three machine paths then carries CF-Access-Client-Id / CF-Access-Client-Secret, and
 * Access forwards a Service Auth JWT that the Worker verifies again. The secret is never printed
 * or logged; only the Client ID's last four characters are shown. No Node import.
 */
import type { FetchLike } from './pairing';

export interface ServiceToken {
  id: string;
  secret: string;
}

/** Client IDs are shown by the dashboard (e.g. "<hex>.access"); the shape is checked loosely. */
const ID_RE = /^[A-Za-z0-9._-]{8,200}$/;
const SECRET_RE = /^[\x21-\x7e]{16,512}$/;

export function parseServiceToken(id: string, secret: string): ServiceToken | null {
  const i = id.trim();
  const s = secret.trim();
  if (!ID_RE.test(i) || !SECRET_RE.test(s)) return null;
  return { id: i, secret: s };
}

export function encodeServiceToken(t: ServiceToken): string {
  return JSON.stringify({ v: 1, id: t.id, secret: t.secret });
}

export function decodeServiceToken(raw: string | null): ServiceToken | null {
  if (!raw) return null;
  try {
    const v = JSON.parse(raw) as { v?: unknown; id?: unknown; secret?: unknown };
    if (v.v !== 1 || typeof v.id !== 'string' || typeof v.secret !== 'string') return null;
    return parseServiceToken(v.id, v.secret);
  } catch {
    return null;
  }
}

export function idTail(id: string): string {
  return id.replace(/\.access$/, '').slice(-4);
}

/**
 * Adds the two Access headers, but only to requests for the configured app origin: the token is
 * never sent to any other host (for example a redirect target or a web-fetch tool URL).
 */
export function withServiceToken(fetch: FetchLike, origin: string, token: ServiceToken): FetchLike {
  const appOrigin = new URL(origin).origin;
  return (url, init) => {
    if (new URL(url).origin !== appOrigin) return fetch(url, init);
    const headers = new Headers(init.headers);
    headers.set('cf-access-client-id', token.id);
    headers.set('cf-access-client-secret', token.secret);
    return fetch(url, { ...init, headers });
  };
}
