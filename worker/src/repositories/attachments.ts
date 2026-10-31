/**
 * Turn attachments (docs/05_Schema.md turn_attachments, R29). Rows are written
 * only inside the turn acceptance batch (see repositories/turns.ts); this module
 * holds the statements and the read helpers. Every query carries the owner
 * predicate. Raw file bytes are never stored, only extracted text; an image
 * (R30) is recorded as metadata only (kind image, text NULL, stored 0).
 */
import type { AttachmentInput, AttachmentMeta, Turn } from '../../../shared/contracts/conversations';
import { ATTACHMENT_OVERHEAD_BYTES } from '../services/admission';

export const ATTACHMENT_META_COLUMNS = 'turn_id, id, kind, name, mime, bytes, chars';

export interface AttachmentMetaRow extends AttachmentMeta {
  turn_id: string;
}

const encoder = new TextEncoder();
const utf8 = (s: string) => encoder.encode(s).byteLength;

/** Export bytes the attachments of one new turn add (same formula as the SQL estimate). */
export function attachmentExportBytes(attachments: readonly AttachmentInput[]): number {
  return attachments.reduce(
    (n, a) =>
      n + (a.kind === 'text' ? utf8(a.text) : 0) + utf8(a.name) + utf8(a.mime) + ATTACHMENT_OVERHEAD_BYTES,
    0,
  );
}

/**
 * Inserts one attachment only if the turn with this request_id exists and the
 * request holds the owner lease (the same guard as every acceptance write).
 * Row IDs are server-generated: a retry may resend the same client IDs.
 */
export function insertAttachmentStatement(
  db: D1Database,
  args: {
    ownerId: string;
    requestId: string;
    turnId: string;
    ordinal: number;
    attachment: AttachmentInput;
  },
): D1PreparedStatement {
  const a = args.attachment;
  const isText = a.kind === 'text';
  return db
    .prepare(
      `INSERT INTO turn_attachments (id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored)
       SELECT ?3, ?4, ?1, ?5, ?12, ?6, ?7, ?8, ?9, ?10, ?11, ?13
        WHERE EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND lease_request_id = ?2)
          AND EXISTS (SELECT 1 FROM turns WHERE id = ?4 AND request_id = ?2 AND owner_id = ?1)`,
    )
    .bind(
      args.ownerId,
      args.requestId,
      crypto.randomUUID(),
      args.turnId,
      args.ordinal,
      a.name,
      a.mime,
      a.bytes,
      a.sha256,
      isText ? a.chars : 0,
      isText ? a.text : null,
      a.kind,
      isText ? 1 : 0,
    );
}

export function groupMeta(rows: AttachmentMetaRow[]): Map<string, AttachmentMeta[]> {
  const byTurn = new Map<string, AttachmentMeta[]>();
  for (const r of rows) {
    const list = byTurn.get(r.turn_id) ?? [];
    list.push({ id: r.id, kind: r.kind, name: r.name, mime: r.mime, bytes: r.bytes, chars: r.chars });
    byTurn.set(r.turn_id, list);
  }
  return byTurn;
}

/** Adds `attachments` to turns that have them; turns without keep the field absent. */
export function withAttachments<T extends Turn>(turn: T, byTurn: Map<string, AttachmentMeta[]>): T {
  const list = byTurn.get(turn.id);
  return list && list.length > 0 ? { ...turn, attachments: list } : turn;
}

/** Metadata for a set of owned turns (IDs passed as one JSON array: no 100-parameter limit). */
export async function readAttachmentMeta(
  db: D1Database,
  ownerId: string,
  turnIds: string[],
): Promise<Map<string, AttachmentMeta[]>> {
  if (turnIds.length === 0) return new Map();
  const { results } = await db
    .prepare(
      `SELECT ${ATTACHMENT_META_COLUMNS} FROM turn_attachments
        WHERE owner_id = ?1 AND turn_id IN (SELECT value FROM json_each(?2))
        ORDER BY turn_id, ordinal`,
    )
    .bind(ownerId, JSON.stringify(turnIds))
    .all<AttachmentMetaRow>();
  return groupMeta(results);
}

export interface StoredAttachment {
  turn_id: string;
  ordinal: number;
  kind: 'text' | 'image';
  name: string;
  mime: string;
  bytes: number;
  sha256: string;
  chars: number;
  /** null for images (never stored). */
  text: string | null;
}

/** All attachments (text with content, images as metadata) for context assembly and replay comparison. */
export async function readAttachmentText(
  db: D1Database,
  ownerId: string,
  turnIds: string[],
): Promise<Map<string, StoredAttachment[]>> {
  const byTurn = new Map<string, StoredAttachment[]>();
  if (turnIds.length === 0) return byTurn;
  const { results } = await db
    .prepare(
      `SELECT turn_id, ordinal, kind, name, mime, bytes, sha256, chars, text FROM turn_attachments
        WHERE owner_id = ?1 AND turn_id IN (SELECT value FROM json_each(?2))
        ORDER BY turn_id, ordinal`,
    )
    .bind(ownerId, JSON.stringify(turnIds))
    .all<StoredAttachment>();
  for (const r of results) {
    const list = byTurn.get(r.turn_id) ?? [];
    list.push(r);
    byTurn.set(r.turn_id, list);
  }
  return byTurn;
}

/** Identical-body check for request_id replay: same attachments in the same order. */
export function sameAttachments(stored: StoredAttachment[], requested: readonly AttachmentInput[]): boolean {
  if (stored.length !== requested.length) return false;
  return requested.every((a, i) => {
    const s = stored[i];
    if (s === undefined || s.ordinal !== i || s.kind !== a.kind) return false;
    const same = s.name === a.name && s.mime === a.mime && s.bytes === a.bytes && s.sha256 === a.sha256;
    // Image bytes are not stored: the hash of the JPEG identifies it.
    return a.kind === 'image' ? same && s.text === null : same && s.chars === a.chars && s.text === a.text;
  });
}
