/**
 * Companion side of pairing and the device heartbeat (T30; docs/02_AppFlow.md F10/F11).
 * The companion shows the pairing handle and comparison code locally; the owner types the
 * handle into the signed-in app and compares the code. Secrets never go into a URL, a QR
 * code or a log line; the device token goes only into the credential store.
 */
import type {
  DeviceManifest,
  HeartbeatResult,
  PairingExchangeResult,
  PairingStartResult,
} from '../../shared/contracts/devices';
import { FINGERPRINT_CHARS } from '../../shared/contracts/devices';
import { randomBase32, sha256Hex } from '../../shared/crypto';
import {
  canonicalJson,
  formatFingerprint,
  formatPairingHandle,
  isDeviceToken,
  isPairingSecret,
  normalizePairingHandle,
  parseDeviceName,
  parseManifest,
} from '../../shared/validation/devices';
import type { CredentialStore } from './credentials';

export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export type PairingFailure =
  | 'invalid_input'
  | 'busy'
  | 'not_found_or_expired'
  | 'device_limit'
  | 'manifest_changed'
  | 'blocked_by_edge'
  | 'unexpected_response';

/** Plain fields only (no TypeScript parameter properties), so Node can strip the types. */
export class PairingError extends Error {
  readonly reason: PairingFailure;
  constructor(reason: PairingFailure) {
    super(reason);
    this.name = 'PairingError';
    this.reason = reason;
  }
}

export class DeviceRevoked extends Error {
  constructor() {
    super('This computer was removed from RAR-AI. Pair it again.');
    this.name = 'DeviceRevoked';
  }
}

/** The fixed cloud origin: https only (http only for localhost development). */
export function parseOrigin(raw: string): string {
  const url = new URL(raw);
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1';
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:'))
    throw new PairingError('invalid_input');
  if (url.username || url.password || url.search || url.hash || (url.pathname !== '/' && url.pathname !== ''))
    throw new PairingError('invalid_input');
  return url.origin;
}

async function post(fetch: FetchLike, url: string, body: unknown, token?: string): Promise<Response> {
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(body),
    // Never follow a redirect: a 3xx here means the edge (e.g. Cloudflare Access) answered
    // instead of the Worker, and following it could send the secret elsewhere.
    redirect: 'manual',
  });
  if (res.status >= 300 && res.status < 400) throw new PairingError('blocked_by_edge');
  return res;
}

async function errorCode(res: Response): Promise<string | undefined> {
  try {
    return ((await res.json()) as { error?: { code?: string } }).error?.code;
  } catch {
    return undefined;
  }
}

export interface StartedPairing {
  handle: string;
  /** For the local screen only, e.g. ABCDE-FGHIJ-…; never logged. */
  displayHandle: string;
  fingerprint: string;
  displayFingerprint: string;
  secret: string;
  expiresAt: number;
  manifest: DeviceManifest;
}

export async function startPairing(
  fetch: FetchLike,
  origin: string,
  input: { deviceName: string; manifest: unknown },
): Promise<StartedPairing> {
  const name = parseDeviceName(input.deviceName);
  const manifest = parseManifest(input.manifest);
  if (!name.ok || !manifest.ok) throw new PairingError('invalid_input');
  const fingerprint = randomBase32(FINGERPRINT_CHARS);
  const res = await post(fetch, `${parseOrigin(origin)}/api/v1/pairing/start`, {
    device_name: name.value,
    public_fingerprint: fingerprint,
    workspace_manifest_hash: await sha256Hex(canonicalJson(manifest.value)),
  });
  if (res.status === 409) throw new PairingError('busy');
  // T44a: Access refused the service token (403) or the Worker refused the machine identity (401).
  if (res.status === 401 || res.status === 403) throw new PairingError('blocked_by_edge');
  if (res.status !== 201) throw new PairingError('unexpected_response');
  const data = ((await res.json()) as { data?: PairingStartResult }).data;
  const handle = normalizePairingHandle(data?.pairing_id);
  if (!data || !handle || !isPairingSecret(data.pairing_secret) || typeof data.expires_at !== 'number')
    throw new PairingError('unexpected_response');
  return {
    handle,
    displayHandle: formatPairingHandle(handle),
    fingerprint,
    displayFingerprint: formatFingerprint(fingerprint),
    secret: data.pairing_secret,
    expiresAt: data.expires_at,
    manifest: manifest.value,
  };
}

/**
 * Polls the exchange until the owner confirms (or the request expires), then stores the
 * one-time device token. A lost response cannot be repeated: start a fresh pairing.
 */
export async function completePairing(
  fetch: FetchLike,
  origin: string,
  started: StartedPairing,
  store: CredentialStore,
  options: {
    localPolicyRevision: number;
    now?: () => number;
    sleep?: (ms: number) => Promise<void>;
    intervalMs?: number;
  },
): Promise<{ deviceId: string }> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const url = `${parseOrigin(origin)}/api/v1/pairing/${started.handle}/exchange`;
  while (now() < started.expiresAt) {
    const res = await post(fetch, url, {
      pairing_secret: started.secret,
      manifest: started.manifest,
      local_policy_revision: options.localPolicyRevision,
    });
    if (res.status === 201) {
      const data = ((await res.json()) as { data?: PairingExchangeResult }).data;
      if (!data || !isDeviceToken(data.device_token) || typeof data.device_id !== 'string')
        throw new PairingError('unexpected_response');
      await store.write(data.device_token);
      return { deviceId: data.device_id };
    }
    const code = await errorCode(res);
    if (code === 'PAIRING_PENDING') {
      await sleep(options.intervalMs ?? 3_000);
      continue;
    }
    if (code === 'DEVICE_LIMIT') throw new PairingError('device_limit');
    if (code === 'POLICY_CHANGED') throw new PairingError('manifest_changed');
    if (code === 'NOT_FOUND') throw new PairingError('not_found_or_expired');
    throw new PairingError('unexpected_response');
  }
  throw new PairingError('not_found_or_expired');
}

/**
 * One heartbeat. On DEVICE_REVOKED the stored token is removed and DeviceRevoked is thrown,
 * so the companion stops before any further action.
 */
export async function sendHeartbeat(
  fetch: FetchLike,
  origin: string,
  store: CredentialStore,
  body: { manifest: DeviceManifest; localPolicyRevision: number; localStop: boolean },
): Promise<HeartbeatResult> {
  const token = await store.read();
  if (!token) throw new DeviceRevoked();
  const res = await post(
    fetch,
    `${parseOrigin(origin)}/api/v1/device/heartbeat`,
    {
      manifest: body.manifest,
      version: body.manifest.companion_version,
      local_policy_revision: body.localPolicyRevision,
      local_stop: body.localStop,
    },
    token,
  );
  if (res.status === 200) return ((await res.json()) as { data: HeartbeatResult }).data;
  const code = await errorCode(res);
  if (code === 'DEVICE_REVOKED' || code === 'AUTH_REQUIRED') {
    await store.remove();
    throw new DeviceRevoked();
  }
  if (code === 'POLICY_CHANGED') throw new PairingError('manifest_changed');
  throw new PairingError('unexpected_response');
}
