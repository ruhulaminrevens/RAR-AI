/**
 * Owner-controlled memory (docs/05_Schema.md revision5, ADR09). Every statement
 * carries the owner predicate. Count/size caps are part of the same guarded
 * statement as the write, so two devices cannot jointly exceed them. No model
 * call ever writes here.
 */
import type { MemoryListDto, MemoryNoteDto, MemoryProfileDto } from '../../../shared/contracts/memory';
import { detectSecrets } from '../../../shared/router/dataClass';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';

// Persistent context never accepts Chat overrides, including for Confirm-tier matches.
function checkMemory(text: string | null) {
  if (text && detectSecrets(text).length) throw new ApiError('MEMORY_SECRET');
}

interface Row {
  id: string;
  kind: 'profile' | 'note';
  text: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

const toNote = (r: Row): MemoryNoteDto => ({
  id: r.id,
  text: r.text,
  created_at: r.created_at,
  updated_at: r.updated_at,
  revision: r.revision,
});
const toProfile = (r: Row): MemoryProfileDto => ({
  text: r.text,
  updated_at: r.updated_at,
  revision: r.revision,
});

const TOTAL_CHARS_SQL = '(SELECT COALESCE(SUM(length(text)), 0) FROM memories WHERE owner_id = ?1)';
const NOTE_COUNT_SQL = "(SELECT COUNT(*) FROM memories WHERE owner_id = ?1 AND kind = 'note')";
const COLUMNS = 'id, kind, text, revision, created_at, updated_at';

export interface MemorySnapshot {
  enabled: boolean;
  profile: string | null;
  /** Oldest first, for a stable context block. */
  notes: string[];
}

export function listMemories(db: D1Database, ownerId: string): Promise<MemoryListDto> {
  return guarded(async () => {
    const [rowsRes, settingsRes] = await db.batch([
      db
        .prepare(`SELECT ${COLUMNS} FROM memories WHERE owner_id = ?1 ORDER BY updated_at DESC, rowid DESC`)
        .bind(ownerId),
      db.prepare('SELECT memory_enabled FROM settings WHERE owner_id = ?1').bind(ownerId),
    ]);
    const rows = (rowsRes?.results ?? []) as Row[];
    const settings = settingsRes?.results[0] as { memory_enabled: number } | undefined;
    if (!settings) throw new ApiError('STORAGE_UNAVAILABLE');
    const profileRow = rows.find((r) => r.kind === 'profile');
    const notes = rows.filter((r) => r.kind === 'note');
    return {
      profile: profileRow ? toProfile(profileRow) : null,
      notes: notes.map(toNote),
      enabled: settings.memory_enabled === 1,
      usage: {
        chars: rows.reduce((n, r) => n + Array.from(r.text).length, 0),
        count: notes.length,
        limits: {
          notes: LIMITS.memoryMaxNotes,
          note_chars: LIMITS.memoryNoteMaxChars,
          profile_chars: LIMITS.memoryProfileMaxChars,
          total_chars: LIMITS.memoryTotalMaxChars,
        },
      },
    };
  });
}

/** For context assembly: null when memory is off or empty. */
export function memoryForContext(db: D1Database, ownerId: string): Promise<MemorySnapshot | null> {
  return guarded(async () => {
    const [settingsRes, rowsRes] = await db.batch([
      db.prepare('SELECT memory_enabled FROM settings WHERE owner_id = ?1').bind(ownerId),
      db
        .prepare(`SELECT kind, text FROM memories WHERE owner_id = ?1 ORDER BY created_at, rowid`)
        .bind(ownerId),
    ]);
    const enabled = (settingsRes?.results[0] as { memory_enabled: number } | undefined)?.memory_enabled === 1;
    if (!enabled) return null;
    const rows = (rowsRes?.results ?? []) as { kind: string; text: string }[];
    // Keep legacy data editable by its owner, but never include flagged rows in model context.
    const safe = rows.filter((row) => !detectSecrets(row.text).length);
    // Enabled but empty is returned as such (T82b): the instruction then explains how to save notes.
    return {
      enabled,
      profile: safe.find((r) => r.kind === 'profile')?.text ?? null,
      notes: safe.filter((r) => r.kind === 'note').map((r) => r.text),
    };
  });
}

/**
 * Idempotent create by browser UUID. Same ID and text -> the stored note
 * (replay); same ID with other text, or an ID owned elsewhere -> 409.
 */
export function createNote(
  db: D1Database,
  ownerId: string,
  input: { id: string; text: string },
  now: number,
): Promise<{ note: MemoryNoteDto; created: boolean }> {
  return guarded(async () => {
    checkMemory(input.text);
    const inserted = await db
      .prepare(
        `INSERT INTO memories (id, owner_id, kind, text, revision, created_at, updated_at)
         SELECT ?2, ?1, 'note', ?3, 0, ?4, ?4
          WHERE ${NOTE_COUNT_SQL} < ?5 AND ${TOTAL_CHARS_SQL} + length(?3) <= ?6
         ON CONFLICT (id) DO NOTHING
         RETURNING ${COLUMNS}`,
      )
      .bind(ownerId, input.id, input.text, now, LIMITS.memoryMaxNotes, LIMITS.memoryTotalMaxChars)
      .first<Row>();
    if (inserted) return { note: toNote(inserted), created: true };
    const existing = await db
      .prepare(`SELECT ${COLUMNS}, owner_id FROM memories WHERE id = ?1`)
      .bind(input.id)
      .first<Row & { owner_id: string }>();
    if (existing) {
      if (existing.owner_id === ownerId && existing.kind === 'note' && existing.text === input.text) {
        return { note: toNote(existing), created: false };
      }
      throw new ApiError('IDEMPOTENCY_CONFLICT');
    }
    throw new ApiError('MEMORY_LIMIT');
  });
}

async function classifyMiss(
  db: D1Database,
  ownerId: string,
  id: string,
  expectedRevision: number,
): Promise<never> {
  const row = await db
    .prepare("SELECT revision FROM memories WHERE id = ?1 AND owner_id = ?2 AND kind = 'note'")
    .bind(id, ownerId)
    .first<{ revision: number }>();
  if (!row) throw new ApiError('NOT_FOUND');
  if (row.revision !== expectedRevision) throw new ApiError('REVISION_CONFLICT');
  throw new ApiError('MEMORY_LIMIT');
}

export function updateNote(
  db: D1Database,
  ownerId: string,
  id: string,
  input: { text: string; expectedRevision: number },
  now: number,
): Promise<MemoryNoteDto> {
  return guarded(async () => {
    checkMemory(input.text);
    const row = await db
      .prepare(
        `UPDATE memories SET text = ?3, revision = revision + 1, updated_at = max(updated_at, ?4)
          WHERE id = ?2 AND owner_id = ?1 AND kind = 'note' AND revision = ?5
            AND ${TOTAL_CHARS_SQL} - length(text) + length(?3) <= ?6
          RETURNING ${COLUMNS}`,
      )
      .bind(ownerId, id, input.text, now, input.expectedRevision, LIMITS.memoryTotalMaxChars)
      .first<Row>();
    if (row) return toNote(row);
    return classifyMiss(db, ownerId, id, input.expectedRevision);
  });
}

export function deleteNote(
  db: D1Database,
  ownerId: string,
  id: string,
  expectedRevision: number,
): Promise<void> {
  return guarded(async () => {
    const row = await db
      .prepare(
        "DELETE FROM memories WHERE id = ?2 AND owner_id = ?1 AND kind = 'note' AND revision = ?3 RETURNING id",
      )
      .bind(ownerId, id, expectedRevision)
      .first<{ id: string }>();
    if (row) return;
    await classifyMiss(db, ownerId, id, expectedRevision);
  });
}

/**
 * Creates (expected_revision 0 and no profile yet), updates (matching revision)
 * or clears (text null) the single profile.
 */
export function putProfile(
  db: D1Database,
  ownerId: string,
  input: { text: string | null; expectedRevision: number },
  now: number,
): Promise<MemoryProfileDto | null> {
  return guarded(async () => {
    checkMemory(input.text);
    const current = await db
      .prepare(`SELECT ${COLUMNS} FROM memories WHERE owner_id = ?1 AND kind = 'profile'`)
      .bind(ownerId)
      .first<Row>();
    if (input.text === null) {
      if (!current) {
        if (input.expectedRevision !== 0) throw new ApiError('REVISION_CONFLICT');
        return null;
      }
      const removed = await db
        .prepare(
          "DELETE FROM memories WHERE owner_id = ?1 AND kind = 'profile' AND revision = ?2 RETURNING id",
        )
        .bind(ownerId, input.expectedRevision)
        .first<{ id: string }>();
      if (!removed) throw new ApiError('REVISION_CONFLICT');
      return null;
    }
    if (!current) {
      if (input.expectedRevision !== 0) throw new ApiError('REVISION_CONFLICT');
      const created = await db
        .prepare(
          `INSERT INTO memories (id, owner_id, kind, text, revision, created_at, updated_at)
           SELECT ?2, ?1, 'profile', ?3, 0, ?4, ?4 WHERE ${TOTAL_CHARS_SQL} + length(?3) <= ?5
           ON CONFLICT DO NOTHING
           RETURNING ${COLUMNS}`,
        )
        .bind(ownerId, crypto.randomUUID(), input.text, now, LIMITS.memoryTotalMaxChars)
        .first<Row>();
      if (created) return toProfile(created);
      // Either another device created it first (unique index) or the size cap was hit.
      const raced = await db
        .prepare("SELECT 1 AS x FROM memories WHERE owner_id = ?1 AND kind = 'profile'")
        .bind(ownerId)
        .first();
      throw new ApiError(raced ? 'REVISION_CONFLICT' : 'MEMORY_LIMIT');
    }
    const updated = await db
      .prepare(
        `UPDATE memories SET text = ?2, revision = revision + 1, updated_at = max(updated_at, ?3)
          WHERE owner_id = ?1 AND kind = 'profile' AND revision = ?4
            AND ${TOTAL_CHARS_SQL} - length(text) + length(?2) <= ?5
          RETURNING ${COLUMNS}`,
      )
      .bind(ownerId, input.text, now, input.expectedRevision, LIMITS.memoryTotalMaxChars)
      .first<Row>();
    if (updated) return toProfile(updated);
    const again = await db
      .prepare("SELECT revision FROM memories WHERE owner_id = ?1 AND kind = 'profile'")
      .bind(ownerId)
      .first<{ revision: number }>();
    if (!again || again.revision !== input.expectedRevision) throw new ApiError('REVISION_CONFLICT');
    throw new ApiError('MEMORY_LIMIT');
  });
}
