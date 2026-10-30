import { ApiError } from '../errors';

/**
 * Transaction primitives for D1 (docs/04_TRD.md "Persistence and concurrency protocol").
 *
 * Verified at T00 (https://developers.cloudflare.com/d1/worker-api/d1-database/):
 * db.batch() runs statements sequentially as one SQL transaction; if any
 * statement errors, the whole batch is rolled back. A batch counts as one query
 * against the per-invocation query limit.
 *
 * A statement that matches zero rows is NOT an error and does not roll back.
 * Callers therefore make every dependent write conditional on the same winning
 * guard (see leases.ts `leaseHeldBy`) and inspect `changes` afterwards.
 */

export interface BatchOutcome {
  results: D1Result[];
  changes: number[];
}

export function changesOf(result: D1Result): number {
  return result.meta.changes ?? 0;
}

/** True when a D1 error is a constraint violation (unique/check/foreign key/not null). */
export function isConstraintError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /constraint failed|UNIQUE constraint|CHECK constraint|FOREIGN KEY constraint|NOT NULL constraint/i.test(
    message,
  );
}

/**
 * Runs statements atomically. Constraint violations are rethrown so the caller
 * can map them (e.g. duplicate request_id -> idempotent replay lookup); any
 * other database failure becomes STORAGE_UNAVAILABLE and never leaks raw SQL.
 */
export async function atomicBatch(db: D1Database, statements: D1PreparedStatement[]): Promise<BatchOutcome> {
  if (statements.length === 0) {
    return { results: [], changes: [] };
  }
  try {
    const results = await db.batch(statements);
    return { results, changes: results.map(changesOf) };
  } catch (err) {
    if (isConstraintError(err)) {
      throw err;
    }
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/**
 * Consistent multi-read snapshot: reads inside one batch share one transaction.
 * Used by export (T13) so settings, conversations and turns agree.
 */
export async function snapshotRead(db: D1Database, statements: D1PreparedStatement[]): Promise<D1Result[]> {
  const { results } = await atomicBatch(db, statements);
  return results;
}

// Note (T08 finding): local D1 reports cascaded foreign-key child deletes in
// meta.changes, so a parent DELETE must detect its own row with RETURNING.
// Note (T03 finding): D1 rejects sqlite_version() ("not authorized to use function"),
// so the engine is characterised by feature tests, not by a version string.
