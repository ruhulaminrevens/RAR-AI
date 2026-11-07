import { DEVICE_TOKEN_PREFIX } from '../../../shared/contracts/devices';
import { sha256Hex } from '../../../shared/crypto';
import { isDeviceToken } from '../../../shared/validation/devices';
import type { ErrorCode } from '../../../shared/contracts/errors';

/**
 * Machine identity (T30; docs/04_TRD.md "Machine identity and device protocol"): the
 * companion sends `Authorization: Bearer rard_…`. Only the SHA-256 of the token is looked
 * up; owner_id and device_id come from that row, never from the request. Access JWTs are
 * not accepted here, and owner routes never accept a device token (they read only the
 * Access assertion header).
 */
export type DeviceAuth =
  | { ok: true; deviceId: string; ownerId: string; credentialPrefix: string }
  | { ok: false; code: Extract<ErrorCode, 'AUTH_REQUIRED' | 'DEVICE_REVOKED'> };

export async function authenticateDevice(request: Request, db: D1Database): Promise<DeviceAuth> {
  const header = request.headers.get('authorization') ?? '';
  const match = /^Bearer ([^\s]+)$/.exec(header);
  const token = match?.[1];
  if (!isDeviceToken(token)) return { ok: false, code: 'AUTH_REQUIRED' };
  const hash = await sha256Hex(token);
  const row = await db
    .prepare(
      `SELECT d.id, d.owner_id, d.status, d.credential_prefix, o.status AS owner_status
         FROM devices d JOIN owners o ON o.id = d.owner_id
        WHERE d.credential_hash = ?1`,
    )
    .bind(hash)
    .first<{
      id: string;
      owner_id: string;
      status: string;
      credential_prefix: string;
      owner_status: string;
    }>();
  if (!row) return { ok: false, code: 'AUTH_REQUIRED' };
  if (row.status !== 'active' || row.owner_status !== 'active') return { ok: false, code: 'DEVICE_REVOKED' };
  return { ok: true, deviceId: row.id, ownerId: row.owner_id, credentialPrefix: row.credential_prefix };
}

/** New device token and its stored forms. The raw token leaves the Worker exactly once. */
export async function mintDeviceToken(
  random: string,
): Promise<{ token: string; hash: string; prefix: string }> {
  const token = `${DEVICE_TOKEN_PREFIX}${random}`;
  return { token, hash: await sha256Hex(token), prefix: random.slice(0, 8) };
}
