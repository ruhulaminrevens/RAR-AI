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
import { accountBucketIncrement, freeDayOkSql, minuteOkSql, slotOkSql } from './quotaSql';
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
import { hasProviderKey, readPaidPolicy } from './paidPolicy';
import { modelFamily } from '../services/paid/pricing';
import { BILLING_COLUMNS, billingOf, type BillingRow } from './turnBilling';

const TURN_COLUMNS = `id, conversation_id, input_text, output_text, requested_model, provider_id, actual_model, status, error_code, created_at, finished_at, retry_of, ${BILLING_COLUMNS}`;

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

/** A paid reservation made inside an acceptance batch (ADR10). */
export interface PaidReservation {
  modelId: string;
  estimate: number;
  periods: { month: string; day: string };
  /** SHA-256 of the ask-mode confirmation token; null in auto mode. */
  tokenHash: string | null;
}

/** SQL for the model family (text before "/"); model IDs are validated, so no quote can appear. */
const familySql = (model: string) => `substr(${model}, 1, instr(${model}, '/') - 1)`;

/**
 * Paid eligibility guard evaluated inside the same statement that claims the
 * lease, so policy, key, confirmation, budget and daily cap are read in the
 * writing transaction: two concurrent turns cannot both fit under the budget.
 * Arguments are SQL parameter references (or the literal NULL).
 */
function paidGuardSql(p: {
  owner: string;
  request: string;
  now: string;
  model: string;
  estimate: string;
  month: string;
  day: string;
  token: string;
}): string {
  return `EXISTS (SELECT 1 FROM paid_policy p
                   WHERE p.owner_id = ${p.owner} AND p.mode IN ('ask', 'auto')
                     AND (p.mode = 'auto' OR ${p.token} IS NOT NULL)
                     AND EXISTS (SELECT 1 FROM json_each(p.approved_models_json) j
                                  WHERE json_extract(j.value, '$.model_id') = ${p.model})
                     AND COALESCE((SELECT b.reserved_micro_usd FROM paid_usage_buckets b
                                    WHERE b.owner_id = ${p.owner} AND b.period = ${p.month}), 0)
                         + ${p.estimate} <= p.monthly_budget_micro_usd
                     AND COALESCE((SELECT b.calls FROM paid_usage_buckets b
                                    WHERE b.owner_id = ${p.owner} AND b.period = ${p.day}), 0)
                         + 1 <= p.daily_paid_call_cap
                     AND COALESCE((SELECT u.reserved_micro_usd FROM paid_family_usage u
                                    WHERE u.owner_id = ${p.owner} AND u.family = ${familySql(p.model)}
                                      AND u.period = ${p.month}), 0)
                         + ${p.estimate}
                         <= COALESCE(json_extract(p.provider_caps_json, '$."' || ${familySql(p.model)} || '"'), 0))
          AND EXISTS (SELECT 1 FROM provider_keys k WHERE k.owner_id = ${p.owner} AND k.provider_id = 'openrouter')
          AND (${p.token} IS NULL OR EXISTS (SELECT 1 FROM paid_confirmations c
                WHERE c.token_hash = ${p.token} AND c.owner_id = ${p.owner} AND c.request_id = ${p.request}
                  AND c.used_at IS NULL AND c.expires_at > ${p.now}))`;
}

const PAID_GUARD_SQL = paidGuardSql({
  owner: '?1',
  request: '?2',
  now: '?4',
  model: '?16',
  estimate: '?17',
  month: '?18',
  day: '?19',
  token: '?20',
});

/**
 * Month and day paid buckets: committed (reserved) += estimate, calls += 1.
 * `guard` may use ?1 owner, ?2 request and ?6.. for `extra`.
 */
function paidBucketReserve(
  db: D1Database,
  ownerId: string,
  requestId: string,
  plan: { modelId: string; estimate: number; periods: { month: string; day: string } },
  now: number,
  guard: string,
  extra: unknown[] = [],
): D1PreparedStatement[] {
  // The family cap (T87b) is reserved under the same guard, in the same batch.
  const family = db
    .prepare(
      `INSERT INTO paid_family_usage (owner_id, family, period, reserved_micro_usd, recorded_micro_usd, calls, updated_at)
       SELECT ?1, ?${6 + extra.length}, ?3, ?4, 0, 1, ?5 WHERE ${guard}
       ON CONFLICT (owner_id, family, period) DO UPDATE
         SET reserved_micro_usd = reserved_micro_usd + excluded.reserved_micro_usd,
             calls = calls + 1, updated_at = max(updated_at, excluded.updated_at)`,
    )
    .bind(ownerId, requestId, plan.periods.month, plan.estimate, now, ...extra, modelFamily(plan.modelId));
  const buckets = [plan.periods.month, plan.periods.day].map((period) =>
    db
      .prepare(
        `INSERT INTO paid_usage_buckets (owner_id, period, reserved_micro_usd, recorded_micro_usd, calls, updated_at)
         SELECT ?1, ?3, ?4, 0, 1, ?5 WHERE ${guard}
         ON CONFLICT (owner_id, period) DO UPDATE
           SET reserved_micro_usd = reserved_micro_usd + excluded.reserved_micro_usd,
               calls = calls + 1, updated_at = max(updated_at, excluded.updated_at)`,
      )
      .bind(ownerId, requestId, period, plan.estimate, now, ...extra),
  );
  return [...buckets, family];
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

interface StoredTurn extends Turn, BillingRow {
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
    ...billingOf(t),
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

/** Configured caps the acceptance guard compares against (the rest is read inside the batch). */
export interface FreeLimits {
  /** providerDailyLimit(env, provider): the person's own cap on this provider. */
  providerCap: number;
  /** dailyLimit(DAILY_ATTEMPT_LIMIT): the OpenRouter pool never exceeds it. */
  poolCap: number;
}

/**
 * Atomic acceptance (one D1 batch = one transaction). The first statement claims
 * the person's lease only if every admission rule holds: no unexpired lease of
 * theirs, fewer than max_concurrent_generations other live leases, owned
 * conversation at the expected revision, valid same-conversation terminal
 * retry_of, request_id unused, the account-wide minute cap and, for a free
 * attempt, the person's, the account's and the member/owner day rules
 * (repositories/quotaSql.ts). Every later write is conditional on this request
 * holding the lease, so a losing request persists nothing and must not call
 * the provider. On a miss the cause is classified afterwards.
 */
export function reserveTurn(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  req: TurnRequest,
  opts: {
    now: number;
    limits: FreeLimits;
    turnId?: string;
    paid?: PaidReservation;
    /** T128a: Confirm-tier kinds the person confirmed (verified by the caller); stored as metadata only. */
    secretOverride?: readonly string[] | null;
  },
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
    // T34: an Agent model call holds the same per-user lease under its call_id. A request ID
    // already used by a task_model_calls row must never count as this turn's lease (the two
    // ID namespaces are kept disjoint here and in reserveModelCall).
    const held =
      'EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND lease_request_id = ?2) AND NOT EXISTS (SELECT 1 FROM task_model_calls WHERE id = ?2)';
    const paid = opts.paid ?? null;
    // A paid turn uses no free attempt: the free day rules do not apply and no free day bucket grows.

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
                AND NOT EXISTS (SELECT 1 FROM task_model_calls WHERE id = ?2)
                AND (?16 IS NOT NULL OR ${freeDayOkSql({ owner: 1, provider: 15, day: 8, providerCap: 9, poolCap: 21 })})
                AND ${minuteOkSql({ minute: 10, minuteCap: 11 })}
                AND ${slotOkSql({ owner: 1, now: 4 })}
                AND (SELECT COUNT(*) FROM turns WHERE owner_id = ?1) < ?12
                AND ${OWNED_EXPORT_BYTES_SQL} + ?13 <= ?14
                AND (?16 IS NULL OR (${PAID_GUARD_SQL}))`,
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
            opts.limits.providerCap,
            minute,
            MINUTE_LIMIT,
            LIMITS.importMaxTurns,
            newTurnBytes(req),
            ADMISSION_BYTE_BUDGET,
            req.providerId,
            paid?.modelId ?? null,
            paid?.estimate ?? 0,
            paid?.periods.month ?? '',
            paid?.periods.day ?? '',
            paid?.tokenHash ?? null,
            opts.limits.poolCap,
          ),
        db
          .prepare(
            `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text,
                                requested_model, provider_id, retry_of, created_at,
                                billing_mode, estimate_micro_usd, actual_model, secret_override)
             SELECT ?3, ?2, ?1, ?4,
                    COALESCE((SELECT MAX(ordinal) FROM turns WHERE conversation_id = ?4), 0) + 1,
                    ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13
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
            paid ? 'paid' : 'free',
            paid ? paid.estimate : null,
            paid ? paid.modelId : null,
            opts.secretOverride && opts.secretOverride.length > 0
              ? JSON.stringify(opts.secretOverride)
              : null,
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
        ...(paid ? (['minute'] as const) : (['day', 'minute'] as const)).map((kind) =>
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
        // The same attempts counted for the whole account (no FK: a deleted member's use stays counted).
        ...(paid ? (['minute'] as const) : (['day', 'minute'] as const)).map((kind) =>
          accountBucketIncrement(
            db,
            `${held} AND EXISTS (SELECT 1 FROM turns WHERE request_id = ?2)`,
            [ownerId, req.requestId, req.providerId, kind, kind === 'day' ? day : minute, now],
            { provider: 3, kind: 4, bucket: 5, now: 6 },
          ),
        ),
        ...(paid
          ? [
              ...paidBucketReserve(
                db,
                ownerId,
                req.requestId,
                paid,
                now,
                `${held} AND EXISTS (SELECT 1 FROM turns WHERE request_id = ?2)`,
              ),
              db
                .prepare(
                  `UPDATE paid_confirmations SET used_at = ?4
                    WHERE token_hash = ?3 AND owner_id = ?1 AND request_id = ?2 AND used_at IS NULL
                      AND ${held} AND EXISTS (SELECT 1 FROM turns WHERE request_id = ?2)`,
                )
                .bind(ownerId, req.requestId, paid.tokenHash, now),
            ]
          : []),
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
    return classifyRejection(db, ownerId, conversationId, req, now, opts.limits, paid);
  });
}

async function classifyRejection(
  db: D1Database,
  ownerId: string,
  conversationId: string,
  req: TurnRequest,
  now: number,
  limits: FreeLimits,
  paid: PaidReservation | null,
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
  const quota = await db
    .prepare(
      `SELECT ${freeDayOkSql({ owner: 1, provider: 4, day: 2, providerCap: 5, poolCap: 6 })} AS day_ok,
              ${minuteOkSql({ minute: 3, minuteCap: 7 })} AS minute_ok`,
    )
    .bind(
      ownerId,
      utcDayStart(now),
      utcMinuteStart(now),
      req.providerId,
      limits.providerCap,
      limits.poolCap,
      MINUTE_LIMIT,
    )
    .first<{ day_ok: number; minute_ok: number }>();
  if (quota && ((!paid && quota.day_ok !== 1) || quota.minute_ok !== 1)) throw new ApiError('LOCAL_QUOTA');
  if (paid) await classifyPaidRejection(db, ownerId, req.requestId, paid, now);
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

/** Classifies a refused paid acceptance (after the generic causes were ruled out). */
async function classifyPaidRejection(
  db: D1Database,
  ownerId: string,
  requestId: string,
  paid: PaidReservation,
  now: number,
): Promise<void> {
  const policy = await readPaidPolicy(db, ownerId);
  if (
    policy.mode === 'off' ||
    !policy.approved.some((m) => m.model_id === paid.modelId) ||
    !(await hasProviderKey(db, ownerId, 'openrouter'))
  ) {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  if (paid.tokenHash === null && policy.mode === 'ask') throw new ApiError('PAID_CONFIRMATION_INVALID');
  if (paid.tokenHash !== null) {
    const row = await db
      .prepare(
        `SELECT 1 AS ok FROM paid_confirmations
          WHERE token_hash = ?1 AND owner_id = ?2 AND request_id = ?3 AND used_at IS NULL AND expires_at > ?4`,
      )
      .bind(paid.tokenHash, ownerId, requestId, now)
      .first();
    if (!row) throw new ApiError('PAID_CONFIRMATION_INVALID');
  }
  const { results } = await db
    .prepare(
      `SELECT period, reserved_micro_usd, calls FROM paid_usage_buckets
        WHERE owner_id = ?1 AND period IN (?2, ?3)`,
    )
    .bind(ownerId, paid.periods.month, paid.periods.day)
    .all<{ period: string; reserved_micro_usd: number; calls: number }>();
  const month = results.find((r) => r.period === paid.periods.month);
  const day = results.find((r) => r.period === paid.periods.day);
  if ((day?.calls ?? 0) + 1 > policy.dailyCap) throw new ApiError('PAID_DAILY_CAP');
  if ((month?.reserved_micro_usd ?? 0) + paid.estimate > policy.monthlyBudget) {
    throw new ApiError('PAID_BUDGET_EXHAUSTED');
  }
  const family = modelFamily(paid.modelId);
  const used = await db
    .prepare(
      'SELECT reserved_micro_usd FROM paid_family_usage WHERE owner_id = ?1 AND family = ?2 AND period = ?3',
    )
    .bind(ownerId, family, paid.periods.month)
    .first<{ reserved_micro_usd: number }>();
  if ((used?.reserved_micro_usd ?? 0) + paid.estimate > (policy.providerCaps[family] ?? 0)) {
    throw new ApiError('PAID_FAMILY_CAP');
  }
}

/**
 * Auto-mode same-turn switch (ADR10): after a definitive free failure before any
 * output, turn this still-dispatching free turn into a paid attempt. One batch:
 * the turn changes to paid only while this request holds the unexpired lease,
 * the policy is still auto, the model approved, a key present, and the budget and
 * daily cap still fit; only then are the paid buckets reserved and the lease
 * extended for the second provider call. Returns false (nothing written) otherwise.
 */
export function reservePaidSwitch(
  db: D1Database,
  ownerId: string,
  turnId: string,
  requestId: string,
  plan: { modelId: string; estimate: number; periods: { month: string; day: string } },
  now: number,
): Promise<boolean> {
  return guarded(async () => {
    const isPaid = `EXISTS (SELECT 1 FROM turns WHERE id = ?6 AND request_id = ?2 AND billing_mode = 'paid')`;
    let results: D1Result[];
    try {
      ({ results } = await atomicBatch(db, [
        db
          .prepare(
            `UPDATE turns SET billing_mode = 'paid', estimate_micro_usd = ?4, actual_model = ?5
              WHERE id = ?1 AND owner_id = ?2 AND request_id = ?3 AND status = 'dispatching'
                AND billing_mode = 'free' AND output_text = ''
                AND EXISTS (SELECT 1 FROM owners WHERE id = ?2 AND lease_request_id = ?3 AND lease_expires_at > ?6)
                AND ${paidGuardSql({
                  owner: '?2',
                  request: '?3',
                  now: '?6',
                  model: '?5',
                  estimate: '?4',
                  month: '?7',
                  day: '?8',
                  token: 'NULL',
                })}`,
          )
          .bind(
            turnId,
            ownerId,
            requestId,
            plan.estimate,
            plan.modelId,
            now,
            plan.periods.month,
            plan.periods.day,
          ),
        ...paidBucketReserve(db, ownerId, requestId, plan, now, isPaid, [turnId]),
        db
          .prepare(
            `UPDATE owners SET lease_expires_at = ?3
              WHERE id = ?1 AND lease_request_id = ?2
                AND EXISTS (SELECT 1 FROM turns WHERE id = ?4 AND request_id = ?2 AND billing_mode = 'paid')`,
          )
          .bind(ownerId, requestId, now + LIMITS.modelLeaseMs, turnId),
      ]));
    } catch {
      throw new ApiError('STORAGE_UNAVAILABLE');
    }
    return (results[0]?.meta.changes ?? 0) === 1;
  });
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

/** Cost settlement for a paid turn: the provider-reported cost replaces the reservation. */
export interface PaidSettlement {
  /** The paid model, whose family bucket is settled with the budget buckets (T87b). */
  modelId: string;
  estimate: number;
  /** micro-USD reported by the provider; null = the estimate stands as the recorded figure. */
  reported: number | null;
  periods: { month: string; day: string };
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
  paid: PaidSettlement | null = null,
): Promise<TurnState & { won: boolean }> {
  return guarded(async () => {
    const held = 'EXISTS (SELECT 1 FROM owners WHERE id = ?2 AND lease_request_id = ?3)';
    const recorded = paid ? (paid.reported ?? paid.estimate) : 0;
    let results: D1Result[];
    try {
      ({ results } = await atomicBatch(db, [
        db
          .prepare(
            `UPDATE turns SET status = ?4, output_text = ?5, actual_model = COALESCE(?6, actual_model),
                              error_code = ?7, finished_at = max(created_at, ?8),
                              actual_micro_usd = CASE WHEN billing_mode = 'paid' THEN ?9 ELSE actual_micro_usd END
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
            paid?.reported ?? null,
          ),
        // Settles the reservation exactly once: only the lease holder's winning terminal write gets here.
        ...(paid
          ? [
              db
                .prepare(
                  `UPDATE paid_usage_buckets
                      SET reserved_micro_usd = max(0, reserved_micro_usd - ?4 + ?5),
                          recorded_micro_usd = recorded_micro_usd + ?5, updated_at = max(updated_at, ?6)
                    WHERE owner_id = ?2 AND period IN (?7, ?8) AND ${held}
                      AND EXISTS (SELECT 1 FROM turns WHERE id = ?1 AND billing_mode = 'paid'
                                    AND status NOT IN ('accepted', 'dispatching'))`,
                )
                .bind(
                  turnId,
                  ownerId,
                  requestId,
                  paid.estimate,
                  recorded,
                  now,
                  paid.periods.month,
                  paid.periods.day,
                ),
              db
                .prepare(
                  `UPDATE paid_family_usage
                      SET reserved_micro_usd = max(0, reserved_micro_usd - ?4 + ?5),
                          recorded_micro_usd = recorded_micro_usd + ?5, updated_at = max(updated_at, ?6)
                    WHERE owner_id = ?2 AND family = ?8 AND period = ?7 AND ${held}
                      AND EXISTS (SELECT 1 FROM turns WHERE id = ?1 AND billing_mode = 'paid'
                                    AND status NOT IN ('accepted', 'dispatching'))`,
                )
                .bind(
                  turnId,
                  ownerId,
                  requestId,
                  paid.estimate,
                  recorded,
                  now,
                  paid.periods.month,
                  modelFamily(paid.modelId),
                ),
            ]
          : []),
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
