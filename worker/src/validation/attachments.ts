/**
 * Server re-validation of on-device extracted attachments (docs/04_TRD.md
 * ADR09 Documents, R29). The browser's values are never trusted: every field
 * is checked, chars is recomputed, and the per-turn budget is enforced here.
 */
import type { TextAttachmentInput } from '../../../shared/contracts/conversations';
import { ATTACHMENT_TEXT_MIMES, LIMITS } from '../../../shared/limits';
import { hasOnlyKeys, isOneOf, isPlainObject, type Parsed } from './common';
import { codePointLength, isSingleLine, isUuid, isWellFormedText } from './text';

const KEYS = ['id', 'kind', 'name', 'mime', 'bytes', 'sha256', 'chars', 'text'] as const;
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

function parseOne(raw: unknown): TextAttachmentInput | null {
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

/** Undefined or [] means none. Duplicate IDs and more than three entries are rejected. */
export function parseAttachments(raw: unknown): Parsed<TextAttachmentInput[]> {
  if (raw === undefined) return { ok: true, value: [] };
  if (!Array.isArray(raw) || raw.length > LIMITS.attachmentsPerTurn) return { ok: false };
  const out: TextAttachmentInput[] = [];
  for (const item of raw) {
    const parsed = parseOne(item);
    if (!parsed || out.some((a) => a.id === parsed.id)) return { ok: false };
    out.push(parsed);
  }
  return { ok: true, value: out };
}

/** Prompt plus all attachment text, in code points (the revision5 per-turn budget). */
export function turnInputChars(text: string, attachments: readonly TextAttachmentInput[]): number {
  return attachments.reduce((n, a) => n + a.chars, codePointLength(text));
}
