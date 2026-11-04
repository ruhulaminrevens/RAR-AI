/**
 * Provider-key records (docs/05_Schema.md provider_keys, T84). Every statement
 * carries the owner predicate; ciphertext and IV never leave this module except
 * through readKeyMaterial for the generation path (T85).
 */
import type { PaidProviderId, ProviderKeyDto } from '../../../shared/contracts/admin';
import { ApiError } from '../errors';

interface Row {
  id: string;
  provider_id: PaidProviderId;
  last4: string;
  provider_limit_micro_usd: number | null;
  provider_limit_remaining_micro_usd: number | null;
  provider_limit_reset: string | null;
  provider_limit_checked_at: number;
  created_at: number;
  updated_at: number;
  revision: number;
}

const COLUMNS =
  'id, provider_id, last4, provider_limit_micro_usd, provider_limit_remaining_micro_usd, provider_limit_reset, provider_limit_checked_at, created_at, updated_at, revision';

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

const usd = (micro: number | null) => (micro === null ? null : micro / 1_000_000);

export function toDto(r: Row): ProviderKeyDto {
  return {
    provider_id: r.provider_id,
    last4: r.last4,
    created_at: r.created_at,
    updated_at: r.updated_at,
    limit_usd: usd(r.provider_limit_micro_usd),
    limit_remaining_usd: usd(r.provider_limit_remaining_micro_usd),
    limit_reset: r.provider_limit_reset,
    checked_at: r.provider_limit_checked_at,
    revision: r.revision,
  };
}

export function listProviderKeys(db: D1Database, ownerId: string): Promise<ProviderKeyDto[]> {
  return guarded(async () => {
    const { results } = await db
      .prepare(`SELECT ${COLUMNS} FROM provider_keys WHERE owner_id = ?1 ORDER BY provider_id`)
      .bind(ownerId)
      .all<Row>();
    return results.map(toDto);
  });
}

/** The record ID is part of the encryption's additional data, so it is fixed before encrypting. */
export function existingKeyRecord(
  db: D1Database,
  ownerId: string,
  providerId: PaidProviderId,
): Promise<{ id: string; revision: number } | null> {
  return guarded(() =>
    db
      .prepare('SELECT id, revision FROM provider_keys WHERE owner_id = ?1 AND provider_id = ?2')
      .bind(ownerId, providerId)
      .first<{ id: string; revision: number }>(),
  );
}

export interface SealedKey {
  id: string;
  ciphertext: Uint8Array;
  iv: Uint8Array;
  last4: string;
  limitMicroUsd: number | null;
  remainingMicroUsd: number | null;
  reset: string | null;
}

/** Creates (no record yet) or replaces (record at the expected revision) the owner's key for a provider. */
export function saveProviderKey(
  db: D1Database,
  ownerId: string,
  providerId: PaidProviderId,
  sealed: SealedKey,
  write: { create: true } | { create: false; expectedRevision: number },
  now: number,
): Promise<ProviderKeyDto> {
  return guarded(async () => {
    if (write.create) {
      const row = await db
        .prepare(
          `INSERT INTO provider_keys (id, owner_id, provider_id, ciphertext, iv, last4, provider_limit_micro_usd,
                                      provider_limit_remaining_micro_usd, provider_limit_reset, provider_limit_checked_at,
                                      created_at, updated_at, revision)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10, ?10, 0)
           ON CONFLICT (owner_id, provider_id) DO NOTHING
           RETURNING ${COLUMNS}`,
        )
        .bind(
          sealed.id,
          ownerId,
          providerId,
          sealed.ciphertext,
          sealed.iv,
          sealed.last4,
          sealed.limitMicroUsd,
          sealed.remainingMicroUsd,
          sealed.reset,
          now,
        )
        .first<Row>();
      if (!row) throw new ApiError('REVISION_CONFLICT');
      return toDto(row);
    }
    const row = await db
      .prepare(
        `UPDATE provider_keys
            SET ciphertext = ?4, iv = ?5, last4 = ?6, provider_limit_micro_usd = ?7,
                provider_limit_remaining_micro_usd = ?8, provider_limit_reset = ?9,
                provider_limit_checked_at = ?10, updated_at = max(updated_at, ?10), revision = revision + 1
          WHERE owner_id = ?1 AND provider_id = ?2 AND id = ?3 AND revision = ?11
          RETURNING ${COLUMNS}`,
      )
      .bind(
        ownerId,
        providerId,
        sealed.id,
        sealed.ciphertext,
        sealed.iv,
        sealed.last4,
        sealed.limitMicroUsd,
        sealed.remainingMicroUsd,
        sealed.reset,
        now,
        write.expectedRevision,
      )
      .first<Row>();
    if (row) return toDto(row);
    const exists = await existingKeyRecord(db, ownerId, providerId);
    throw new ApiError(exists ? 'REVISION_CONFLICT' : 'NOT_FOUND');
  });
}

export function deleteProviderKey(
  db: D1Database,
  ownerId: string,
  providerId: PaidProviderId,
  expectedRevision: number,
): Promise<void> {
  return guarded(async () => {
    const row = await db
      .prepare(
        'DELETE FROM provider_keys WHERE owner_id = ?1 AND provider_id = ?2 AND revision = ?3 RETURNING id',
      )
      .bind(ownerId, providerId, expectedRevision)
      .first<{ id: string }>();
    if (row) return;
    const exists = await existingKeyRecord(db, ownerId, providerId);
    throw new ApiError(exists ? 'REVISION_CONFLICT' : 'NOT_FOUND');
  });
}

/** Stores freshly read provider limits for the current key record (T87); the revision is unchanged. */
export function updateKeyLimits(
  db: D1Database,
  ownerId: string,
  providerId: PaidProviderId,
  recordId: string,
  limits: { limitMicroUsd: number | null; remainingMicroUsd: number | null; reset: string | null },
  now: number,
): Promise<ProviderKeyDto> {
  return guarded(async () => {
    const row = await db
      .prepare(
        `UPDATE provider_keys
            SET provider_limit_micro_usd = ?4, provider_limit_remaining_micro_usd = ?5,
                provider_limit_reset = ?6, provider_limit_checked_at = max(provider_limit_checked_at, ?7)
          WHERE owner_id = ?1 AND provider_id = ?2 AND id = ?3
          RETURNING ${COLUMNS}`,
      )
      .bind(ownerId, providerId, recordId, limits.limitMicroUsd, limits.remainingMicroUsd, limits.reset, now)
      .first<Row>();
    // The key was replaced or deleted meanwhile: the caller refreshes its view.
    if (!row) throw new ApiError('REVISION_CONFLICT');
    return toDto(row);
  });
}

/** Ciphertext for one decryption inside the generation path (T85); never serialised. */
export function readKeyMaterial(
  db: D1Database,
  ownerId: string,
  providerId: PaidProviderId,
): Promise<{ id: string; ciphertext: Uint8Array; iv: Uint8Array } | null> {
  return guarded(async () => {
    const row = await db
      .prepare('SELECT id, ciphertext, iv FROM provider_keys WHERE owner_id = ?1 AND provider_id = ?2')
      .bind(ownerId, providerId)
      .first<{ id: string; ciphertext: ArrayBuffer | number[]; iv: ArrayBuffer | number[] }>();
    if (!row) return null;
    const bytes = (v: ArrayBuffer | number[]) => (Array.isArray(v) ? Uint8Array.from(v) : new Uint8Array(v));
    return { id: row.id, ciphertext: bytes(row.ciphertext), iv: bytes(row.iv) };
  });
}
