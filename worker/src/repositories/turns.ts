/**
 * Turn acceptance, stale recovery and dispatch transition
 * (docs/04_TRD.md "Persistence and concurrency protocol"; docs/05_Schema.md
 * "State and transaction invariants"). No provider call happens here; callers
 * dispatch only after `reserveTurn` returned a fresh (non-replay) acceptance and
 * `markDispatching` succeeded.
 */
import type { Turn } from '../../../shared/contracts/conversations';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import {
  ADMISSION_BYTE_BUDGET,
  OUTPUT_RESERVE_BYTES,
  OWNED_EXPORT_BYTES_SQL,
  TURN_OVERHEAD_BYTES,
  utf8Bytes,
} from '../services/admission';
import { MINUTE_LIMIT, utcDayStart, utcMinuteStart } from '../services/quota';
import type { TurnRequest } from '../validation/turns';
import {
  attachmentExportBytes,
  insertAttachmentStatement,
  readAttachmentMeta,
  readAttachmentText,
  sameAttachments,
  withAttachments,
  type StoredAttachment,
} from './attachments';
import { atomicBatch, isConstraintError } from './db';

const TURN_COLUMNS =
  'id, conversation_id, input_text, output_text, requested_model, provider_id, actual_model, status, error_code, created_at, finished_at, retry_of';

/** Estimated export bytes a new turn may add, reserving room for a maximum-length answer. */
function newTurnBytes(req: TurnRequest): number {
  return (
    utf8Bytes(req.text) +
    utf8Bytes(req.modelId) +
    TURN_OVERHEAD_BYTES +
    OUTPUT_RESERVE_BYTES +
    attachmentExportBytes(req.attachments)
  );
}

/** Error code stored on turns interrupted by stale-lease recovery. */
export const STALE_TURN_ERROR = 'LEASE_EXPIRED';

/** An active turn is stale unless its request holds the owner's unexpired lease. Params: ?1 owner, ?2 now. */
const STALE_ACTIVE_TURN = `t.owner_id = ?1 AND t.status IN ('accepted', 'dispatching')
  AND NOT EXISTS (SELECT 1 FROM owners o
                   WHERE o.id = t.owner_id AND o.lease_request_id = t.request_id AND o.lease_expires_at > ?2)`;

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/**
 * Marks stale active turns interrupted (terminal transition: bumps their
 * conversation revision), preserves their quota attempts and releases an
 * expired lease. Never replays anything. Idempotent; safe to run before every
 * acceptance or status read.
 */
export function recoverStaleTurns(db: D1Database, ownerId: string, now: number): Promise<number> {
  return guarded(async () => {
    const { changes } = await atomicBatch(db, [
      db
        .prepare(
          `UPDATE conversations SET revision = revision + 1, updated_at = max(updated_at, ?2)
            WHERE owner_id = ?1 AND id IN (SELECT t.conversation_id FROM turns t WHERE ${STALE_ACTIVE_TURN})`,
        )
        .bind(ownerId, now),
      db
        .prepare(
          `UPDATE turns AS t SET status = 'interrupted', error_code = ?3, finished_at = max(t.created_at, ?2)
            WHERE ${STALE_ACTIVE_TURN}`,
        )
        .bind(ownerId, now, STALE_TURN_ERROR),
      db
        .prepare(
          `UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL
            WHERE id = ?1 AND lease_expires_at <= ?2`,
        )
        .bind(ownerId, now),
    ]);
    return changes[1] ?? 0;
  });
}

export interface Acceptance {
  turn: Turn;
  conversationRevision: number;
  /** True when this request_id was already accepted with the same body: never dispatch again. */
  replay: boolean;
}

interface StoredTurn extends Turn {
  owner_id: string;
}

async function findByRequestId(db: D1Database, requestId: string): Promise<StoredTurn | null> {
  return db
    .prepare(`SELECT ${TURN_COLUMNS}, owner_id FROM turns WHERE request_id = ?1`)
    .bind(requestId)
    .first<StoredTurn>();
}

async function conversationRevision(
  db: D1Database,
  ownerId: string,
  conversationId: string,
): Promise<number | null> {
  const row = await db
    .prepare('SELECT revision FROM conversations WHERE id = ?1 AND owner_id = ?2')
    .bind(conversationId, ownerId)
    .first<{ revision: number }>();
  return row ? row.revision : null;
}

function stripOwner(t: StoredTurn): Turn {
  return {
    id: t.id,
    conversation_id: t.conversation_id,
    input_text: t.input_text,
    output_text: t.output_text,
    requested_model: t.requested_model,
    provider_id: t.provider_id,
    actual_model: t.actual_model,
    status: t.status,
    error_code: t.error_code,
    created_at: t.created_at,
    finished_at: t.finished_at,
    retry_of: t.retry_of,
  };
}

async function withMeta(db: D1Database, ownerId: string, turn: Turn): Promise<Turn> {
  return withAttachments(turn, await readAttachmentMeta(db, ownerId, [turn.id]));
}

/** Duplicate request_id: identical body replays the stored turn; anything else is a conflict. */
async function replayOrConflict(
  db: D1Database,
  existing: StoredTurn,
  ownerId: string,
  conversationId: string,
  req: TurnRequest,
): Promise<Acceptance> {
  const same =
    existing.owner_id === ownerId &&
    existing.conversation_id === conversationId &&
    existing.input_text === req.text &&
    existing.requested_model === req.modelId &&
    existing.provider_id === req.providerId &&
    existing.retry_of === req.retryOf;
  if (!same) throw new ApiError('IDEMPOTENCY_CONFLICT');
  const stored = (await readAttachmentText(db, ownerId, [existing.id])).get(existing.id) ?? [];
  if (!sameAttachments(stored, req.attachments)) throw new ApiError('IDEMPOTENCY_CONFLICT');
  const revision = await conversationRevision(db, ownerId, conversationId);
  return {
    turn: await withMeta(db, ownerId, stripOwner(existing)),
    conversationRevision: revision ?? 0,
    replay: true,
  };
}

/**
 * Atomic acceptance (one D1 batch = one transaction). The first statement claims
 * the owner lease only if every admission rule holds: no unexpired lease, owned
 * conversation at the expected revision, valid same-conversation terminal
 * retry_of, request_id unused, and both UTC day and minute caps (summed across
 * providers) not reached. Every later write is conditional on this request
 * holding the lease, so a losing request persists nothing and must not call
 * the provider. On a miss the cause is classified afterwards.
 */
export function reserveTurn(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  req: TurnRequest,
  opts: { now: number; dailyLimit: number; turnId?: string },
): Promise<Acceptance> {
  return guarded(async () => {
    const existing = await findByRequestId(db, req.requestId);
    if (existing) return replayOrConflict(db, existing, ownerId, conversationId, req);

    await recoverStaleTurns(db, ownerId, opts.now);

    const now = opts.now;
    const turnId = opts.turnId ?? crypto.randomUUID();
    const leaseExpiresAt = now + LIMITS.modelLeaseMs;
    const day = utcDayStart(now);
    const minute = utcMinuteStart(now);
    const held = 'EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND lease_request_id = ?2)';

    let results: D1Result[];
    try {
      ({ results } = await atomicBatch(db, [
        db
          .prepare(
            `UPDATE owners SET lease_request_id = ?2, lease_expires_at = ?3
              WHERE id = ?1
                AND (lease_request_id IS NULL OR lease_expires_at <= ?4)
                AND EXISTS (SELECT 1 FROM conversations WHERE id = ?5 AND owner_id = ?1 AND revision = ?6)
                AND (?7 IS NULL OR EXISTS (SELECT 1 FROM turns
                      WHERE id = ?7 AND owner_id = ?1 AND conversation_id = ?5
                        AND status IN ('completed', 'failed', 'interrupted')))
                AND NOT EXISTS (SELECT 1 FROM turns WHERE request_id = ?2)
                AND (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets
                      WHERE owner_id = ?1 AND provider_id = ?15 AND kind = 'day' AND bucket_start = ?8) < ?9
                AND (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets
                      WHERE owner_id = ?1 AND kind = 'minute' AND bucket_start = ?10) < ?11
                AND (SELECT COUNT(*) FROM turns WHERE owner_id = ?1) < ?12
                AND ${OWNED_EXPORT_BYTES_SQL} + ?13 <= ?14`,
          )
          .bind(
            ownerId,
            req.requestId,
            leaseExpiresAt,
            now,
            conversationId,
            req.expectedRevision,
            req.retryOf,
            day,
            opts.dailyLimit,
            minute,
            MINUTE_LIMIT,
            LIMITS.importMaxTurns,
            newTurnBytes(req),
            ADMISSION_BYTE_BUDGET,
            req.providerId,
          ),
        db
          .prepare(
            `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text,
                                requested_model, provider_id, retry_of, created_at)
             SELECT ?3, ?2, ?1, ?4,
                    COALESCE((SELECT MAX(ordinal) FROM turns WHERE conversation_id = ?4), 0) + 1,
                    ?5, ?6, ?7, ?8, ?9
              WHERE ${held}`,
          )
          .bind(
            ownerId,
            req.requestId,
            turnId,
            conversationId,
            req.text,
            req.modelId,
            req.providerId,
            req.retryOf,
            now,
          ),
        ...req.attachments.map((attachment, ordinal) =>
          insertAttachmentStatement(db, { ownerId, requestId: req.requestId, turnId, ordinal, attachment }),
        ),
        db
          .prepare(
            `UPDATE conversations SET revision = revision + 1, updated_at = max(updated_at, ?4)
              WHERE id = ?3 AND owner_id = ?1 AND revision = ?5
                AND ${held} AND EXISTS (SELECT 1 FROM turns WHERE request_id = ?2)`,
          )
          .bind(ownerId, req.requestId, conversationId, now, req.expectedRevision),
        ...(['day', 'minute'] as const).map((kind) =>
          db
            .prepare(
              `INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
               SELECT ?1, ?3, ?4, ?5, 1, ?6
                WHERE ${held} AND EXISTS (SELECT 1 FROM turns WHERE request_id = ?2)
               ON CONFLICT (owner_id, provider_id, kind, bucket_start)
               DO UPDATE SET attempts = attempts + 1, updated_at = max(updated_at, excluded.updated_at)`,
            )
            .bind(ownerId, req.requestId, req.providerId, kind, kind === 'day' ? day : minute, now),
        ),
        db
          .prepare(`SELECT ${TURN_COLUMNS}, owner_id FROM turns WHERE request_id = ?1 AND id = ?2`)
          .bind(req.requestId, turnId),
        db
          .prepare('SELECT revision FROM conversations WHERE id = ?1 AND owner_id = ?2')
          .bind(conversationId, ownerId),
      ]));
    } catch (err) {
      if (!isConstraintError(err)) throw err;
      // A concurrent duplicate request_id (or other unique race) rolled back the whole batch.
      const dup = await findByRequestId(db, req.requestId);
      if (dup) return replayOrConflict(db, dup, ownerId, conversationId, req);
      throw new ApiError('BUSY');
    }

    const inserted = results[results.length - 2]?.results[0] as StoredTurn | undefined;
    const revisionRow = results[results.length - 1]?.results[0] as { revision: number } | undefined;
    if (inserted && revisionRow) {
      return {
        turn: await withMeta(db, ownerId, stripOwner(inserted)),
        conversationRevision: revisionRow.revision,
        replay: false,
      };
    }
    return classifyRejection(db, ownerId, conversationId, req, now, opts.dailyLimit);
  });
}

async function classifyRejection(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  req: TurnRequest,
  now: number,
  limit: number,
): Promise<Acceptance> {
  // A concurrent identical request may have won between the pre-check and the batch.
  const dup = await findByRequestId(db, req.requestId);
  if (dup) return replayOrConflict(db, dup, ownerId, conversationId, req);
  const revision = await conversationRevision(db, ownerId, conversationId);
  if (revision === null) throw new ApiError('NOT_FOUND');
  if (revision !== req.expectedRevision) throw new ApiError('REVISION_CONFLICT');
  if (req.retryOf !== null) {
    const retry = await db
      .prepare(
        `SELECT 1 AS ok FROM turns WHERE id = ?1 AND owner_id = ?2 AND conversation_id = ?3
           AND status IN ('completed', 'failed', 'interrupted')`,
      )
      .bind(req.retryOf, ownerId, conversationId)
      .first();
    if (!retry) throw new ApiError('VALIDATION');
  }
  const usage = await db
    .prepare(
      `SELECT
         (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets WHERE owner_id = ?1 AND provider_id = ?4 AND kind = 'day' AND bucket_start = ?2) AS day,
         (SELECT COALESCE(SUM(attempts), 0) FROM usage_buckets WHERE owner_id = ?1 AND kind = 'minute' AND bucket_start = ?3) AS minute`,
    )
    .bind(ownerId, utcDayStart(now), utcMinuteStart(now), req.providerId)
    .first<{ day: number; minute: number }>();
  if (usage && (usage.day >= limit || usage.minute >= MINUTE_LIMIT)) throw new ApiError('LOCAL_QUOTA');
  const storage = await db
    .prepare(
      `SELECT (SELECT COUNT(*) FROM turns WHERE owner_id = ?1) AS turns, ${OWNED_EXPORT_BYTES_SQL} AS bytes`,
    )
    .bind(ownerId)
    .first<{ turns: number; bytes: number }>();
  if (
    storage &&
    (storage.turns >= LIMITS.importMaxTurns || storage.bytes + newTurnBytes(req) > ADMISSION_BYTE_BUDGET)
  ) {
    throw new ApiError('STORAGE_LIMIT');
  }
  throw new ApiError('BUSY');
}

/** accepted -> dispatching, only while this request holds the unexpired lease. */
export function markDispatching(
  db: D1Database,
  ownerId: string,
  turnId: string,
  requestId: string,
  now: number,
): Promise<boolean> {
  return guarded(async () => {
    const row = await db
      .prepare(
        `UPDATE turns SET status = 'dispatching'
          WHERE id = ?1 AND owner_id = ?2 AND request_id = ?3 AND status = 'accepted'
            AND EXISTS (SELECT 1 FROM owners WHERE id = ?2 AND lease_request_id = ?3 AND lease_expires_at > ?4)
          RETURNING id`,
      )
      .bind(turnId, ownerId, requestId, now)
      .first<{ id: string }>();
    return row !== null;
  });
}

export interface TerminalResult {
  status: 'completed' | 'failed' | 'interrupted';
  outputText: string;
  actualModel: string | null;
  errorCode: string | null;
}

export interface TurnState {
  turn: Turn;
  conversationRevision: number;
}

/**
 * Terminal transition for the generating request. Only the request that still
 * holds the owner lease and finds the turn active can win; the same batch bumps
 * the conversation revision and releases only its own lease. A loser (cancel or
 * stale recovery won first) changes nothing and receives the winning state.
 */
export function finalizeTurn(
  db: D1Database,
  ownerId: string,
  turnId: string,
  requestId: string,
  result: TerminalResult,
  now: number,
): Promise<TurnState & { won: boolean }> {
  return guarded(async () => {
    const held = 'EXISTS (SELECT 1 FROM owners WHERE id = ?2 AND lease_request_id = ?3)';
    let results: D1Result[];
    try {
      ({ results } = await atomicBatch(db, [
        db
          .prepare(
            `UPDATE turns SET status = ?4, output_text = ?5, actual_model = ?6, error_code = ?7,
                              finished_at = max(created_at, ?8)
              WHERE id = ?1 AND owner_id = ?2 AND request_id = ?3
                AND status IN ('accepted', 'dispatching') AND ${held}`,
          )
          .bind(
            turnId,
            ownerId,
            requestId,
            result.status,
            result.outputText,
            result.actualModel,
            result.errorCode,
            now,
          ),
        db
          .prepare(
            `UPDATE conversations SET revision = revision + 1, updated_at = max(updated_at, ?4)
              WHERE owner_id = ?2 AND id = (SELECT conversation_id FROM turns WHERE id = ?1)
                AND ${held}
                AND EXISTS (SELECT 1 FROM turns WHERE id = ?1 AND status NOT IN ('accepted', 'dispatching'))`,
          )
          .bind(turnId, ownerId, requestId, now),
        db
          .prepare(
            `UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL
              WHERE id = ?1 AND lease_request_id = ?2`,
          )
          .bind(ownerId, requestId),
      ]));
    } catch {
      throw new ApiError('STORAGE_UNAVAILABLE');
    }
    const won = (results[0]?.meta.changes ?? 0) === 1;
    const state = await readTurnState(db, ownerId, turnId);
    if (!state) throw new ApiError('STORAGE_UNAVAILABLE');
    return { ...state, won };
  });
}

/** Owned turn plus its conversation's current revision, read in one snapshot. */
export function readTurnState(db: D1Database, ownerId: string, turnId: string): Promise<TurnState | null> {
  return guarded(async () => {
    const [turnRes, revRes] = await db.batch([
      db
        .prepare(`SELECT ${TURN_COLUMNS}, owner_id FROM turns WHERE id = ?1 AND owner_id = ?2`)
        .bind(turnId, ownerId),
      db
        .prepare(
          `SELECT c.revision FROM conversations c JOIN turns t ON t.conversation_id = c.id
            WHERE t.id = ?1 AND c.owner_id = ?2`,
        )
        .bind(turnId, ownerId),
    ]);
    const row = turnRes?.results[0] as StoredTurn | undefined;
    const rev = revRes?.results[0] as { revision: number } | undefined;
    if (!row || !rev) return null;
    return { turn: await withMeta(db, ownerId, stripOwner(row)), conversationRevision: rev.revision };
  });
}

/** GET /turns/:id: reconcile stale leases first, then report the current state. */
export async function turnStatus(
  db: D1Database,
  ownerId: string,
  turnId: string,
  now: number,
): Promise<TurnState> {
  await recoverStaleTurns(db, ownerId, now);
  const state = await readTurnState(db, ownerId, turnId);
  if (!state) throw new ApiError('NOT_FOUND');
  return state;
}

/**
 * Explicit Stop. Races the generator's finalization; exactly one terminal
 * transition wins. A terminal turn is returned unchanged (idempotent). Provider
 * work already dispatched may continue upstream until its deadline; the quota
 * attempt is never refunded.
 */
export async function cancelTurn(
  db: D1Database,
  ownerId: string,
  turnId: string,
  now: number,
): Promise<TurnState> {
  await recoverStaleTurns(db, ownerId, now);
  return guarded(async () => {
    const holder = `EXISTS (SELECT 1 FROM owners o JOIN turns t ON t.request_id = o.lease_request_id
                             WHERE o.id = ?2 AND t.id = ?1)`;
    try {
      await atomicBatch(db, [
        db
          .prepare(
            `UPDATE conversations SET revision = revision + 1, updated_at = max(updated_at, ?3)
              WHERE owner_id = ?2 AND id = (SELECT conversation_id FROM turns WHERE id = ?1 AND owner_id = ?2
                                              AND status IN ('accepted', 'dispatching'))
                AND ${holder}`,
          )
          .bind(turnId, ownerId, now),
        db
          .prepare(
            `UPDATE turns SET status = 'interrupted', error_code = 'CANCELLED', finished_at = max(created_at, ?3)
              WHERE id = ?1 AND owner_id = ?2 AND status IN ('accepted', 'dispatching') AND ${holder}`,
          )
          .bind(turnId, ownerId, now),
        db
          .prepare(
            `UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL
              WHERE id = ?2 AND lease_request_id = (SELECT request_id FROM turns WHERE id = ?1 AND owner_id = ?2)`,
          )
          .bind(turnId, ownerId),
      ]);
    } catch {
      throw new ApiError('STORAGE_UNAVAILABLE');
    }
    const state = await readTurnState(db, ownerId, turnId);
    if (!state) throw new ApiError('NOT_FOUND');
    return state;
  });
}

/**
 * Returns the stored acceptance for a duplicate request_id (identical body), or
 * null when the request_id is unused. A different body throws IDEMPOTENCY_CONFLICT.
 * Lets a client whose response was lost recover without touching the provider.
 */
export function lookupReplay(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  req: TurnRequest,
): Promise<Acceptance | null> {
  return guarded(async () => {
    const existing = await findByRequestId(db, req.requestId);
    return existing ? replayOrConflict(db, existing, ownerId, conversationId, req) : null;
  });
}

/** Newest completed turns for context (excluding a retried turn), at most contextMaxTurns + 1. */
export interface HistoryRow {
  input_text: string;
  output_text: string;
  attachments: StoredAttachment[];
}

export function recentCompletedTurns(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  exclude: string[],
): Promise<HistoryRow[]> {
  return guarded(async () => {
    const { results } = await db
      .prepare(
        `SELECT id, input_text, output_text FROM turns
          WHERE owner_id = ?1 AND conversation_id = ?2 AND status = 'completed'
          ORDER BY ordinal DESC LIMIT ?3`,
      )
      .bind(ownerId, conversationId, LIMITS.contextMaxTurns + 1 + exclude.length)
      .all<{ id: string; input_text: string; output_text: string }>();
    const rows = results.filter((r) => !exclude.includes(r.id)).slice(0, LIMITS.contextMaxTurns + 1);
    const text = await readAttachmentText(
      db,
      ownerId,
      rows.map((r) => r.id),
    );
    return rows.map((r) => ({
      input_text: r.input_text,
      output_text: r.output_text,
      attachments: text.get(r.id) ?? [],
    }));
  });
}
