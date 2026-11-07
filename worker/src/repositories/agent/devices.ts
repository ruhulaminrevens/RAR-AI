import { AGENT_LIMITS } from '../../../../shared/limits';

/**
 * Device and pairing primitives (T29; docs/05_Schema.md revision2 devices, pairing_requests,
 * device_policies). Every read that serves a person filters by the verified owner_id; a
 * machine request is resolved only from the SHA-256 of its bearer token.
 */

export interface DeviceRow {
  id: string;
  owner_id: string;
  name: string;
  platform: 'windows';
  credential_prefix: string;
  status: 'active' | 'revoked';
  revision: number;
  manifest_json: string;
  local_policy_revision: number;
  last_seen_at: number | null;
  local_stop: number;
  created_at: number;
  revoked_at: number | null;
}

/** Columns safe to return; credential_hash never leaves the repository. */
const DEVICE_COLUMNS =
  'id, owner_id, name, platform, credential_prefix, status, revision, manifest_json, local_policy_revision, last_seen_at, local_stop, created_at, revoked_at';

export interface NewDevice {
  id: string;
  ownerId: string;
  name: string;
  credentialHash: string;
  credentialPrefix: string;
  manifestJson: string;
  localPolicyRevision: number;
  now: number;
}

/**
 * Inserts a device only while the user has fewer than 3 active devices. Zero changes means
 * the cap was reached (or a concurrent pairing won the last slot); callers in a larger batch
 * put `deviceSlotFree` into an abortUnless guard instead.
 */
export function insertDeviceUnderCap(db: D1Database, d: NewDevice): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, manifest_json,
                            local_policy_revision, created_at)
       SELECT ?1, ?2, ?3, 'windows', ?4, ?5, ?6, ?7, ?8
        WHERE ${deviceSlotFree(2)}`,
    )
    .bind(
      d.id,
      d.ownerId,
      d.name,
      d.credentialHash,
      d.credentialPrefix,
      d.manifestJson,
      d.localPolicyRevision,
      d.now,
    );
}

/** SQL predicate: the user bound at ?{owner} has a free active-device slot. */
export function deviceSlotFree(ownerParam: number): string {
  return `(SELECT count(*) FROM devices WHERE owner_id = ?${ownerParam} AND status = 'active') < ${AGENT_LIMITS.maxActiveDevicesPerUser}`;
}

export async function readOwnedDevice(
  db: D1Database,
  ownerId: string,
  deviceId: string,
): Promise<DeviceRow | null> {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE id = ?1 AND owner_id = ?2`)
    .bind(deviceId, ownerId)
    .first<DeviceRow>();
}

export async function listOwnedDevices(db: D1Database, ownerId: string): Promise<DeviceRow[]> {
  const res = await db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE owner_id = ?1 ORDER BY created_at DESC, id DESC`)
    .bind(ownerId)
    .all<DeviceRow>();
  return res.results;
}

/** Machine identity: the active device whose token hashes to `credentialHash`, if any. */
export async function activeDeviceByCredentialHash(
  db: D1Database,
  credentialHash: string,
): Promise<DeviceRow | null> {
  return db
    .prepare(`SELECT ${DEVICE_COLUMNS} FROM devices WHERE credential_hash = ?1 AND status = 'active'`)
    .bind(credentialHash)
    .first<DeviceRow>();
}

/** Revocation compare-and-set; never deletes the row (tasks keep their reference). */
export function revokeDevice(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  expectedRevision: number,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE devices SET status = 'revoked', revoked_at = ?4, revision = revision + 1
        WHERE id = ?1 AND owner_id = ?2 AND revision = ?3 AND status = 'active'`,
    )
    .bind(deviceId, ownerId, expectedRevision, now);
}

export interface NewPairing {
  id: string;
  secretHash: string;
  deviceName: string;
  fingerprint: string;
  manifestHash: string;
  now: number;
}

/** Starts a pairing only while fewer than 3 unexpired pending requests exist overall. */
export function insertPairingUnderCap(db: D1Database, p: NewPairing): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO pairing_requests (id, secret_hash, device_name, fingerprint, manifest_hash, created_at, expires_at)
       SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?6 + ${AGENT_LIMITS.pairingTtlMs}
        WHERE (SELECT count(*) FROM pairing_requests WHERE state = 'pending' AND expires_at > ?6)
              < ${AGENT_LIMITS.maxPendingPairings}`,
    )
    .bind(p.id, p.secretHash, p.deviceName, p.fingerprint, p.manifestHash, p.now);
}

export function insertDevicePolicy(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  localRevision: number,
  rulesJson: string,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `INSERT INTO device_policies (device_id, owner_id, local_revision, rules_json, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5)`,
    )
    .bind(deviceId, ownerId, localRevision, rulesJson, now);
}
