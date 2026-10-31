/**
 * Storage admission keeps every owner's history exportable as one backup file
 * (docs/04_TRD.md: reject new imports/turns before the export would exceed
 * 100 conversations, 1,000 turns or 5 MiB, with STORAGE_LIMIT).
 *
 * Bytes are estimated in SQL and JS with the same formula: UTF-8 bytes of the
 * exported strings plus a fixed JSON overhead per row, against 90% of 5 MiB to
 * leave room for JSON escaping. Export still fails explicitly (never truncates)
 * if the estimate is ever exceeded.
 */
import { LIMITS } from '../../../shared/limits';

export const TURN_OVERHEAD_BYTES = 200;
export const CONVERSATION_OVERHEAD_BYTES = 100;
/** Matches repositories/attachments.ts ATTACHMENT_OVERHEAD_BYTES (kept here to avoid an import cycle). */
export const ATTACHMENT_OVERHEAD_BYTES = 200;
export const MEMORY_OVERHEAD_BYTES = 20;
export const ADMISSION_BYTE_BUDGET = Math.floor(LIMITS.importMaxBytes * 0.9);
/** Space reserved for a new turn's answer: 32,000 code points x 4 bytes. */
export const OUTPUT_RESERVE_BYTES = LIMITS.outputMaxChars * 4;

/** SQL expression (param ?1 = owner) estimating the owner's current export bytes. */
export const OWNED_EXPORT_BYTES_SQL = `(
  (SELECT COALESCE(SUM(length(CAST(input_text AS BLOB)) + length(CAST(output_text AS BLOB))
                       + length(CAST(requested_model AS BLOB)) + ${TURN_OVERHEAD_BYTES}), 0)
     FROM turns WHERE owner_id = ?1)
  + (SELECT COALESCE(SUM(length(CAST(title AS BLOB)) + ${CONVERSATION_OVERHEAD_BYTES}), 0)
       FROM conversations WHERE owner_id = ?1)
  + (SELECT COALESCE(SUM(length(CAST(COALESCE(text, '') AS BLOB)) + length(CAST(name AS BLOB))
                         + length(CAST(mime AS BLOB)) + ${ATTACHMENT_OVERHEAD_BYTES}), 0)
       FROM turn_attachments WHERE owner_id = ?1)
  + (SELECT COALESCE(SUM(length(CAST(text AS BLOB)) + ${MEMORY_OVERHEAD_BYTES}), 0)
       FROM memories WHERE owner_id = ?1))`;

const encoder = new TextEncoder();
export function utf8Bytes(s: string): number {
  return encoder.encode(s).byteLength;
}
