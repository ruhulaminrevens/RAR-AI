import { LIMITS } from '../../../shared/limits';
import type { KnowledgeNote } from '../services/knowledge';
import { hasOnlyKeys, isPlainObject, type Parsed } from './common';
import { normalizeMemoryText } from './memory';

/** 1 to 20 notes with different titles; a title is one line. */
export function parseKnowledgeSave(body: unknown): Parsed<KnowledgeNote[]> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['notes']) || !Array.isArray(body.notes))
    return { ok: false };
  if (body.notes.length < 1 || body.notes.length > LIMITS.knowledgePerRequest) return { ok: false };
  const notes: KnowledgeNote[] = [];
  for (const raw of body.notes as unknown[]) {
    if (!isPlainObject(raw) || !hasOnlyKeys(raw, ['title', 'body'])) return { ok: false };
    const title = normalizeMemoryText(raw.title, LIMITS.knowledgeTitleMaxChars);
    const text = normalizeMemoryText(raw.body, LIMITS.knowledgeBodyMaxChars);
    if (title === null || /[\n\t]/.test(title) || text === null) return { ok: false };
    if (notes.some((n) => n.title === title)) return { ok: false };
    notes.push({ title, body: text });
  }
  return { ok: true, value: notes };
}
