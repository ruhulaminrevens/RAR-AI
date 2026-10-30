import type { BackupConversation, BackupDocument, BackupTurn } from '../../../shared/contracts/backup';
import type { Locale, Theme } from '../../../shared/contracts/settings';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { snapshotRead } from './db';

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
       FROM turns WHERE owner_id = ?1) AS text_chars`;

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
          'SELECT id, title, created_at FROM conversations WHERE owner_id = ?1 ORDER BY created_at, id',
        )
        .bind(ownerId),
      db
        .prepare(
          `SELECT conversation_id, input_text, output_text, requested_model, provider_id, status, created_at
             FROM turns WHERE owner_id = ?1 AND status IN ('completed', 'failed', 'interrupted')
            ORDER BY conversation_id, ordinal`,
        )
        .bind(ownerId),
      db
        .prepare(
          "SELECT COUNT(*) AS n FROM turns WHERE owner_id = ?1 AND status IN ('accepted', 'dispatching')",
        )
        .bind(ownerId),
    ]);
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  const [settingsRes, convRes, turnRes, activeRes] = results;
  const settings = settingsRes?.results[0] as { theme: Theme; locale: Locale } | undefined;
  if (!settings) throw new ApiError('STORAGE_UNAVAILABLE');
  const turnsByConversation = new Map<string, BackupTurn[]>();
  for (const row of (turnRes?.results ?? []) as (Record<string, unknown> & { conversation_id: string })[]) {
    const list = turnsByConversation.get(row.conversation_id) ?? [];
    list.push({
      input_text: row.input_text as string,
      output_text: row.output_text as string,
      model_id: row.requested_model as string,
      provider_id: row.provider_id as BackupTurn['provider_id'],
      status: row.status as BackupTurn['status'],
      created_at: row.created_at as number,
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
  return {
    schema_version: 1,
    exported_at: now,
    settings: { theme: settings.theme, locale: settings.locale },
    conversations,
    omitted_active_count: (activeRes?.results[0] as { n: number } | undefined)?.n ?? 0,
  };
}
