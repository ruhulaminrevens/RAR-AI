import { DEFAULT_CONVERSATION_TITLE } from '../../../shared/contracts/conversations';
import { LIMITS } from '../../../shared/limits';
import { hasOnlyKeys, isPlainObject, isRevision, type Parsed } from './common';
import { decodeCursor, encodeCursor } from './cursor';
import { nfc } from '../../../shared/validation/normalize';
import { codePointLength, isSingleLine, isUuid } from './text';

const CURSOR_VERSION = 1;

/**
 * NFC-normalized (T18b), trimmed, single-line, 1..120 code points
 * (docs/05_Schema.md conversations.title). The limit is checked after
 * normalization, which can lengthen য় ড় ঢ় by one code point each.
 */
export function parseTitle(value: unknown): Parsed<string> {
  if (typeof value !== 'string') return { ok: false };
  const title = nfc(value).trim();
  const length = codePointLength(title);
  if (length < 1 || length > LIMITS.titleMaxChars || !isSingleLine(title)) return { ok: false };
  return { ok: true, value: title };
}

/** POST /api/v1/conversations {id, title?}. Unknown fields rejected. */
export function parseCreateConversation(body: unknown): Parsed<{ id: string; title: string }> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['id', 'title'])) return { ok: false };
  if (!isUuid(body.id)) return { ok: false };
  if (body.title === undefined)
    return { ok: true, value: { id: body.id, title: DEFAULT_CONVERSATION_TITLE } };
  const title = parseTitle(body.title);
  return title.ok ? { ok: true, value: { id: body.id, title: title.value } } : { ok: false };
}

function parseLimit(raw: string | null, max: number): Parsed<number> {
  if (raw === null) return { ok: true, value: max };
  if (!/^[1-9][0-9]{0,2}$/.test(raw)) return { ok: false };
  const n = Number(raw);
  return n >= 1 && n <= max ? { ok: true, value: n } : { ok: false };
}

export interface ListQuery {
  query: string;
  limit: number;
  after: { updatedAt: number; id: string } | null;
}

/** GET /api/v1/conversations?query&limit&cursor; cursor bound to the normalized query. */
export function parseListQuery(params: URLSearchParams): Parsed<ListQuery> {
  // NFC so a query typed on any keyboard matches the stored form (T18b); the cursor binds this form.
  const query = nfc(params.get('query') ?? '').trim();
  if (codePointLength(query) > LIMITS.titleMaxChars || !isSingleLine(query)) return { ok: false };
  const limit = parseLimit(params.get('limit'), LIMITS.conversationPageSize);
  if (!limit.ok) return { ok: false };
  const rawCursor = params.get('cursor');
  if (rawCursor === null || rawCursor === '')
    return { ok: true, value: { query, limit: limit.value, after: null } };
  const c = decodeCursor(rawCursor);
  if (
    !c ||
    !hasOnlyKeys(c, ['v', 'k', 'q', 'u', 'i']) ||
    c.v !== CURSOR_VERSION ||
    c.k !== 'conversations' ||
    c.q !== query ||
    typeof c.u !== 'number' ||
    !Number.isSafeInteger(c.u) ||
    c.u < 0 ||
    !isUuid(c.i)
  ) {
    return { ok: false };
  }
  return { ok: true, value: { query, limit: limit.value, after: { updatedAt: c.u, id: c.i } } };
}

export function listCursor(query: string, updatedAt: number, id: string): string {
  return encodeCursor({ v: CURSOR_VERSION, k: 'conversations', q: query, u: updatedAt, i: id });
}

export interface TurnPageQuery {
  limit: number;
  beforeOrdinal: number | null;
}

/** GET /api/v1/conversations/:id?cursor&limit; cursor bound to that conversation. */
export function parseTurnPageQuery(params: URLSearchParams, conversationId: string): Parsed<TurnPageQuery> {
  const limit = parseLimit(params.get('limit'), LIMITS.turnPageMax);
  if (!limit.ok) return { ok: false };
  const rawCursor = params.get('cursor');
  if (rawCursor === null || rawCursor === '')
    return { ok: true, value: { limit: limit.value, beforeOrdinal: null } };
  const c = decodeCursor(rawCursor);
  if (
    !c ||
    !hasOnlyKeys(c, ['v', 'k', 'c', 'o']) ||
    c.v !== CURSOR_VERSION ||
    c.k !== 'turns' ||
    c.c !== conversationId ||
    typeof c.o !== 'number' ||
    !Number.isSafeInteger(c.o) ||
    c.o < 1
  ) {
    return { ok: false };
  }
  return { ok: true, value: { limit: limit.value, beforeOrdinal: c.o } };
}

export function turnCursor(conversationId: string, beforeOrdinal: number): string {
  return encodeCursor({ v: CURSOR_VERSION, k: 'turns', c: conversationId, o: beforeOrdinal });
}

/** Escapes LIKE wildcards so title search is literal (used with ESCAPE '\'). */
export function likeContains(query: string): string {
  return `%${query.replace(/[\\%_]/g, (ch) => `\\${ch}`)}%`;
}

/** PATCH /api/v1/conversations/:id {title, expected_revision}. */
export function parseRename(body: unknown): Parsed<{ title: string; expectedRevision: number }> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['title', 'expected_revision'])) return { ok: false };
  const title = parseTitle(body.title);
  if (!title.ok || !isRevision(body.expected_revision)) return { ok: false };
  return { ok: true, value: { title: title.value, expectedRevision: body.expected_revision } };
}

/** DELETE /api/v1/conversations/:id {expected_revision}. */
export function parseDelete(body: unknown): Parsed<{ expectedRevision: number }> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['expected_revision'])) return { ok: false };
  if (!isRevision(body.expected_revision)) return { ok: false };
  return { ok: true, value: { expectedRevision: body.expected_revision } };
}
