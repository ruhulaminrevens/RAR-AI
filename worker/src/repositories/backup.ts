import type {
  BackupAttachment,
  BackupConversation,
  BackupDocument,
  BackupTurn,
} from '../../../shared/contracts/backup';
import type { Locale, Theme } from '../../../shared/contracts/settings';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import type { ImportPlan } from '../../../shared/validation/backup';
import {
  ADMISSION_BYTE_BUDGET,
  ATTACHMENT_OVERHEAD_BYTES,
  CONVERSATION_OVERHEAD_BYTES,
  MEMORY_OVERHEAD_BYTES,
  OWNED_EXPORT_BYTES_SQL,
  TURN_OVERHEAD_BYTES,
  utf8Bytes,
} from '../services/admission';
import { atomicBatch, snapshotRead } from './db';

/** Owned totals used by export pre-checks and storage admission (terminal turns only are exported). */
export interface OwnedTotals {
  conversations: number;
  terminalTurns: number;
  activeTurns: number;
  /** Code points of all exportable strings (titles, inputs, outputs, model IDs). */
  textChars: number;
}

const TOTALS_SQL = `SELECT
  (SELECT COUNT(*) FROM conversations WHERE owner_id = ?1) AS conversations,
  (SELECT COUNT(*) FROM turns WHERE owner_id = ?1 AND status IN ('completed', 'failed', 'interrupted')) AS terminal_turns,
  (SELECT COUNT(*) FROM turns WHERE owner_id = ?1 AND status IN ('accepted', 'dispatching')) AS active_turns,
  (SELECT COALESCE(SUM(length(title)), 0) FROM conversations WHERE owner_id = ?1)
  + (SELECT COALESCE(SUM(length(input_text) + length(output_text) + length(requested_model)), 0)
       FROM turns WHERE owner_id = ?1)
  + (SELECT COALESCE(SUM(length(COALESCE(text, '')) + length(name)), 0)
       FROM turn_attachments WHERE owner_id = ?1) AS text_chars`;

export async function ownedTotals(db: D1Database, ownerId: string): Promise<OwnedTotals> {
  try {
    const row = await db.prepare(TOTALS_SQL).bind(ownerId).first<{
      conversations: number;
      terminal_turns: number;
      active_turns: number;
      text_chars: number;
    }>();
    return {
      conversations: row?.conversations ?? 0,
      terminalTurns: row?.terminal_turns ?? 0,
      activeTurns: row?.active_turns ?? 0,
      textChars: row?.text_chars ?? 0,
    };
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/**
 * Consistent owned snapshot (one D1 batch = one transaction): settings,
 * conversations, terminal turns and the active-turn count all come from the
 * same point in time. Fails explicitly with EXPORT_TOO_LARGE instead of
 * truncating. Identity, IDs, leases and usage are never included.
 */
export async function exportSnapshot(db: D1Database, ownerId: string, now: number): Promise<BackupDocument> {
  const totals = await ownedTotals(db, ownerId);
  // Cheap pre-check before loading rows; every code point is at least one UTF-8 byte.
  if (
    totals.conversations > LIMITS.importMaxConversations ||
    totals.terminalTurns > LIMITS.importMaxTurns ||
    totals.textChars > LIMITS.importMaxBytes
  ) {
    throw new ApiError('EXPORT_TOO_LARGE');
  }
  let results: D1Result[];
  try {
    results = await snapshotRead(db, [
      db.prepare('SELECT theme, locale FROM settings WHERE owner_id = ?1').bind(ownerId),
      db
        .prepare(
          'SELECT id, title, created_at FROM conversations WHERE owner_id = ?1 ORDER BY created_at, rowid',
        )
        .bind(ownerId),
      db
        .prepare(
          `SELECT id, conversation_id, input_text, output_text, requested_model, provider_id, status, created_at
             FROM turns WHERE owner_id = ?1 AND status IN ('completed', 'failed', 'interrupted')
            ORDER BY conversation_id, ordinal`,
        )
        .bind(ownerId),
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM turns WHERE owner_id = ?1 AND status IN ('accepted', 'dispatching')",
        )
        .bind(ownerId),
      db
        .prepare('SELECT kind, text FROM memories WHERE owner_id = ?1 ORDER BY created_at, rowid')
        .bind(ownerId),
      db
        .prepare(
          `SELECT a.turn_id, a.kind, a.name, a.mime, a.bytes, a.sha256, a.chars, a.text
             FROM turn_attachments a JOIN turns t ON t.id = a.turn_id AND t.owner_id = a.owner_id
            WHERE a.owner_id = ?1 AND t.status IN ('completed', 'failed', 'interrupted')
            ORDER BY a.turn_id, a.ordinal`,
        )
        .bind(ownerId),
    ]);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  const [settingsRes, convRes, turnRes, activeRes, memoryRes, attachmentRes] = results;
  const attachmentsByTurn = new Map<string, BackupAttachment[]>();
  for (const a of (attachmentRes?.results ?? []) as {
    turn_id: string;
    kind: 'text' | 'image';
    name: string;
    mime: string;
    bytes: number;
    sha256: string;
    chars: number;
    text: string | null;
  }[]) {
    const list = attachmentsByTurn.get(a.turn_id) ?? [];
    list.push(
      a.kind === 'image'
        ? { kind: 'image', name: a.name, mime: 'image/jpeg', bytes: a.bytes, sha256: a.sha256 }
        : {
            kind: 'text',
            name: a.name,
            mime: a.mime,
            bytes: a.bytes,
            sha256: a.sha256,
            chars: a.chars,
            text: a.text ?? '',
          },
    );
    attachmentsByTurn.set(a.turn_id, list);
  }
  const settings = settingsRes?.results[0] as { theme: Theme; locale: Locale } | undefined;
  if (!settings) throw new ApiError('STORAGE_UNAVAILABLE');
  const turnsByConversation = new Map<string, BackupTurn[]>();
  for (const row of (turnRes?.results ?? []) as (Record<string, unknown> & { conversation_id: string })[]) {
    const list = turnsByConversation.get(row.conversation_id) ?? [];
    const attachments = attachmentsByTurn.get(row.id as string);
    list.push({
      input_text: row.input_text as string,
      output_text: row.output_text as string,
      model_id: row.requested_model as string,
      provider_id: row.provider_id as BackupTurn['provider_id'],
      status: row.status as BackupTurn['status'],
      created_at: row.created_at as number,
      ...(attachments ? { attachments } : {}),
    });
    turnsByConversation.set(row.conversation_id, list);
  }
  const conversations: BackupConversation[] = (
    (convRes?.results ?? []) as { id: string; title: string; created_at: number }[]
  ).map((c) => ({ title: c.title, created_at: c.created_at, turns: turnsByConversation.get(c.id) ?? [] }));
  const turnCount = conversations.reduce((n, c) => n + c.turns.length, 0);
  if (conversations.length > LIMITS.importMaxConversations || turnCount > LIMITS.importMaxTurns) {
    throw new ApiError('EXPORT_TOO_LARGE');
  }
  const memoryRows = (memoryRes?.results ?? []) as { kind: string; text: string }[];
  return {
    schema_version: 2,
    exported_at: now,
    settings: { theme: settings.theme, locale: settings.locale },
    conversations,
    memories: {
      profile: memoryRows.find((r) => r.kind === 'profile')?.text ?? null,
      notes: memoryRows.filter((r) => r.kind === 'note').map((r) => r.text),
    },
    omitted_active_count: (activeRes?.results[0] as { n: number } | undefined)?.n ?? 0,
  };
}

export interface ImportResult {
  imported_conversations: number;
  imported_turns: number;
  settings_applied: boolean;
  /** Version 2: notes are always added as new notes; the profile only fills an empty one. */
  imported_memory_notes: number;
  memory_profile_applied: boolean;
}

/**
 * Imported memory must fit the caps after the import. A profile is imported
 * only into an empty profile slot, so its size counts only then.
 */
function memoryFitsSql(n: {
  notes: number;
  maxNotes: number;
  noteChars: number;
  profile: number;
  total: number;
}) {
  return `(
  (SELECT COUNT(*) FROM memories WHERE owner_id = ?1 AND kind = 'note') + ?${n.notes} <= ?${n.maxNotes}
  AND (SELECT COALESCE(SUM(length(text)), 0) FROM memories WHERE owner_id = ?1) + ?${n.noteChars}
      + CASE WHEN EXISTS (SELECT 1 FROM memories WHERE owner_id = ?1 AND kind = 'profile') THEN 0 ELSE ?${n.profile} END
      <= ?${n.total})`;
}

/** error_code stored on imported failed/interrupted turns (the backup format carries no error code). */
export const IMPORTED_TURN_ERROR = 'IMPORTED';

/**
 * Atomic import (one D1 batch = one transaction). The first statement claims the
 * owner lease for this import only if no generation is live and the result stays
 * exportable (conversation/turn counts and the byte budget); every insert is
 * conditional on holding that lease, and the lease is released at the end. Any
 * constraint failure rolls back everything. All IDs and ownership are
 * regenerated, retry references are dropped and history is never replaced.
 */
export async function importBackup(
  db: D1Database,
  ownerId: string,
  plan: ImportPlan,
  now: number,
): Promise<ImportResult> {
  const importId = crypto.randomUUID();
  const held = 'EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND lease_request_id = ?2)';
  const notes = plan.memories?.notes ?? [];
  const profile = plan.memories?.profile ?? null;
  const notesChars = notes.reduce((n, s) => n + Array.from(s).length, 0);
  const profileChars = profile === null ? 0 : Array.from(profile).length;
  let newBytes = 0;
  const statements: D1PreparedStatement[] = [];
  const inserts: D1PreparedStatement[] = [];
  for (const conv of plan.conversations) {
    const convId = crypto.randomUUID();
    const updatedAt = conv.turns.reduce((max, t) => Math.max(max, t.created_at), conv.created_at);
    newBytes += utf8Bytes(conv.title) + CONVERSATION_OVERHEAD_BYTES;
    inserts.push(
      db
        .prepare(
          `INSERT INTO conversations (id, owner_id, title, created_at, updated_at)
           SELECT ?3, ?1, ?4, ?5, ?6 WHERE ${held}`,
        )
        .bind(ownerId, importId, convId, conv.title, conv.created_at, updatedAt),
    );
    conv.turns.forEach((t, i) => {
      newBytes +=
        utf8Bytes(t.input_text) + utf8Bytes(t.output_text) + utf8Bytes(t.model_id) + TURN_OVERHEAD_BYTES;
      const turnId = crypto.randomUUID();
      inserts.push(
        db
          .prepare(
            `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                                requested_model, provider_id, status, error_code, retry_of, created_at, finished_at)
             SELECT ?3, ?4, ?1, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, NULL, ?13, ?13 WHERE ${held}`,
          )
          .bind(
            ownerId,
            importId,
            turnId,
            crypto.randomUUID(),
            convId,
            i + 1,
            t.input_text,
            t.output_text,
            t.model_id,
            t.provider_id,
            t.status,
            t.status === 'completed' ? null : IMPORTED_TURN_ERROR,
            t.created_at,
          ),
      );
      t.attachments.forEach((a, ordinal) => {
        const isText = a.kind === 'text';
        newBytes +=
          (isText ? utf8Bytes(a.text) : 0) +
          utf8Bytes(a.name) +
          utf8Bytes(a.mime) +
          ATTACHMENT_OVERHEAD_BYTES;
        inserts.push(
          db
            .prepare(
              `INSERT INTO turn_attachments (id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored)
               SELECT ?3, ?4, ?1, ?5, ?12, ?6, ?7, ?8, ?9, ?10, ?11, ?13 WHERE ${held}`,
            )
            .bind(
              ownerId,
              importId,
              crypto.randomUUID(),
              turnId,
              ordinal,
              a.name,
              a.mime,
              a.bytes,
              a.sha256,
              isText ? a.chars : 0,
              isText ? a.text : null,
              a.kind,
              isText ? 1 : 0,
            ),
        );
      });
    });
  }
  // Imported memory text also counts toward the exportable size.
  for (const text of notes) newBytes += utf8Bytes(text) + MEMORY_OVERHEAD_BYTES;
  if (profile !== null) newBytes += utf8Bytes(profile) + MEMORY_OVERHEAD_BYTES;

  statements.push(
    db
      .prepare(
        `UPDATE owners SET lease_request_id = ?2, lease_expires_at = ?3
          WHERE id = ?1 AND (lease_request_id IS NULL OR lease_expires_at <= ?4)
            AND (SELECT COUNT(*) FROM conversations WHERE owner_id = ?1) + ?5 <= ?6
            AND (SELECT COUNT(*) FROM turns WHERE owner_id = ?1) + ?7 <= ?8
            AND ${OWNED_EXPORT_BYTES_SQL} + ?9 <= ?10
            AND ${memoryFitsSql({ notes: 11, maxNotes: 12, noteChars: 13, profile: 14, total: 15 })}`,
      )
      .bind(
        ownerId,
        importId,
        now + LIMITS.modelLeaseMs,
        now,
        plan.conversations.length,
        LIMITS.importMaxConversations,
        plan.turnCount,
        LIMITS.importMaxTurns,
        newBytes,
        ADMISSION_BYTE_BUDGET,
        notes.length,
        LIMITS.memoryMaxNotes,
        notesChars,
        profileChars,
        LIMITS.memoryTotalMaxChars,
      ),
    ...inserts,
  );
  for (const text of notes) {
    statements.push(
      db
        .prepare(
          `INSERT INTO memories (id, owner_id, kind, text, revision, created_at, updated_at)
           SELECT ?3, ?1, 'note', ?4, 0, ?5, ?5 WHERE ${held}`,
        )
        .bind(ownerId, importId, crypto.randomUUID(), text, now),
    );
  }
  if (profile !== null) {
    statements.push(
      db
        .prepare(
          `INSERT INTO memories (id, owner_id, kind, text, revision, created_at, updated_at)
           SELECT ?3, ?1, 'profile', ?4, 0, ?5, ?5
            WHERE ${held} AND NOT EXISTS (SELECT 1 FROM memories WHERE owner_id = ?1 AND kind = 'profile')`,
        )
        .bind(ownerId, importId, crypto.randomUUID(), profile, now),
    );
  }
  if (plan.settings) {
    statements.push(
      db
        .prepare(
          `UPDATE settings SET theme = ?3, locale = ?4, revision = revision + 1, updated_at = ?5
            WHERE owner_id = ?1 AND ${held}`,
        )
        .bind(ownerId, importId, plan.settings.theme, plan.settings.locale, now),
    );
  }
  statements.push(
    db
      .prepare(
        'UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL WHERE id = ?1 AND lease_request_id = ?2',
      )
      .bind(ownerId, importId),
  );

  const profileIndex = profile === null ? -1 : 1 + inserts.length + notes.length;
  let claimed: boolean;
  let profileApplied: boolean;
  try {
    const { changes } = await atomicBatch(db, statements);
    claimed = changes[0] === 1;
    profileApplied = profileIndex > 0 && changes[profileIndex] === 1;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    // A constraint failure rolled back the whole import.
    throw new ApiError('VALIDATION');
  }
  if (claimed) {
    return {
      imported_conversations: plan.conversations.length,
      imported_turns: plan.turnCount,
      settings_applied: plan.settings !== null,
      imported_memory_notes: notes.length,
      memory_profile_applied: profileApplied,
    };
  }
  // Nothing was written: a live generation holds the lease, or the result would not be exportable.
  const lease = await db
    .prepare('SELECT lease_request_id AS r, lease_expires_at AS e FROM owners WHERE id = ?1')
    .bind(ownerId)
    .first<{ r: string | null; e: number | null }>();
  if (lease?.r && (lease.e ?? 0) > now) throw new ApiError('BUSY');
  if (notes.length > 0 || profile !== null) {
    const fits = await db
      .prepare(`SELECT ${memoryFitsSql({ notes: 2, maxNotes: 3, noteChars: 4, profile: 5, total: 6 })} AS ok`)
      .bind(
        ownerId,
        notes.length,
        LIMITS.memoryMaxNotes,
        notesChars,
        profileChars,
        LIMITS.memoryTotalMaxChars,
      )
      .first<{ ok: number }>();
    if (!fits?.ok) throw new ApiError('MEMORY_LIMIT');
  }
  throw new ApiError('STORAGE_LIMIT');
}
