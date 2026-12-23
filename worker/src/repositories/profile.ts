import { ApiError } from '../errors';

/** The signed-in person's own name and photo (T149). Every statement is scoped to their own id. */
async function storage<T>(work: Promise<T>): Promise<T> {
  try {
    return await work;
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/** The owners revision is bumped too, so an open Members page cannot overwrite the new name unseen. */
export async function setOwnName(db: D1Database, id: string, name: string): Promise<void> {
  const row = await storage(
    db
      .prepare('UPDATE owners SET display_name = ?2, revision = revision + 1 WHERE id = ?1 RETURNING id')
      .bind(id, name)
      .first<{ id: string }>(),
  );
  if (!row) throw new ApiError('NOT_FOUND');
}

/** Version of the stored photo, or null without one. A failure means "no photo": it never blocks sign-in. */
export async function photoVersion(db: D1Database, id: string): Promise<number | null> {
  try {
    const row = await db
      .prepare('SELECT updated_at FROM profile_photos WHERE owner_id = ?1')
      .bind(id)
      .first<{ updated_at: number }>();
    return row?.updated_at ?? null;
  } catch {
    return null;
  }
}

export async function readPhoto(db: D1Database, id: string): Promise<Uint8Array | null> {
  const row = await storage(
    db
      .prepare('SELECT jpeg FROM profile_photos WHERE owner_id = ?1')
      .bind(id)
      .first<{ jpeg: ArrayBuffer | number[] }>(),
  );
  if (!row) return null;
  return Array.isArray(row.jpeg) ? Uint8Array.from(row.jpeg) : new Uint8Array(row.jpeg);
}

export async function savePhoto(db: D1Database, id: string, jpeg: Uint8Array, now: number): Promise<number> {
  // Always a new version, so a second photo in the same millisecond is not hidden by the first one's URL.
  const row = await storage(
    db
      .prepare(
        `INSERT INTO profile_photos (owner_id, jpeg, updated_at) VALUES (?1, ?2, ?3)
         ON CONFLICT (owner_id) DO UPDATE
           SET jpeg = excluded.jpeg, updated_at = MAX(excluded.updated_at, profile_photos.updated_at + 1)
         RETURNING updated_at`,
      )
      .bind(id, jpeg, now)
      .first<{ updated_at: number }>(),
  );
  if (!row) throw new ApiError('STORAGE_UNAVAILABLE');
  return row.updated_at;
}

export async function deletePhoto(db: D1Database, id: string): Promise<void> {
  await storage(db.prepare('DELETE FROM profile_photos WHERE owner_id = ?1').bind(id).run());
}
