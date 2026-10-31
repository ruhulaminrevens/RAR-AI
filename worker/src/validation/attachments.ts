/**
 * Server re-validation of on-device extracted attachments (docs/04_TRD.md
 * ADR09 Documents, R29). The browser's values are never trusted: every field
 * is checked, chars is recomputed, and the per-turn budget is enforced here.
 */
import type {
  AttachmentInput,
  ImageAttachmentInput,
  TextAttachmentInput,
} from '../../../shared/contracts/conversations';
import { ATTACHMENT_TEXT_MIMES, LIMITS } from '../../../shared/limits';
import { hasOnlyKeys, isOneOf, isPlainObject, type Parsed } from './common';
import { codePointLength, isSingleLine, isUuid, isWellFormedText } from './text';

const KEYS = ['id', 'kind', 'name', 'mime', 'bytes', 'sha256', 'chars', 'text'] as const;
const IMAGE_KEYS = ['id', 'kind', 'name', 'mime', 'bytes', 'sha256', 'data_url'] as const;
const JPEG_PREFIX = 'data:image/jpeg;base64,';
const BASE64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
const SHA256_RE = /^[0-9a-f]{64}$/;

/** A display name: one line, no path separators, 1–120 code points after trimming. */
export function isAttachmentName(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const length = codePointLength(value);
  return (
    length >= 1 &&
    length <= LIMITS.attachmentNameMaxChars &&
    value.trim() === value &&
    isSingleLine(value) &&
    !/[\\/]/.test(value)
  );
}

/** Decoded bytes of a strict JPEG data URL, or null (prefix, alphabet, size and magic checked). */
export function decodeJpegDataUrl(dataUrl: string): Uint8Array | null {
  if (!dataUrl.startsWith(JPEG_PREFIX)) return null;
  const b64 = dataUrl.slice(JPEG_PREFIX.length);
  if (b64.length === 0 || b64.length % 4 !== 0 || b64.length > Math.ceil(LIMITS.imageMaxBytes / 3) * 4)
    return null;
  if (!BASE64_RE.test(b64)) return null;
  let bin: string;
  try {
    bin = atob(b64);
  } catch {
    return null;
  }
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) bytes[i] = bin.charCodeAt(i);
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) return null;
  return bytes;
}

function parseImage(raw: Record<string, unknown>): ImageAttachmentInput | null {
  if (!hasOnlyKeys(raw, IMAGE_KEYS)) return null;
  const { id, name, mime, bytes, sha256, data_url } = raw;
  if (!isUuid(id) || !isAttachmentName(name) || mime !== 'image/jpeg') return null;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > LIMITS.imageMaxBytes)
    return null;
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256) || typeof data_url !== 'string') return null;
  const decoded = decodeJpegDataUrl(data_url);
  if (!decoded || decoded.length !== bytes) return null;
  return { id, kind: 'image', name, mime: 'image/jpeg', bytes, sha256, data_url };
}

function parseOne(raw: unknown): AttachmentInput | null {
  if (isPlainObject(raw) && raw.kind === 'image') return parseImage(raw);
  if (!isPlainObject(raw) || !hasOnlyKeys(raw, KEYS)) return null;
  const { id, kind, name, mime, bytes, sha256, chars, text } = raw;
  if (!isUuid(id) || kind !== 'text' || !isAttachmentName(name)) return null;
  if (!isOneOf(mime, ATTACHMENT_TEXT_MIMES)) return null;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes)) return null;
  if (bytes < 1 || bytes > LIMITS.attachmentFileMaxBytes) return null;
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) return null;
  if (typeof text !== 'string' || text.trim() === '' || !isWellFormedText(text)) return null;
  const length = codePointLength(text);
  if (typeof chars !== 'number' || chars !== length || length > LIMITS.turnInputMaxChars) return null;
  return { id, kind, name, mime, bytes, sha256, chars, text };
}

/** Undefined or [] means none. Duplicate IDs, more than three entries or more than one image are rejected. */
export function parseAttachments(raw: unknown): Parsed<AttachmentInput[]> {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > LIMITS.attachmentsPerTurn) return { ok: false };
  const out: AttachmentInput[] = [];
  for (const item of raw) {
    const parsed = parseOne(item);
    if (!parsed || out.some((a) => a.id === parsed.id)) return { ok: false };
    out.push(parsed);
  }
  if (out.filter((a) => a.kind === 'image').length > LIMITS.imagesPerTurn) return { ok: false };
  return { ok: true, value: out };
}

export const textAttachments = (list: readonly AttachmentInput[]): TextAttachmentInput[] =>
  list.filter((a): a is TextAttachmentInput => a.kind === 'text');

export const imageAttachment = (list: readonly AttachmentInput[]): ImageAttachmentInput | null =>
  list.find((a): a is ImageAttachmentInput => a.kind === 'image') ?? null;

/** Prompt plus all attachment text, in code points (the revision5 per-turn budget; images count 0). */
export function turnInputChars(text: string, attachments: readonly AttachmentInput[]): number {
  return textAttachments(attachments).reduce((n, a) => n + a.chars, codePointLength(text));
}
