import {
  DEVICE_BODY_MAX_BYTES,
  DEVICE_START_MAX_BYTES,
  PAIRING_HANDLE_CHARS,
  PAIRING_SECRET_PREFIX,
  type DeviceView,
  type PairingExchangeResult,
  type PairingStartResult,
  type PairingView,
} from '../../../shared/contracts/devices';
import { hexEqual, randomBase32, randomBase64url, sha256Hex } from '../../../shared/crypto';
import { AGENT_LIMITS } from '../../../shared/limits';
import {
  canonicalJson,
  hasExactKeys,
  isHex64,
  isLocalRevision,
  isPairingSecret,
  isPlainRecord,
  normalizeFingerprint,
  normalizePairingHandle,
  parseDeviceName,
  parseManifest,
} from '../../../shared/validation/devices';
import { mintDeviceToken, type DeviceAuth } from '../device-auth';
import { ApiError } from '../errors';
import { json } from '../http';
import { insertPairingUnderCap, listOwnedDevices, type DeviceRow } from '../repositories/agent/devices';
import {
  cleanupPairings,
  confirmPairing,
  exchangePairing,
  readPairing,
  recordHeartbeat,
  rejectPairing,
  revokeDeviceWithTasks,
} from '../repositories/agent/pairing';
import { storePendingManifest } from '../repositories/agent/policies';
import { guardedBatch } from '../repositories/agent/guard';
import { wakeWaitingStatements } from '../repositories/agent/lifecycle';
import type { Env } from '../env';
import type { Fetcher, ModelRegistry } from '../services/providers/openrouter';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/**
 * Pairing and device routes (T30). Machine handlers (start, exchange, heartbeat) are called
 * by the companion without Access; owner handlers run behind Access JWT through the owner
 * router and are owner-only until member Agent (T94).
 */

export interface MachineContext {
  request: Request;
  db: D1Database;
  /** T34: provider keys and limits for the model broker. */
  env: Env;
  registry: ModelRegistry;
  upstream: Fetcher;
  now: () => number;
  params: Record<string, string>;
}

/** POST /api/v1/pairing/start {device_name, public_fingerprint, workspace_manifest_hash}. */
export async function postPairingStart({ request, db, now }: MachineContext): Promise<Response> {
  const body = await readJsonBody(request, DEVICE_START_MAX_BYTES);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['device_name', 'public_fingerprint', 'workspace_manifest_hash'])
  )
    throw new ApiError('VALIDATION');
  const name = parseDeviceName(body.device_name);
  const fingerprint = normalizeFingerprint(body.public_fingerprint);
  if (!name.ok || !fingerprint || !isHex64(body.workspace_manifest_hash)) throw new ApiError('VALIDATION');
  const t = now();
  const pairingId = randomBase32(PAIRING_HANDLE_CHARS);
  const secret = `${PAIRING_SECRET_PREFIX}${randomBase64url(32)}`;
  const [, inserted] = await db.batch([
    cleanupPairings(db, t),
    insertPairingUnderCap(db, {
      id: pairingId,
      secretHash: await sha256Hex(secret),
      deviceName: name.value,
      fingerprint,
      manifestHash: body.workspace_manifest_hash,
      now: t,
    }),
  ]);
  // Busy: three unexpired requests already wait (anyone can start, so the cap is global).
  if ((inserted?.meta.changes ?? 0) !== 1) throw new ApiError('BUSY');
  const result: PairingStartResult = {
    pairing_id: pairingId,
    pairing_secret: secret,
    expires_at: t + AGENT_LIMITS.pairingTtlMs,
  };
  return json(result, 201);
}

/**
 * POST /api/v1/pairing/:id/exchange {pairing_secret, manifest, local_policy_revision}.
 * Unknown ID, wrong secret, expiry, rejection and replay all read as NOT_FOUND; before the
 * owner confirms the companion gets PAIRING_PENDING and polls again.
 */
export async function postPairingExchange({ request, db, now, params }: MachineContext): Promise<Response> {
  const id = normalizePairingHandle(params.id);
  const body = await readJsonBody(request, DEVICE_BODY_MAX_BYTES);
  if (
    !id ||
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['pairing_secret', 'manifest', 'local_policy_revision'])
  )
    throw new ApiError('VALIDATION');
  const manifest = parseManifest(body.manifest);
  if (!isPairingSecret(body.pairing_secret) || !manifest.ok || !isLocalRevision(body.local_policy_revision))
    throw new ApiError('VALIDATION');
  const t = now();
  const pairing = await readPairing(db, id);
  const secretHash = await sha256Hex(body.pairing_secret);
  if (!pairing || !hexEqual(pairing.secret_hash, secretHash) || pairing.expires_at <= t)
    throw new ApiError('NOT_FOUND');
  if (pairing.state === 'pending') throw new ApiError('PAIRING_PENDING');
  if (pairing.state !== 'confirmed') throw new ApiError('NOT_FOUND');
  const manifestJson = canonicalJson(manifest.value);
  // The manifest must be the one announced at start (identity or manifest change -> refused).
  if (!hexEqual(pairing.manifest_hash, await sha256Hex(manifestJson))) throw new ApiError('POLICY_CHANGED');
  const deviceId = crypto.randomUUID();
  const token = await mintDeviceToken(randomBase64url(32));
  const ok = await exchangePairing(db, {
    pairing,
    deviceId,
    credentialHash: token.hash,
    credentialPrefix: token.prefix,
    manifestJson,
    localPolicyRevision: body.local_policy_revision,
    now: t,
  });
  if (!ok) {
    const again = await readPairing(db, id);
    if (again?.state === 'confirmed' && again.expires_at > t) throw new ApiError('DEVICE_LIMIT');
    throw new ApiError('NOT_FOUND');
  }
  const result: PairingExchangeResult = { device_id: deviceId, device_token: token.token };
  return json(result, 201);
}

/** POST /api/v1/device/heartbeat {manifest, version, local_policy_revision, local_stop}. */
export async function postHeartbeat(
  { request, db, now }: MachineContext,
  auth: Extract<DeviceAuth, { ok: true }>,
): Promise<Response> {
  const body = await readJsonBody(request, DEVICE_BODY_MAX_BYTES);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['manifest', 'version', 'local_policy_revision', 'local_stop'])
  )
    throw new ApiError('VALIDATION');
  const manifest = parseManifest(body.manifest);
  if (
    !manifest.ok ||
    typeof body.version !== 'string' ||
    body.version !== manifest.value.companion_version ||
    !isLocalRevision(body.local_policy_revision) ||
    typeof body.local_stop !== 'boolean'
  )
    throw new ApiError('VALIDATION');
  const stored = await db
    .prepare('SELECT manifest_json FROM devices WHERE id = ?1')
    .bind(auth.deviceId)
    .first<{ manifest_json: string }>();
  // A changed manifest waits for the owner's review (T31) and never replaces the stored one here.
  if (!stored) throw new ApiError('DEVICE_REVOKED');
  const reported = canonicalJson(manifest.value);
  if (stored.manifest_json !== reported) {
    await storePendingManifest(db, auth.deviceId, reported).run();
    throw new ApiError('POLICY_CHANGED');
  }
  const t = now();
  const beat = await recordHeartbeat(db, auth.deviceId, body.local_policy_revision, body.local_stop, t);
  if (!beat) throw new ApiError('DEVICE_REVOKED');
  // Tasks that waited for this computer (and never started) return to the queue.
  await guardedBatch(db, wakeWaitingStatements(db, auth.deviceId, t));
  return json({ server_time: t, revoked: false, policy_revision: beat.policy_revision });
}

// ---- Owner routes (Access JWT, owner-only) -------------------------------------------

function handleParam(raw: string | undefined): string {
  const id = normalizePairingHandle(raw);
  if (!id) throw new ApiError('NOT_FOUND');
  return id;
}

/** GET /api/v1/pairing/:id -> what the computer shows, for comparison. */
export const getPairing: RouteHandler = async ({ env, params, now }) => {
  const row = await readPairing(env.DB, handleParam(params.id));
  if (!row || row.state !== 'pending' || row.expires_at <= now()) throw new ApiError('NOT_FOUND');
  const view: PairingView = {
    pairing_id: row.id,
    device_name: row.device_name,
    fingerprint: row.fingerprint,
    expires_at: row.expires_at,
  };
  return json(view);
};

/** POST /api/v1/pairing/:id/confirm {device_name, fingerprint}; both must match the computer. */
export const postPairingConfirm: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const id = handleParam(params.id);
  const body = await readJsonBody(request);
  if (!isPlainRecord(body) || !hasExactKeys(body, ['device_name', 'fingerprint']))
    throw new ApiError('VALIDATION');
  const name = parseDeviceName(body.device_name);
  const fingerprint = normalizeFingerprint(body.fingerprint);
  if (!name.ok || !fingerprint) throw new ApiError('VALIDATION');
  const outcome = await confirmPairing(env.DB, ownerId, id, name.value, fingerprint, now());
  if (outcome === 'not_found') throw new ApiError('NOT_FOUND');
  if (outcome === 'mismatch') throw new ApiError('VALIDATION');
  if (outcome === 'device_limit') throw new ApiError('DEVICE_LIMIT');
  return json({ confirmed: true });
};

/** POST /api/v1/pairing/:id/reject {} -> the computer's exchange then reads NOT_FOUND. */
export const postPairingReject: RouteHandler = async ({ request, env, params, now }) => {
  const id = handleParam(params.id);
  const body = await readJsonBody(request);
  if (!isPlainRecord(body) || Object.keys(body).length !== 0) throw new ApiError('VALIDATION');
  if (!(await rejectPairing(env.DB, id, now()))) throw new ApiError('NOT_FOUND');
  return json({ rejected: true });
};

function deviceView(row: DeviceRow): DeviceView {
  let workspaces: DeviceView['workspaces'] = [];
  try {
    const parsed = parseManifest(JSON.parse(row.manifest_json));
    if (parsed.ok) workspaces = parsed.value.workspaces;
  } catch {
    workspaces = [];
  }
  return {
    id: row.id,
    name: row.name,
    platform: row.platform,
    status: row.status,
    revision: row.revision,
    workspaces,
    local_stop: row.local_stop === 1,
    last_seen_at: row.last_seen_at,
    created_at: row.created_at,
    revoked_at: row.revoked_at,
  };
}

/** GET /api/v1/devices -> sanitized devices (no credential material). */
export const getDevices: RouteHandler = async ({ env, ownerId }) => {
  return json({ items: (await listOwnedDevices(env.DB, ownerId)).map(deviceView) });
};

/** DELETE /api/v1/devices/:id {expected_revision} -> revoked; unfinished tasks end visibly. */
export const removeDevice: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const body = await readJsonBody(request);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['expected_revision']) ||
    typeof body.expected_revision !== 'number' ||
    !Number.isSafeInteger(body.expected_revision) ||
    body.expected_revision < 0
  )
    throw new ApiError('VALIDATION');
  const id = params.id ?? '';
  const ok = await revokeDeviceWithTasks(env.DB, ownerId, id, body.expected_revision, now());
  if (!ok) {
    const exists = await env.DB.prepare('SELECT status FROM devices WHERE id = ?1 AND owner_id = ?2')
      .bind(id, ownerId)
      .first<{ status: string }>();
    throw new ApiError(exists?.status === 'active' ? 'REVISION_CONFLICT' : 'NOT_FOUND');
  }
  return json({ revoked: true });
};
