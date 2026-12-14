/**
 * Backup document validation shared by the browser preview (T19) and the Worker
 * (always re-enforced server-side). Pure functions, no I/O. Unknown fields are
 * rejected at every level; nothing is silently dropped or coerced.
 */
import { detectSecrets } from '../router/dataClass';
import { nfc } from './normalize';
import {
  BACKUP_SCHEMA_VERSIONS,
  type BackupAttachment,
  type BackupMemories,
  type BackupTurnStatus,
} from '../contracts/backup';
import type { ProviderId } from '../contracts/conversations';
import type { Locale, Theme } from '../contracts/settings';
import { ATTACHMENT_TEXT_MIMES, LIMITS } from '../limits';

export interface ImportTurn {
  input_text: string;
  output_text: string;
  model_id: string;
  provider_id: ProviderId;
  status: BackupTurnStatus;
  created_at: number;
  attachments: BackupAttachment[];
}

export interface ImportConversation {
  title: string;
  created_at: number;
  turns: ImportTurn[];
}

export interface ImportPlan {
  settings: { theme: Theme; locale: Locale } | null;
  conversations: ImportConversation[];
  turnCount: number;
  /** Version 2 only; null when absent or empty. */
  memories: BackupMemories | null;
}

export type BackupParse = { ok: true; value: ImportPlan } | { ok: false; path: string };

const THEMES: readonly string[] = ['system', 'light', 'dark'];
const LOCALES: readonly string[] = ['bn', 'en'];
const PROVIDERS: readonly string[] = ['openrouter', 'gemini', 'groq', 'cloudflare'];
const STATUSES: readonly string[] = ['completed', 'failed', 'interrupted'];
/** Imported timestamps may not be in the future beyond normal clock skew. */
const MAX_FUTURE_SKEW_MS = 24 * 60 * 60 * 1000;

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function onlyKeys(v: Record<string, unknown>, allowed: readonly string[]): boolean {
  return Object.keys(v).every((k) => allowed.includes(k));
}

/** Code points, rejecting lone surrogates; returns -1 for malformed text. */
function codePoints(s: string): number {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp >= 0xd800 && cp <= 0xdfff) return -1;
    n += 1;
  }
  return n;
}

function isSingleLine(s: string): boolean {
  for (const ch of s) {
    const cp = ch.codePointAt(0) ?? 0;
    if (cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029) return false;
  }
  return true;
}

function isTimestamp(v: unknown, now: number): v is number {
  return typeof v === 'number' && Number.isSafeInteger(v) && v >= 0 && v <= now + MAX_FUTURE_SKEW_MS;
}

const SHA256_RE = /^[0-9a-f]{64}$/;

/** Same rules as the Worker's turn attachment validation (name, type, size, hash, recomputed chars). */
function validName(name: unknown): name is string {
  if (typeof name !== 'string') return false;
  const nameLen = codePoints(name);
  if (nameLen < 1 || nameLen > LIMITS.attachmentNameMaxChars || name.trim() !== name) return false;
  return isSingleLine(name) && !/[\\/]/.test(name);
}

function parseImageAttachment(a: Record<string, unknown>): BackupAttachment | null {
  if (!onlyKeys(a, ['kind', 'name', 'mime', 'bytes', 'sha256'])) return null;
  const { name, mime, bytes, sha256 } = a;
  if (!validName(name) || mime !== 'image/jpeg') return null;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1 || bytes > LIMITS.imageMaxBytes)
    return null;
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) return null;
  return { kind: 'image', name, mime: 'image/jpeg', bytes, sha256 };
}

function parseAttachment(a: unknown): BackupAttachment | null {
  if (isObject(a) && a.kind === 'image') return parseImageAttachment(a);
  if (!isObject(a) || !onlyKeys(a, ['kind', 'name', 'mime', 'bytes', 'sha256', 'chars', 'text'])) return null;
  const { kind, name, mime, bytes, sha256, chars, text } = a;
  if (kind !== 'text' || !validName(name) || typeof text !== 'string') return null;
  if (typeof mime !== 'string' || !(ATTACHMENT_TEXT_MIMES as readonly string[]).includes(mime)) return null;
  if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1) return null;
  if (bytes > LIMITS.attachmentFileMaxBytes) return null;
  if (typeof sha256 !== 'string' || !SHA256_RE.test(sha256)) return null;
  const textLen = codePoints(text);
  if (text.trim() === '' || textLen < 1 || textLen > LIMITS.turnInputMaxChars || chars !== textLen)
    return null;
  return { kind, name, mime, bytes, sha256, chars: textLen, text };
}

function parseTurn(t: unknown, now: number, version: number): ImportTurn | null {
  if (
    !isObject(t) ||
    !onlyKeys(t, [
      'input_text',
      'output_text',
      'model_id',
      'provider_id',
      'status',
      'created_at',
      'attachments',
    ])
  ) {
    return null;
  }
  const attachments: BackupAttachment[] = [];
  if (t.attachments !== undefined) {
    if (version !== 2 || !Array.isArray(t.attachments) || t.attachments.length > LIMITS.attachmentsPerTurn)
      return null;
    for (const raw of t.attachments) {
      const parsed = parseAttachment(raw);
      if (!parsed) return null;
      attachments.push(parsed);
    }
    if (attachments.filter((a) => a.kind === 'image').length > LIMITS.imagesPerTurn) return null;
  }
  const { input_text, output_text, model_id, status, created_at } = t;
  const provider_id = t.provider_id ?? 'openrouter';
  if (typeof input_text !== 'string' || input_text.trim() === '') return null;
  const inLen = codePoints(input_text);
  if (inLen < 1 || inLen > LIMITS.promptMaxChars) return null;
  if (typeof output_text !== 'string') return null;
  const outLen = codePoints(output_text);
  if (outLen < 0 || outLen > LIMITS.outputMaxChars) return null;
  if (typeof status !== 'string' || !STATUSES.includes(status)) return null;
  if (status === 'completed' && output_text.trim() === '') return null;
  if (typeof model_id !== 'string' || model_id.length < 1 || model_id.length > LIMITS.modelIdMaxChars)
    return null;
  if (!isSingleLine(model_id) || codePoints(model_id) < 0) return null;
  if (typeof provider_id !== 'string' || !PROVIDERS.includes(provider_id)) return null;
  if (!isTimestamp(created_at, now)) return null;
  if (attachments.reduce((n, a) => n + (a.kind === 'text' ? a.chars : 0), inLen) > LIMITS.turnInputMaxChars)
    return null;
  return {
    input_text,
    output_text,
    model_id,
    provider_id: provider_id as ProviderId,
    status: status as BackupTurnStatus,
    created_at,
    attachments,
  };
}

/** Memory text rule shared with the Worker: newline/tab allowed, other controls rejected. */
function memoryText(v: unknown, max: number): string | null {
  if (typeof v !== 'string') return null;
  const text = v.normalize('NFC').replace(/\r\n?/g, '\n').trim();
  const n = codePoints(text);
  if (n < 1 || n > max) return null;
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
  return detectSecrets(text).length ? null : text;
}

/** undefined = invalid; null = valid but empty. */
function parseMemories(m: unknown): BackupMemories | null | undefined {
  if (!isObject(m) || !onlyKeys(m, ['profile', 'notes'])) return undefined;
  let profile: string | null = null;
  if (m.profile !== undefined && m.profile !== null) {
    profile = memoryText(m.profile, LIMITS.memoryProfileMaxChars);
    if (profile === null) return undefined;
  }
  const rawNotes = m.notes ?? [];
  if (!Array.isArray(rawNotes) || rawNotes.length > LIMITS.memoryMaxNotes) return undefined;
  const notes: string[] = [];
  for (const n of rawNotes) {
    const text = memoryText(n, LIMITS.memoryNoteMaxChars);
    if (text === null) return undefined;
    notes.push(text);
  }
  const total = (profile ? codePoints(profile) : 0) + notes.reduce((s, n) => s + codePoints(n), 0);
  if (total > LIMITS.memoryTotalMaxChars) return undefined;
  return profile === null && notes.length === 0 ? null : { profile, notes };
}

/**
 * Validates a backup/import document. Accepts the export file unchanged
 * (`exported_at` and `omitted_active_count` are known, ignored fields).
 * Returns the first failing JSON path for the preview UI.
 */
export function parseBackup(doc: unknown, now: number): BackupParse {
  if (!isObject(doc)) return { ok: false, path: '$' };
  if (
    !onlyKeys(doc, [
      'schema_version',
      'exported_at',
      'settings',
      'conversations',
      'omitted_active_count',
      'memories',
    ])
  ) {
    return { ok: false, path: '$' };
  }
  if (!(BACKUP_SCHEMA_VERSIONS as readonly unknown[]).includes(doc.schema_version))
    return { ok: false, path: '$.schema_version' };
  if (doc.memories !== undefined && doc.schema_version !== 2) return { ok: false, path: '$.memories' };
  const memories = doc.memories === undefined ? null : parseMemories(doc.memories);
  if (memories === undefined) return { ok: false, path: '$.memories' };
  if (doc.exported_at !== undefined && !isTimestamp(doc.exported_at, now))
    return { ok: false, path: '$.exported_at' };
  if (
    doc.omitted_active_count !== undefined &&
    !(
      typeof doc.omitted_active_count === 'number' &&
      Number.isSafeInteger(doc.omitted_active_count) &&
      doc.omitted_active_count >= 0
    )
  ) {
    return { ok: false, path: '$.omitted_active_count' };
  }

  let settings: ImportPlan['settings'] = null;
  if (doc.settings !== undefined) {
    const s = doc.settings;
    if (
      !isObject(s) ||
      !onlyKeys(s, ['theme', 'locale']) ||
      typeof s.theme !== 'string' ||
      !THEMES.includes(s.theme) ||
      typeof s.locale !== 'string' ||
      !LOCALES.includes(s.locale)
    ) {
      return { ok: false, path: '$.settings' };
    }
    settings = { theme: s.theme as Theme, locale: s.locale as Locale };
  }

  if (!Array.isArray(doc.conversations)) return { ok: false, path: '$.conversations' };
  if (doc.conversations.length > LIMITS.importMaxConversations) return { ok: false, path: '$.conversations' };
  const conversations: ImportConversation[] = [];
  let turnCount = 0;
  for (const [ci, c] of doc.conversations.entries()) {
    const path = `$.conversations[${ci}]`;
    if (!isObject(c) || !onlyKeys(c, ['title', 'created_at', 'turns'])) return { ok: false, path };
    if (typeof c.title !== 'string') return { ok: false, path: `${path}.title` };
    // NFC like every other title write (T18b), checked against the limit after normalizing.
    const title = nfc(c.title).trim();
    const titleLen = codePoints(title);
    if (titleLen < 1 || titleLen > LIMITS.titleMaxChars || !isSingleLine(title))
      return { ok: false, path: `${path}.title` };
    if (!isTimestamp(c.created_at, now)) return { ok: false, path: `${path}.created_at` };
    if (!Array.isArray(c.turns)) return { ok: false, path: `${path}.turns` };
    turnCount += c.turns.length;
    if (turnCount > LIMITS.importMaxTurns) return { ok: false, path: `${path}.turns` };
    const turns: ImportTurn[] = [];
    for (const [ti, t] of c.turns.entries()) {
      const turn = parseTurn(t, now, doc.schema_version as number);
      if (!turn) return { ok: false, path: `${path}.turns[${ti}]` };
      turns.push(turn);
    }
    conversations.push({ title, created_at: c.created_at, turns });
  }
  if (settings === null && conversations.length === 0 && memories === null) return { ok: false, path: '$' };
  return { ok: true, value: { settings, conversations, turnCount, memories } };
}
