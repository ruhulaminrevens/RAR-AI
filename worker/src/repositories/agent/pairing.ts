import { AGENT_LIMITS } from '../../../../shared/limits';
import { deviceSlotFree, insertDevicePolicy } from './devices';
import { abortUnless, guardedBatch } from './guard';

/**
 * Pairing lifecycle (T30; docs/04_TRD.md "Machine identity and device protocol"):
 * start (anonymous, capped) -> confirm or reject (signed-in owner, fingerprint and name must
 * match) -> exchange (companion with the secret, once, before expiry) -> device + empty
 * policy. Every transition is a compare-and-set on state and expiry.
 */

export interface PairingRow {
  id: string;
  secret_hash: string;
  device_name: string;
  fingerprint: string;
  manifest_hash: string;
  owner_id: string | null;
  device_id: string | null;
  state: 'pending' | 'confirmed' | 'exchanged' | 'expired' | 'rejected';
  created_at: number;
  expires_at: number;
  confirmed_at: number | null;
  exchanged_at: number | null;
}

export async function readPairing(db: D1Database, id: string): Promise<PairingRow | null> {
  return db.prepare('SELECT * FROM pairing_requests WHERE id = ?1').bind(id).first<PairingRow>();
}

/** Bounded opportunistic cleanup: rows older than 24 h (every state), at most 25 per call. */
export function cleanupPairings(db: D1Database, now: number): D1PreparedStatement {
  return db
    .prepare(
      `DELETE FROM pairing_requests WHERE id IN (
         SELECT id FROM pairing_requests WHERE created_at < ?1 ORDER BY created_at LIMIT 25)`,
    )
    .bind(now - 24 * 60 * 60 * 1000);
}

export type ConfirmOutcome = 'confirmed' | 'not_found' | 'mismatch' | 'device_limit';

/** Owner confirmation; binds the pairing to `ownerId` only if a device slot is still free. */
export async function confirmPairing(
  db: D1Database,
  ownerId: string,
  id: string,
  deviceName: string,
  fingerprint: string,
  now: number,
): Promise<ConfirmOutcome> {
  const res = await db
    .prepare(
      `UPDATE pairing_requests SET state = 'confirmed', owner_id = ?2, confirmed_at = ?3
        WHERE id = ?1 AND state = 'pending' AND expires_at > ?3
          AND device_name = ?4 AND fingerprint = ?5 AND ${deviceSlotFree(2)}`,
    )
    .bind(id, ownerId, now, deviceName, fingerprint)
    .run();
  if ((res.meta.changes ?? 0) === 1) return 'confirmed';
  const row = await readPairing(db, id);
  if (!row || row.state !== 'pending' || row.expires_at <= now) return 'not_found';
  if (row.device_name !== deviceName || row.fingerprint !== fingerprint) return 'mismatch';
  return 'device_limit';
}

export async function rejectPairing(db: D1Database, id: string, now: number): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE pairing_requests SET state = 'rejected'
        WHERE id = ?1 AND state = 'pending' AND expires_at > ?2`,
    )
    .bind(id, now)
    .run();
  return (res.meta.changes ?? 0) === 1;
}

export interface ExchangeInput {
  pairing: PairingRow;
  deviceId: string;
  credentialHash: string;
  credentialPrefix: string;
  manifestJson: string;
  localPolicyRevision: number;
  now: number;
}

/**
 * One atomic batch: the guard re-checks state, expiry, the secret hash and the device cap;
 * then device, empty policy (nothing allowed until the owner grants it) and the exchanged
 * state. A concurrent second exchange fails the guard and writes nothing.
 */
export async function exchangePairing(db: D1Database, x: ExchangeInput): Promise<boolean> {
  const ownerId = x.pairing.owner_id;
  if (!ownerId) return false;
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM pairing_requests
                WHERE id = ?1 AND state = 'confirmed' AND owner_id = ?2 AND expires_at > ?3 AND secret_hash = ?4)
       AND ${deviceSlotFree(2)}
       AND EXISTS (SELECT 1 FROM owners WHERE id = ?2 AND status = 'active')`,
      x.pairing.id,
      ownerId,
      x.now,
      x.pairing.secret_hash,
    ),
    db
      .prepare(
        `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, manifest_json,
                              local_policy_revision, created_at)
         VALUES (?1, ?2, ?3, 'windows', ?4, ?5, ?6, ?7, ?8)`,
      )
      .bind(
        x.deviceId,
        ownerId,
        x.pairing.device_name,
        x.credentialHash,
        x.credentialPrefix,
        x.manifestJson,
        x.localPolicyRevision,
        x.now,
      ),
    insertDevicePolicy(db, ownerId, x.deviceId, x.localPolicyRevision, '{}', x.now),
    db
      .prepare(
        `UPDATE pairing_requests SET state = 'exchanged', exchanged_at = ?2, device_id = ?3
          WHERE id = ?1 AND state = 'confirmed'`,
      )
      .bind(x.pairing.id, x.now, x.deviceId),
  ]);
  return outcome.ok;
}

/** Machine heartbeat for an active device; zero rows means it was revoked meanwhile. */
export async function recordHeartbeat(
  db: D1Database,
  deviceId: string,
  localPolicyRevision: number,
  localStop: boolean,
  now: number,
): Promise<{ policy_revision: number } | null> {
  const res = await db.batch([
    db
      .prepare(
        `UPDATE devices SET last_seen_at = ?2, local_policy_revision = ?3, local_stop = ?4
          WHERE id = ?1 AND status = 'active'`,
      )
      .bind(deviceId, now, localPolicyRevision, localStop ? 1 : 0),
    db
      .prepare(
        `SELECT p.revision AS policy_revision FROM device_policies p JOIN devices d ON d.id = p.device_id
          WHERE p.device_id = ?1 AND d.status = 'active'`,
      )
      .bind(deviceId),
  ]);
  if ((res[0]?.meta.changes ?? 0) !== 1) return null;
  const row = res[1]?.results[0] as { policy_revision: number } | undefined;
  return row ?? null;
}

/**
 * Revocation (owner, compare-and-set on revision). In the same batch every unfinished task
 * of the device gets a task.device_revoked event; waiting tasks become cancelled and tasks
 * that already occupied the slot become failed with reconciliation_required, because an
 * effect on the computer may have happened (nothing is replayed).
 */
export async function revokeDeviceWithTasks(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  expectedRevision: number,
  now: number,
): Promise<boolean> {
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      "EXISTS (SELECT 1 FROM devices WHERE id = ?1 AND owner_id = ?2 AND revision = ?3 AND status = 'active')",
      deviceId,
      ownerId,
      expectedRevision,
    ),
    db
      .prepare(
        `UPDATE devices SET status = 'revoked', revoked_at = ?3, revision = revision + 1
          WHERE id = ?1 AND owner_id = ?2`,
      )
      .bind(deviceId, ownerId, now),
    db
      .prepare(
        `UPDATE tasks SET event_seq = event_seq + 1
          WHERE device_id = ?1 AND owner_id = ?2 AND status NOT IN ('completed', 'failed', 'cancelled')`,
      )
      .bind(deviceId, ownerId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'task.device_revoked', '{}', ?3 FROM tasks
          WHERE device_id = ?1 AND owner_id = ?2 AND status NOT IN ('completed', 'failed', 'cancelled')`,
      )
      .bind(deviceId, ownerId, now),
    db
      .prepare(
        `UPDATE tasks SET status = 'cancelled', error_code = 'DEVICE_REVOKED', finished_at = ?3, updated_at = ?3,
                          revision = revision + 1
          WHERE device_id = ?1 AND owner_id = ?2 AND status IN ('queued', 'waiting_device')`,
      )
      .bind(deviceId, ownerId, now),
    db
      .prepare(
        `UPDATE tasks SET status = 'failed', error_code = 'DEVICE_REVOKED', phase = NULL, lease_expires_at = NULL,
                          active_interval_started_at = NULL, reconciliation_required = 1,
                          finished_at = ?3, updated_at = ?3, revision = revision + 1
          WHERE device_id = ?1 AND owner_id = ?2
            AND status IN ('running', 'needs_input', 'paused_budget', 'cancelling')`,
      )
      .bind(deviceId, ownerId, now),
  ]);
  return outcome.ok;
}

export const PAIRING_TTL_MS = AGENT_LIMITS.pairingTtlMs;
