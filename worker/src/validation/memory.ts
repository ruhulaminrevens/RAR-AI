import { LIMITS } from '../../../shared/limits';
import { hasOnlyKeys, isPlainObject, isRevision, type Parsed } from './common';
import { codePointLength, isUuid, isWellFormedText } from './text';

/**
 * Memory text: NFC-normalised, CRLF -> LF, trimmed; newline and tab allowed,
 * other control characters and lone surrogates rejected; 1..max code points.
 */
export function normalizeMemoryText(value: unknown, max: number): string | null {
  if (typeof value !== 'string' || !isWellFormedText(value)) return null;
  const text = value.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  for (const ch of text) {
    const cp = ch.codePointAt(0) ?? 0;
    if (
      (cp < 0x20 && cp !== 0x0a && cp !== 0x09) ||
      (cp >= 0x7f && cp <= 0x9f) ||
      cp === 0x2028 ||
      cp === 0x2029
    )
      return null;
  }
  const length = codePointLength(text);
  return length >= 1 && length <= max ? text : null;
}

export function parseNoteCreate(body: unknown): Parsed<{ id: string; text: string }> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['id', 'text'])) return { ok: false };
  const text = normalizeMemoryText(body.text, LIMITS.memoryNoteMaxChars);
  if (!isUuid(body.id) || text === null) return { ok: false };
  return { ok: true, value: { id: body.id, text } };
}

export function parseNoteUpdate(body: unknown): Parsed<{ text: string; expectedRevision: number }> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['text', 'expected_revision'])) return { ok: false };
  const text = normalizeMemoryText(body.text, LIMITS.memoryNoteMaxChars);
  if (text === null || !isRevision(body.expected_revision)) return { ok: false };
  return { ok: true, value: { text, expectedRevision: body.expected_revision } };
}

export function parseExpectedRevision(body: unknown): Parsed<{ expectedRevision: number }> {
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['expected_revision']) ||
    !isRevision(body.expected_revision)
  )
    return { ok: false };
  return { ok: true, value: { expectedRevision: body.expected_revision } };
}

/** PUT profile: empty text (after trimming) clears the profile. */
export function parseProfilePut(body: unknown): Parsed<{ text: string | null; expectedRevision: number }> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['text', 'expected_revision'])) return { ok: false };
  if (!isRevision(body.expected_revision) || typeof body.text !== 'string') return { ok: false };
  if (body.text.trim() === '')
    return { ok: true, value: { text: null, expectedRevision: body.expected_revision } };
  const text = normalizeMemoryText(body.text, LIMITS.memoryProfileMaxChars);
  if (text === null) return { ok: false };
  return { ok: true, value: { text, expectedRevision: body.expected_revision } };
}
