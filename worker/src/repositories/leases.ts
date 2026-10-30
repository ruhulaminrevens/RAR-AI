/**
 * Owner-wide model-call lease shared by Chat turns and Agent calls
 * (docs/05_Schema.md owners; docs/04_TRD.md ADR03). The lease is a
 * concurrency guard, never identity or a session.
 *
 * Pattern: the first statement of an acceptance batch claims the lease
 * conditionally; every later write in the same batch is conditional on
 * `leaseHeldBy(ownerId, requestId)`. If the claim loses, every dependent write
 * matches zero rows, so nothing partial is persisted and no upstream call is made.
 */

/** Claims the lease if it is free or expired. Exactly one concurrent caller wins. */
export function claimLease(
  db: D1Database,
  ownerId: string,
  requestId: string,
  now: number,
  ttlMs: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE owners
          SET lease_request_id = ?1, lease_expires_at = ?2
        WHERE id = ?3
          AND (lease_request_id IS NULL OR lease_expires_at <= ?4)`,
    )
    .bind(requestId, now + ttlMs, ownerId, now);
}

/** SQL predicate (with two bound parameters supplied by the caller) proving this request won. */
export const LEASE_HELD_PREDICATE =
  'EXISTS (SELECT 1 FROM owners WHERE id = ?{owner} AND lease_request_id = ?{request})';

export function leaseHeldBy(ownerParam: number, requestParam: number): string {
  return LEASE_HELD_PREDICATE.replace('{owner}', String(ownerParam)).replace(
    '{request}',
    String(requestParam),
  );
}

/** Releases only the matching lease; a stale finaliser cannot clear a newer winner. */
export function releaseLease(db: D1Database, ownerId: string, requestId: string): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE owners
          SET lease_request_id = NULL, lease_expires_at = NULL
        WHERE id = ?1 AND lease_request_id = ?2`,
    )
    .bind(ownerId, requestId);
}

export interface LeaseState {
  requestId: string | null;
  expiresAt: number | null;
}

export async function readLease(db: D1Database, ownerId: string): Promise<LeaseState | null> {
  const row = await db
    .prepare('SELECT lease_request_id, lease_expires_at FROM owners WHERE id = ?1')
    .bind(ownerId)
    .first<{ lease_request_id: string | null; lease_expires_at: number | null }>();
  if (!row) return null;
  return { requestId: row.lease_request_id, expiresAt: row.lease_expires_at };
}
