import type { AttachmentMeta, ConversationSummary, Turn } from '../../../shared/contracts/conversations';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { ATTACHMENT_META_COLUMNS, groupMeta, type AttachmentMetaRow } from './attachments';
import {
  ADMISSION_BYTE_BUDGET,
  CONVERSATION_OVERHEAD_BYTES,
  OWNED_EXPORT_BYTES_SQL,
  utf8Bytes,
} from '../services/admission';
import { atomicBatch, changesOf, isConstraintError, snapshotRead } from './db';
import { BILLING_COLUMNS, type BillingRow } from './turnBilling';

const SUMMARY_COLUMNS = 'id, title, revision, created_at, updated_at';
const TURN_COLUMNS = `id, conversation_id, input_text, output_text, requested_model, provider_id, actual_model, status, error_code, created_at, finished_at, retry_of, ${BILLING_COLUMNS}`;

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

export type CreateOutcome = { created: boolean; conversation: ConversationSummary };

/**
 * Idempotent create by client-supplied UUID (docs/04_TRD.md): a new ID inserts
 * (201); the same owned ID returns the existing row (200) unchanged; an ID held
 * by another owner is never revealed and is reported as IDEMPOTENCY_CONFLICT.
 * Insert and read run in one batch so the outcome reflects one snapshot.
 */
export function createConversation(
  db: D1Database,
  ownerId: string,
  input: { id: string; title: string },
  now: number,
): Promise<CreateOutcome> {
  return guarded(async () => {
    let results: D1Result[];
    try {
      ({ results } = await atomicBatch(db, [
        db
          .prepare(
            `INSERT INTO conversations (id, owner_id, title, created_at, updated_at)
             SELECT ?2, ?1, ?3, ?4, ?4
              WHERE (SELECT COUNT(*) FROM conversations WHERE owner_id = ?1) < ?5
                AND ${OWNED_EXPORT_BYTES_SQL} + ?6 <= ?7
             ON CONFLICT (id) DO NOTHING`,
          )
          .bind(
            ownerId,
            input.id,
            input.title,
            now,
            LIMITS.importMaxConversations,
            utf8Bytes(input.title) + CONVERSATION_OVERHEAD_BYTES,
            ADMISSION_BYTE_BUDGET,
          ),
        db
          .prepare(`SELECT ${SUMMARY_COLUMNS} FROM conversations WHERE id = ?1 AND owner_id = ?2`)
          .bind(input.id, ownerId),
      ]));
    } catch (err) {
      // Validation runs first, so a constraint failure here is unexpected storage state.
      if (isConstraintError(err)) throw new ApiError('STORAGE_UNAVAILABLE');
      throw err;
    }
    const [insert, select] = results;
    const row = select?.results[0] as ConversationSummary | undefined;
    if (insert && row) return { created: changesOf(insert) === 1, conversation: row };
    // Not inserted and not ours: either another owner's ID or the admission limit.
    const taken = await db.prepare('SELECT 1 AS t FROM conversations WHERE id = ?1').bind(input.id).first();
    throw new ApiError(taken ? 'IDEMPOTENCY_CONFLICT' : 'STORAGE_LIMIT');
  });
}

/**
 * SQL expression giving `column` with the Bangla NFC mappings applied (T18b):
 * য় ড় ঢ় single code points -> letter + nukta, and ো ৌ two-part forms -> single
 * code points. Titles written since T18b are already NFC (no-op for them);
 * older titles are matched through this fold instead of being rewritten, since
 * D1 has no NFC function and a rewrite could push a title past its 120
 * code point CHECK. Each owner has at most 100 conversations, so the cost is small.
 */
export function banglaFold(column: string): string {
  return [
    ['char(2527)', 'char(2479, 2492)'], // য় U+09DF -> U+09AF U+09BC
    ['char(2524)', 'char(2465, 2492)'], // ড় U+09DC -> U+09A1 U+09BC
    ['char(2525)', 'char(2466, 2492)'], // ঢ় U+09DD -> U+09A2 U+09BC
    ['char(2503, 2494)', 'char(2507)'], // ো U+09C7 U+09BE -> U+09CB
    ['char(2503, 2519)', 'char(2508)'], // ৌ U+09C7 U+09D7 -> U+09CC
  ].reduce((expr, [from, to]) => `replace(${expr}, ${from}, ${to})`, column);
}

/** Recent-first page ordered by (updated_at DESC, id DESC); fetches one extra row to detect more. */
export function listConversations(
  db: D1Database,
  ownerId: string,
  opts: { pattern: string | null; limit: number; after: { updatedAt: number; id: string } | null },
): Promise<ConversationSummary[]> {
  return guarded(async () => {
    const where = ['owner_id = ?1'];
    const binds: (string | number)[] = [ownerId];
    if (opts.pattern !== null) {
      binds.push(opts.pattern);
      where.push(`${banglaFold('title')} LIKE ?${binds.length} ESCAPE '\\'`);
    }
    if (opts.after) {
      binds.push(opts.after.updatedAt, opts.after.id);
      const u = binds.length - 1;
      where.push(`(updated_at < ?${u} OR (updated_at = ?${u} AND id < ?${u + 1}))`);
    }
    binds.push(opts.limit + 1);
    const { results } = await db
      .prepare(
        `SELECT ${SUMMARY_COLUMNS} FROM conversations
          WHERE ${where.join(' AND ')}
          ORDER BY updated_at DESC, id DESC
          LIMIT ?${binds.length}`,
      )
      .bind(...binds)
      .all<ConversationSummary>();
    return results;
  });
}

/**
 * Owned conversation plus one page of turns (newest-first query, one extra row
 * to detect older turns), read in one batch so both come from the same snapshot.
 * Returns null when the conversation does not exist for this owner.
 */
export function readConversationPage(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  opts: { limit: number; beforeOrdinal: number | null },
): Promise<{
  conversation: ConversationSummary;
  turnsDesc: (Turn & BillingRow & { ordinal: number })[];
  attachments: Map<string, AttachmentMeta[]>;
} | null> {
  return guarded(async () => {
    const before = opts.beforeOrdinal ?? Number.MAX_SAFE_INTEGER;
    const [conv, turns, attachments] = await snapshotRead(db, [
      db
        .prepare(`SELECT ${SUMMARY_COLUMNS} FROM conversations WHERE id = ?1 AND owner_id = ?2`)
        .bind(conversationId, ownerId),
      db
        .prepare(
          `SELECT ${TURN_COLUMNS}, ordinal FROM turns
            WHERE conversation_id = ?1 AND owner_id = ?2 AND ordinal < ?3
            ORDER BY ordinal DESC
            LIMIT ?4`,
        )
        .bind(conversationId, ownerId, before, opts.limit + 1),
      // Attachment metadata for exactly the same page of turns, from the same snapshot.
      db
        .prepare(
          `SELECT ${ATTACHMENT_META_COLUMNS} FROM turn_attachments
            WHERE owner_id = ?2 AND turn_id IN (
              SELECT id FROM turns WHERE conversation_id = ?1 AND owner_id = ?2 AND ordinal < ?3
               ORDER BY ordinal DESC LIMIT ?4)
            ORDER BY turn_id, ordinal`,
        )
        .bind(conversationId, ownerId, before, opts.limit + 1),
    ]);
    const conversation = conv?.results[0] as ConversationSummary | undefined;
    if (!conversation) return null;
    return {
      conversation,
      turnsDesc: (turns?.results ?? []) as (Turn & BillingRow & { ordinal: number })[],
      attachments: groupMeta((attachments?.results ?? []) as AttachmentMetaRow[]),
    };
  });
}

async function diagnoseMiss(
  db: D1Database,
  ownerId: string,
  id: string,
): Promise<{ revision: number } | null> {
  return db
    .prepare('SELECT revision FROM conversations WHERE id = ?1 AND owner_id = ?2')
    .bind(id, ownerId)
    .first<{ revision: number }>();
}

/** Rename with revision compare-and-set; updated_at never moves backwards. */
export function renameConversation(
  db: D1Database,
  ownerId: string,
  id: string,
  input: { title: string; expectedRevision: number },
  now: number,
): Promise<ConversationSummary> {
  return guarded(async () => {
    const row = await db
      .prepare(
        `UPDATE conversations
            SET title = ?3, revision = revision + 1, updated_at = max(updated_at, ?4)
          WHERE id = ?1 AND owner_id = ?2 AND revision = ?5
          RETURNING ${SUMMARY_COLUMNS}`,
      )
      .bind(id, ownerId, input.title, now, input.expectedRevision)
      .first<ConversationSummary>();
    if (row) return row;
    if (!(await diagnoseMiss(db, ownerId, id))) throw new ApiError('NOT_FOUND');
    throw new ApiError('REVISION_CONFLICT');
  });
}

/**
 * Active generation in this conversation: an accepted/dispatching turn whose
 * request still holds the owner's unexpired model-call lease. An active turn
 * whose lease has expired is stale (crash/abandoned) and does not block delete;
 * its quota attempt stays recorded in usage_buckets, which delete never touches.
 */
const LIVE_GENERATION_IN_CONVERSATION = `EXISTS (
  SELECT 1 FROM turns t JOIN owners o ON o.id = t.owner_id
   WHERE t.conversation_id = ?1 AND t.owner_id = ?2
     AND t.status IN ('accepted', 'dispatching')
     AND o.lease_request_id = t.request_id
     AND o.lease_expires_at > ?4)`;

/**
 * Hard delete in one conditional statement: owned + expected revision + no live
 * generation. Turns cascade through the composite ownership FK. On a miss the
 * cause is classified afterwards (NOT_FOUND, REVISION_CONFLICT or BUSY).
 */
export function deleteConversation(
  db: D1Database,
  ownerId: string,
  id: string,
  expectedRevision: number,
  now: number,
): Promise<void> {
  return guarded(async () => {
    const deleted = await db
      .prepare(
        `DELETE FROM conversations
          WHERE id = ?1 AND owner_id = ?2 AND revision = ?3
            AND NOT ${LIVE_GENERATION_IN_CONVERSATION}
          RETURNING id`,
      )
      .bind(id, ownerId, expectedRevision, now)
      .first<{ id: string }>();
    // RETURNING, not meta.changes: D1 counts cascaded child deletes in `changes`.
    if (deleted) return;
    const current = await diagnoseMiss(db, ownerId, id);
    if (!current) throw new ApiError('NOT_FOUND');
    if (current.revision !== expectedRevision) throw new ApiError('REVISION_CONFLICT');
    throw new ApiError('BUSY');
  });
}
