import { ApiError } from '../../errors';
import { isConstraintError } from '../db';

/**
 * All-or-nothing guards for D1 batches (T29).
 *
 * db.batch() is one SQL transaction and rolls back when a statement raises an error, but a
 * guarded UPDATE that matches zero rows is not an error. `abortUnless` turns a failed
 * precondition into an error: the SELECT evaluates abs(-9223372036854775808), which SQLite
 * reports as "integer overflow", so every earlier write in the same batch is rolled back and
 * no later one runs. Use it as the first statement(s) of a transition (fence, revision, cap)
 * and keep the following writes simple. Verified on the local D1 binding in
 * tests/integration/agent-schema.test.ts; staging re-verification belongs to the Agent
 * deployment gate.
 */
const OVERFLOW = 'abs(-9223372036854775808)';

/** A statement that raises (and so rolls the batch back) unless `condition` is true. */
export function abortUnless(db: D1Database, condition: string, ...binds: unknown[]): D1PreparedStatement {
  return db.prepare(`SELECT CASE WHEN (${condition}) THEN 1 ELSE ${OVERFLOW} END AS ok`).bind(...binds);
}

export function isGuardAbort(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /integer overflow/i.test(message);
}

export type GuardedOutcome = { ok: true; results: D1Result[] } | { ok: false };

/**
 * Runs a batch whose guards use `abortUnless`. A failed guard returns {ok:false} with nothing
 * written; a constraint violation is rethrown for the caller to map; any other database
 * failure becomes STORAGE_UNAVAILABLE without leaking SQL.
 */
export async function guardedBatch(
  db: D1Database,
  statements: D1PreparedStatement[],
): Promise<GuardedOutcome> {
  if (statements.length === 0) return { ok: true, results: [] };
  try {
    return { ok: true, results: await db.batch(statements) };
  } catch (err) {
    if (isGuardAbort(err)) return { ok: false };
    if (isConstraintError(err)) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}
