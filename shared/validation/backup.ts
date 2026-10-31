/**
 * Backup document validation shared by the browser preview (T19) and the Worker
 * (always re-enforced server-side). Pure functions, no I/O. Unknown fields are
 * rejected at every level; nothing is silently dropped or coerced.
 */
import { BACKUP_SCHEMA_VERSIONS, type BackupMemories, type BackupTurnStatus } from '../contracts/backup';
import type { ProviderId } from '../contracts/conversations';
import type { Locale, Theme } from '../contracts/settings';
import { LIMITS } from '../limits';

export interface ImportTurn {
  input_text: string;
  output_text: string;
  model_id: string;
  provider_id: ProviderId;
  status: BackupTurnStatus;
  created_at: number;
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
const PROVIDERS: readonly string[] = ['openrouter', 'gemini', 'groq'];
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

function parseTurn(t: unknown, now: number): ImportTurn | null {
  if (
    !isObject(t) ||
    !onlyKeys(t, ['input_text', 'output_text', 'model_id', 'provider_id', 'status', 'created_at'])
  ) {
    return null;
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
  return {
    input_text,
    output_text,
    model_id,
    provider_id: provider_id as ProviderId,
    status: status as BackupTurnStatus,
    created_at,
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
  return text;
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
    const title = c.title.trim();
    const titleLen = codePoints(title);
    if (titleLen < 1 || titleLen > LIMITS.titleMaxChars || !isSingleLine(title))
      return { ok: false, path: `${path}.title` };
    if (!isTimestamp(c.created_at, now)) return { ok: false, path: `${path}.created_at` };
    if (!Array.isArray(c.turns)) return { ok: false, path: `${path}.turns` };
    turnCount += c.turns.length;
    if (turnCount > LIMITS.importMaxTurns) return { ok: false, path: `${path}.turns` };
    const turns: ImportTurn[] = [];
    for (const [ti, t] of c.turns.entries()) {
      const turn = parseTurn(t, now);
      if (!turn) return { ok: false, path: `${path}.turns[${ti}]` };
      turns.push(turn);
    }
    conversations.push({ title, created_at: c.created_at, turns });
  }
  if (settings === null && conversations.length === 0 && memories === null) return { ok: false, path: '$' };
  return { ok: true, value: { settings, conversations, turnCount, memories } };
}
