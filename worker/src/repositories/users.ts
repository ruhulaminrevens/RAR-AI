/**
 * People of the deployment (docs/04_TRD.md ADR11, docs/05_Schema.md revision7):
 * the owners table holds one owner plus up to 10 invited members. Identity is
 * resolved only from a verified Access JWT: the owner by OWNER_SUB, a member by
 * a bound sub, or — at a member's first sign-in — by the JWT's email matching an
 * invited, active, unbound member, bound to that sub in one guarded update.
 */
export type Role = 'owner' | 'member';

export interface SignedInUser {
  id: string;
  role: Role;
  displayName: string;
  /** Member's daily share of the free pool; ignored for the owner. */
  dailyFreeLimit: number;
}

interface UserRow {
  id: string;
  role: Role;
  status: 'active' | 'suspended';
  email: string | null;
  display_name: string;
  daily_free_limit: number;
  last_active_at: number | null;
}

const SELECT_BY_SUB = `SELECT id, role, status, email, display_name, daily_free_limit, last_active_at
                         FROM owners WHERE access_sub = ?1`;

/** last_active_at is written at most once per hour per person. */
export const LAST_ACTIVE_INTERVAL_MS = 3_600_000;

const EMAIL_RE =
  /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

/** Lowercased, trimmed email, or null when the value is not a plausible address (≤254 chars). */
export function normalizeEmail(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const email = value.trim().toLowerCase();
  if (email.length < 3 || email.length > 254 || !EMAIL_RE.test(email)) return null;
  return email;
}

function toUser(row: UserRow): SignedInUser {
  return {
    id: row.id,
    role: row.role,
    displayName: row.display_name,
    dailyFreeLimit: row.daily_free_limit,
  };
}

async function touch(db: D1Database, row: UserRow, now: number): Promise<void> {
  if (row.last_active_at !== null && now - row.last_active_at < LAST_ACTIVE_INTERVAL_MS) return;
  try {
    await db
      .prepare(
        `UPDATE owners SET last_active_at = ?2
          WHERE id = ?1 AND (last_active_at IS NULL OR last_active_at < ?3)`,
      )
      .bind(row.id, now, now - LAST_ACTIVE_INTERVAL_MS)
      .run();
  } catch {
    // Best effort: activity time never blocks a request.
  }
}

/**
 * Resolves a verified Access identity. Throws only on storage failure (the
 * caller fails closed); returns null when the identity has no access.
 */
export async function resolveUser(
  db: D1Database,
  identity: { sub: string; email: string | null; ownerSub: string; now: number },
): Promise<SignedInUser | null> {
  const { sub, email, ownerSub, now } = identity;
  if (sub === ownerSub) {
    const row = await db.prepare(SELECT_BY_SUB).bind(sub).first<UserRow>();
    // Configured but not provisioned: no public first-user signup.
    if (!row || row.role !== 'owner') return null;
    if (row.email === null && email !== null) {
      try {
        // The owner was provisioned by sub only; record the verified address once.
        await db
          .prepare(
            `UPDATE owners SET email = ?2
              WHERE id = ?1 AND email IS NULL AND NOT EXISTS (SELECT 1 FROM owners WHERE email = ?2)`,
          )
          .bind(row.id, email)
          .run();
      } catch {
        // Best effort; the owner is identified by OWNER_SUB, not by email.
      }
    }
    await touch(db, row, now);
    return toUser(row);
  }

  let row = await db.prepare(SELECT_BY_SUB).bind(sub).first<UserRow>();
  if (!row && email !== null) {
    // First sign-in of an invited member: bind this verified sub to the invitation.
    try {
      await db
        .prepare(
          `UPDATE owners SET access_sub = ?1
            WHERE email = ?2 AND role = 'member' AND status = 'active' AND access_sub IS NULL`,
        )
        .bind(sub, email)
        .run();
    } catch {
      // A concurrent first sign-in may have bound it already; the read below decides.
    }
    row = await db.prepare(SELECT_BY_SUB).bind(sub).first<UserRow>();
  }
  // Only the configured OWNER_SUB is ever the owner; suspended members are refused.
  if (!row || row.role !== 'member' || row.status !== 'active') return null;
  await touch(db, row, now);
  return toUser(row);
}
