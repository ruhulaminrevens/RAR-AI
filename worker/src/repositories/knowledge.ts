/**
 * Knowledge notes (T151, docs/05_Schema.md migration 0025). Every statement carries the owner predicate,
 * and the caps are part of the same statement as the write. No model call ever writes here.
 */
import type { KnowledgeListDto, KnowledgeNoteDto } from '../../../shared/contracts/knowledge';
import { LIMITS } from '../../../shared/limits';
import { detectSecrets } from '../../../shared/router/dataClass';
import { ApiError } from '../errors';
import { MAX_TERMS, rankHits, searchTerms, type KnowledgeNote } from '../services/knowledge';

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

export function listKnowledge(db: D1Database, ownerId: string): Promise<KnowledgeListDto> {
  return guarded(async () => {
    const { results } = await db
      .prepare(
        'SELECT id, title, body, updated_at, shared FROM knowledge_notes WHERE owner_id = ?1 ORDER BY title',
      )
      .bind(ownerId)
      .all<Omit<KnowledgeNoteDto, 'shared'> & { shared: number }>();
    const notes = results.map((n) => ({ ...n, shared: n.shared === 1 }));
    return {
      notes,
      usage: {
        chars: notes.reduce((n, r) => n + Array.from(r.title).length + Array.from(r.body).length, 0),
        limits: {
          notes: LIMITS.knowledgeMaxNotes,
          body_chars: LIMITS.knowledgeBodyMaxChars,
          total_chars: LIMITS.knowledgeTotalMaxChars,
        },
      },
    };
  });
}

/**
 * Saves notes by title, so repeating a request or adding the same file again never makes duplicates. The
 * notes that fit are kept; MEMORY_LIMIT says that at least one did not.
 */
export function saveKnowledge(
  db: D1Database,
  ownerId: string,
  notes: readonly KnowledgeNote[],
  now: number,
): Promise<number> {
  return guarded(async () => {
    if (notes.some((n) => detectSecrets(`${n.title}\n${n.body}`).length)) throw new ApiError('MEMORY_SECRET');
    const others = 'FROM knowledge_notes WHERE owner_id = ?1 AND title <> ?3';
    const results = await db.batch(
      notes.map((n) =>
        db
          .prepare(
            `INSERT INTO knowledge_notes (id, owner_id, title, body, updated_at)
             SELECT ?2, ?1, ?3, ?4, ?5
              WHERE (SELECT COUNT(*) ${others}) < ?6
                AND (SELECT COALESCE(SUM(length(title) + length(body)), 0) ${others})
                    + length(?3) + length(?4) <= ?7
             ON CONFLICT (owner_id, title) DO UPDATE SET body = excluded.body, updated_at = excluded.updated_at
             RETURNING id`,
          )
          .bind(
            ownerId,
            crypto.randomUUID(),
            n.title,
            n.body,
            now,
            LIMITS.knowledgeMaxNotes,
            LIMITS.knowledgeTotalMaxChars,
          ),
      ),
    );
    const saved = results.filter((r) => r.results.length === 1).length;
    if (saved < notes.length) throw new ApiError('MEMORY_LIMIT');
    return saved;
  });
}

export function deleteKnowledge(db: D1Database, ownerId: string, id: string): Promise<void> {
  return guarded(async () => {
    const row = await db
      .prepare('DELETE FROM knowledge_notes WHERE id = ?2 AND owner_id = ?1 RETURNING id')
      .bind(ownerId, id)
      .first();
    if (!row) throw new ApiError('NOT_FOUND');
  });
}

/** T152: whether the owner's site bots may answer from this note. The router's caller proves the owner role. */
export function shareKnowledge(db: D1Database, ownerId: string, id: string, shared: boolean): Promise<void> {
  return guarded(async () => {
    const row = await db
      .prepare('UPDATE knowledge_notes SET shared = ?3 WHERE id = ?2 AND owner_id = ?1 RETURNING id')
      .bind(ownerId, id, shared ? 1 : 0)
      .first();
    if (!row) throw new ApiError('NOT_FOUND');
  });
}

/**
 * The few notes that match a question, best first. Knowledge only helps an answer: if the lookup fails
 * (for example before migration 0025 has run) the answer goes on without it.
 */
export async function knowledgeForQuestion(
  db: D1Database,
  ownerId: string,
  question: string,
  previous: string,
  only: 'all' | 'shared' = 'all',
): Promise<KnowledgeNote[]> {
  const own = searchTerms(question);
  const terms = [...new Set([...own, ...searchTerms(previous)])].slice(0, MAX_TERMS);
  if (terms.length === 0) return [];
  const scope = only === 'shared' ? 'owner_id = ?1 AND shared = 1' : 'owner_id = ?1';
  try {
    const found = terms.map(
      (_, i) => `instr(lower(title), ?${i + 2}) > 0 AS t${i}, instr(lower(body), ?${i + 2}) > 0 AS b${i}`,
    );
    const { results } = await db
      .prepare(`SELECT id, ${found.join(', ')} FROM knowledge_notes WHERE ${scope}`)
      .bind(ownerId, ...terms)
      .all<Record<string, string | number>>();
    const ids = rankHits(
      results.map((r) => ({
        id: r.id as string,
        title: terms.map((_, i) => r[`t${i}`] === 1),
        body: terms.map((_, i) => r[`b${i}`] === 1),
      })),
      results.length,
      terms.length,
      own.length,
    );
    if (ids.length === 0) return [];
    const rows = await db
      .prepare(
        `SELECT id, title, body FROM knowledge_notes
          WHERE ${scope} AND id IN (${ids.map((_, i) => `?${i + 2}`).join(', ')})`,
      )
      .bind(ownerId, ...ids)
      .all<KnowledgeNote & { id: string }>();
    return ids.flatMap((id) => {
      const row = rows.results.find((r) => r.id === id);
      return row && !detectSecrets(`${row.title}\n${row.body}`).length
        ? [{ title: row.title, body: row.body }]
        : [];
    });
  } catch {
    return [];
  }
}
