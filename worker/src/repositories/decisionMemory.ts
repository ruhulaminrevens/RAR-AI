import {
  MAX_DECISIONS,
  type DecisionDraft,
  type DecisionList,
  type DecisionOutcome,
  type DecisionRecord,
} from '../../../shared/decision/workspace';
import type { DecisionResult } from '../../../shared/decision/intelligence';
import { ApiError } from '../errors';

interface Row {
  id: string;
  draft_json: string;
  result_json: string;
  outcome: DecisionOutcome;
  feedback: string;
  revision: number;
  created_at: number;
  updated_at: number;
}
const columns = 'id,draft_json,result_json,outcome,feedback,revision,created_at,updated_at';
function toRecord(row: Row): DecisionRecord {
  return {
    id: row.id,
    draft: JSON.parse(row.draft_json) as DecisionDraft,
    result: JSON.parse(row.result_json) as DecisionResult,
    outcome: row.outcome,
    feedback: row.feedback,
    revision: row.revision,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (error instanceof ApiError) throw error;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}
const get = (db: D1Database, ownerId: string, id: string) =>
  db
    .prepare(`SELECT ${columns} FROM decision_memory WHERE owner_id=?1 AND id=?2`)
    .bind(ownerId, id)
    .first<Row>();

export function listDecisions(db: D1Database, ownerId: string): Promise<DecisionList> {
  return guarded(async () => {
    const rows = await db
      .prepare(
        `SELECT ${columns} FROM decision_memory WHERE owner_id=?1 ORDER BY updated_at DESC,id LIMIT ?2`,
      )
      .bind(ownerId, MAX_DECISIONS)
      .all<Row>();
    return { items: rows.results.map(toRecord), limit: MAX_DECISIONS };
  });
}

export function saveDecision(
  db: D1Database,
  ownerId: string,
  id: string,
  draft: DecisionDraft,
  result: DecisionResult,
  now: number,
) {
  return guarded(async () => {
    const draftJson = JSON.stringify(draft),
      resultJson = JSON.stringify(result);
    const insert = await db
      .prepare(
        `INSERT INTO decision_memory(id,owner_id,draft_json,result_json,created_at,updated_at)
      SELECT ?2,?1,?3,?4,?5,?5 WHERE (SELECT COUNT(*) FROM decision_memory WHERE owner_id=?1) < ?6
      ON CONFLICT(id) DO NOTHING`,
      )
      .bind(ownerId, id, draftJson, resultJson, now, MAX_DECISIONS)
      .run();
    const row = await get(db, ownerId, id);
    if (row) {
      if (row.draft_json !== draftJson || row.result_json !== resultJson)
        throw new ApiError('IDEMPOTENCY_CONFLICT');
      return { record: toRecord(row), created: insert.meta.changes === 1 };
    }
    // A caller-supplied ID may already belong elsewhere; no owner info is disclosed.
    const full = await db
      .prepare('SELECT COUNT(*) AS n FROM decision_memory WHERE owner_id=?1')
      .bind(ownerId)
      .first<{ n: number }>();
    throw new ApiError((full?.n ?? 0) >= MAX_DECISIONS ? 'DECISION_LIMIT' : 'IDEMPOTENCY_CONFLICT');
  });
}
export function updateDecision(
  db: D1Database,
  ownerId: string,
  id: string,
  input: { outcome: DecisionOutcome; feedback: string; expected_revision: number },
  now: number,
) {
  return guarded(async () => {
    const updated = await db
      .prepare(
        `UPDATE decision_memory SET outcome=?3,feedback=?4,revision=revision+1,
      updated_at=max(updated_at,?5) WHERE owner_id=?1 AND id=?2 AND revision=?6 RETURNING ${columns}`,
      )
      .bind(ownerId, id, input.outcome, input.feedback, now, input.expected_revision)
      .first<Row>();
    if (updated) return toRecord(updated);
    throw new ApiError((await get(db, ownerId, id)) ? 'REVISION_CONFLICT' : 'NOT_FOUND');
  });
}
export function deleteDecision(db: D1Database, ownerId: string, id: string, revision: number) {
  return guarded(async () => {
    const deleted = await db
      .prepare('DELETE FROM decision_memory WHERE owner_id=?1 AND id=?2 AND revision=?3')
      .bind(ownerId, id, revision)
      .run();
    if (deleted.meta.changes === 1) return { deleted: true };
    throw new ApiError((await get(db, ownerId, id)) ? 'REVISION_CONFLICT' : 'NOT_FOUND');
  });
}
