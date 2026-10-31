/**
 * Zip-bomb guard for .docx/.xlsx (docs/04_TRD.md ADR09 Documents): reads only
 * the ZIP central directory and refuses the file before any parser runs when
 * the entry count or declared uncompressed size is too large, entries are
 * encrypted, or the archive uses ZIP64 (whose sizes we do not trust here).
 */
import { LIMITS } from '../../../../shared/limits';

export type ZipVerdict = 'ok' | 'notZip' | 'tooLarge' | 'encrypted';

const EOCD_SIG = 0x06054b50;
const CEN_SIG = 0x02014b50;
const EOCD_MIN = 22;
const MAX_COMMENT = 0xffff;

export function inspectZip(
  bytes: Uint8Array,
  limits: { entries: number; uncompressed: number } = {
    entries: LIMITS.attachmentZipMaxEntries,
    uncompressed: LIMITS.attachmentZipMaxUncompressedBytes,
  },
): ZipVerdict {
  if (bytes.length < EOCD_MIN || bytes[0] !== 0x50 || bytes[1] !== 0x4b) return 'notZip';
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end-of-central-directory record sits in the last 22 + 65,535 bytes.
  let eocd = -1;
  for (let i = bytes.length - EOCD_MIN; i >= Math.max(0, bytes.length - EOCD_MIN - MAX_COMMENT); i -= 1) {
    if (view.getUint32(i, true) === EOCD_SIG) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return 'notZip';
  const total = view.getUint16(eocd + 10, true);
  const cdSize = view.getUint32(eocd + 12, true);
  const cdOffset = view.getUint32(eocd + 16, true);
  if (total === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return 'tooLarge'; // ZIP64
  if (total > limits.entries) return 'tooLarge';
  if (cdOffset + cdSize > eocd) return 'notZip';
  let p = cdOffset;
  let sum = 0;
  for (let n = 0; n < total; n += 1) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== CEN_SIG) return 'notZip';
    const flags = view.getUint16(p + 8, true);
    const uncompressed = view.getUint32(p + 24, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    if (flags & 0x1) return 'encrypted';
    if (uncompressed === 0xffffffff) return 'tooLarge';
    sum += uncompressed;
    if (sum > limits.uncompressed) return 'tooLarge';
    p += 46 + nameLen + extraLen + commentLen;
  }
  return 'ok';
}
