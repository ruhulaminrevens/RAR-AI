import { AGENT_LIMITS, LIMITS } from '../../../../shared/limits';
import { MINUTE_LIMIT, utcDayStart, utcMinuteStart } from '../../services/quota';
import { abortUnless, guardedBatch } from './guard';
import { accountBucketIncrement, freeDayOkSql, minuteOkSql, slotOkSql } from '../quotaSql';
import { callIdUnused } from './tasks';

/**
 * Task model broker storage (T34; docs/05_Schema.md task_model_calls). An Agent call takes
 * the same per-user model lease as a Chat turn (owners.lease_request_id = call_id), counts the
 * same provider/account free buckets and one of the task's 8 model calls, all in one batch
 * before any provider request. The call row then moves reserved -> dispatching -> a terminal
 * state; an interrupted call becomes unknown and its ID is never sent again.
 */

export interface CallRow {
  id: string;
  task_id: string;
  body_hash: string;
  fence: number;
  provider_id: string;
  model_id: string;
  state: 'reserved' | 'dispatching' | 'completed' | 'failed' | 'unknown';
  result_json: string | null;
  error_code: string | null;
  created_at: number;
  finished_at: number | null;
}

export async function readCall(db: D1Database, callId: string): Promise<CallRow | null> {
  return db.prepare('SELECT * FROM task_model_calls WHERE id = ?1').bind(callId).first<CallRow>();
}

/**
 * A reserved or dispatching call whose lease is gone (expired or taken over) can no longer
 * prove what the provider did: it becomes unknown. Nothing is replayed.
 */
export async function recoverStaleCalls(db: D1Database, ownerId: string, now: number): Promise<void> {
  const stale = `state IN ('reserved', 'dispatching')
    AND task_id IN (SELECT id FROM tasks WHERE owner_id = ?1)
    AND NOT EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND lease_request_id = task_model_calls.id AND lease_expires_at > ?2)`;
  await db.batch([
    db
      .prepare(
        `UPDATE task_model_calls SET state = 'unknown', error_code = 'OUTCOME_UNKNOWN', finished_at = max(created_at, ?2)
          WHERE ${stale}`,
      )
      .bind(ownerId, now),
    db
      .prepare(
        `UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL
          WHERE id = ?1 AND lease_expires_at <= ?2`,
      )
      .bind(ownerId, now),
  ]);
}

export interface ReserveInput {
  ownerId: string;
  deviceId: string;
  taskId: string;
  callId: string;
  fence: number;
  bodyHash: string;
  providerId: string;
  modelId: string;
  providerCap: number;
  poolCap: number;
  now: number;
}

/** One batch: lease + task budget + free quota + call row + buckets + event, or nothing. */
export async function reserveModelCall(db: D1Database, r: ReserveInput): Promise<boolean> {
  const day = utcDayStart(r.now);
  const minute = utcMinuteStart(r.now);
  const condition = `
    EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND status = 'active'
             AND (lease_request_id IS NULL OR lease_expires_at <= ?4))
    AND EXISTS (SELECT 1 FROM tasks WHERE id = ?5 AND owner_id = ?1 AND device_id = ?6 AND status = 'running'
                 AND fence = ?7 AND lease_expires_at > ?4 AND reconciliation_required = 0
                 AND model_attempts < ${AGENT_LIMITS.maxModelCallsPerTask})
    AND ${callIdUnused(2)}
    AND ${freeDayOkSql({ owner: 1, provider: 12, day: 8, providerCap: 9, poolCap: 13 })}
    AND ${minuteOkSql({ minute: 10, minuteCap: 11 })}
    AND ${slotOkSql({ owner: 1, now: 4 })}
    AND ?3 > 0`;
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      condition,
      r.ownerId,
      r.callId,
      r.now + LIMITS.modelLeaseMs,
      r.now,
      r.taskId,
      r.deviceId,
      r.fence,
      day,
      r.providerCap,
      minute,
      MINUTE_LIMIT,
      r.providerId,
      r.poolCap,
    ),
    db
      .prepare('UPDATE owners SET lease_request_id = ?2, lease_expires_at = ?3 WHERE id = ?1')
      .bind(r.ownerId, r.callId, r.now + LIMITS.modelLeaseMs),
    db
      .prepare(
        `INSERT INTO task_model_calls (id, task_id, body_hash, fence, provider_id, model_id, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(r.callId, r.taskId, r.bodyHash, r.fence, r.providerId, r.modelId, r.now),
    db
      .prepare(
        'UPDATE tasks SET model_attempts = model_attempts + 1, updated_at = ?2, event_seq = event_seq + 1 WHERE id = ?1',
      )
      .bind(r.taskId, r.now),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'model.reserved', json_object('call_id', ?2, 'provider_id', ?3), ?4 FROM tasks WHERE id = ?1`,
      )
      .bind(r.taskId, r.callId, r.providerId, r.now),
    ...(['day', 'minute'] as const).flatMap((kind) => [
      db
        .prepare(
          `INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
           VALUES (?1, ?2, ?3, ?4, 1, ?5)
           ON CONFLICT (owner_id, provider_id, kind, bucket_start)
           DO UPDATE SET attempts = attempts + 1, updated_at = max(updated_at, excluded.updated_at)`,
        )
        .bind(r.ownerId, r.providerId, kind, kind === 'day' ? day : minute, r.now),
      accountBucketIncrement(db, '1', [r.providerId, kind, kind === 'day' ? day : minute, r.now], {
        provider: 1,
        kind: 2,
        bucket: 3,
        now: 4,
      }),
    ]),
  ]);
  return outcome.ok;
}

/** Why a reservation was refused, read afterwards for the error code only. */
export async function reservationBlocker(
  db: D1Database,
  r: ReserveInput,
): Promise<
  'BUSY' | 'STALE_FENCE' | 'BUDGET_EXHAUSTED' | 'OUTCOME_UNKNOWN' | 'IDEMPOTENCY_CONFLICT' | 'LOCAL_QUOTA'
> {
  const row = await db
    .prepare(
      `SELECT (SELECT lease_request_id IS NULL OR lease_expires_at <= ?2 FROM owners WHERE id = ?1) AS lease_free,
              t.status, t.fence, t.lease_expires_at, t.model_attempts, t.reconciliation_required,
              (${callIdUnused(5)}) AS id_free,
              (${slotOkSql({ owner: 1, now: 2 })}) AS slot_ok
         FROM tasks t WHERE t.id = ?3 AND t.owner_id = ?1 AND t.device_id = ?4`,
    )
    .bind(r.ownerId, r.now, r.taskId, r.deviceId, r.callId)
    .first<{
      lease_free: number;
      status: string;
      fence: number;
      lease_expires_at: number | null;
      model_attempts: number;
      reconciliation_required: number;
      id_free: number;
      slot_ok: number;
    }>();
  if (!row || row.status !== 'running' || row.fence !== r.fence || (row.lease_expires_at ?? 0) <= r.now)
    return 'STALE_FENCE';
  if (row.reconciliation_required) return 'OUTCOME_UNKNOWN';
  if (row.model_attempts >= AGENT_LIMITS.maxModelCallsPerTask) return 'BUDGET_EXHAUSTED';
  if (!row.id_free) return 'IDEMPOTENCY_CONFLICT';
  if (!row.lease_free || !row.slot_ok) return 'BUSY';
  return 'LOCAL_QUOTA';
}

/** reserved -> dispatching, only while this call still holds the lease. */
export async function markCallDispatching(
  db: D1Database,
  ownerId: string,
  callId: string,
  now: number,
): Promise<boolean> {
  const res = await db
    .prepare(
      `UPDATE task_model_calls SET state = 'dispatching'
        WHERE id = ?2 AND state = 'reserved'
          AND EXISTS (SELECT 1 FROM owners WHERE id = ?1 AND lease_request_id = ?2 AND lease_expires_at > ?3)`,
    )
    .bind(ownerId, callId, now)
    .run();
  return (res.meta.changes ?? 0) === 1;
}

/** Terminal state, the task event and the release of this call's lease (only if it holds it). */
export async function finalizeModelCall(
  db: D1Database,
  ownerId: string,
  call: { id: string; taskId: string },
  outcome: { state: 'completed' | 'failed' | 'unknown'; resultJson: string | null; errorCode: string | null },
  now: number,
): Promise<boolean> {
  const results = await db.batch([
    db
      .prepare(
        `UPDATE task_model_calls SET state = ?2, result_json = ?3, error_code = ?4, finished_at = max(created_at, ?5)
          WHERE id = ?1 AND state = 'dispatching'`,
      )
      .bind(call.id, outcome.state, outcome.resultJson, outcome.errorCode, now),
    db
      .prepare(
        'UPDATE owners SET lease_request_id = NULL, lease_expires_at = NULL WHERE id = ?1 AND lease_request_id = ?2',
      )
      .bind(ownerId, call.id),
    db
      .prepare('UPDATE tasks SET event_seq = event_seq + 1, updated_at = ?2 WHERE id = ?1')
      .bind(call.taskId, now),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, ?2, json_object('call_id', ?3, 'error_code', ?4), ?5 FROM tasks WHERE id = ?1`,
      )
      .bind(call.taskId, `model.${outcome.state}`, call.id, outcome.errorCode, now),
  ]);
  return (results[0]?.meta.changes ?? 0) === 1;
}

export interface PlanInsert {
  id: string;
  ordinal: number;
  toolId: string;
  argsJson: string;
  actionHash: string;
  checksJson: string;
}

/**
 * Plan commit: guarded on the claim, the task revision, no step of the current plan in
 * flight and the source call not used before; then the new plan revision, its steps, the
 * executing phase and a plan.committed event.
 */
export async function commitPlan(
  db: D1Database,
  p: {
    ownerId: string;
    deviceId: string;
    taskId: string;
    fence: number;
    expectedRevision: number;
    callId: string;
    newPlanRevision: number;
    steps: PlanInsert[];
    approvalsNeeded: number;
    now: number;
  },
): Promise<boolean> {
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks t WHERE t.id = ?1 AND t.owner_id = ?2 AND t.device_id = ?3 AND t.status = 'running'
                 AND t.fence = ?4 AND t.lease_expires_at > ?5 AND t.revision = ?6 AND t.plan_revision + 1 = ?7)
       AND NOT EXISTS (SELECT 1 FROM task_steps s JOIN tasks t ON t.id = s.task_id AND s.plan_revision = t.plan_revision
                        WHERE s.task_id = ?1 AND s.status IN ('permitted', 'started'))
       AND EXISTS (SELECT 1 FROM task_model_calls WHERE id = ?8 AND task_id = ?1 AND state = 'completed' AND fence = ?4)
       AND NOT EXISTS (SELECT 1 FROM task_events WHERE task_id = ?1 AND kind = 'plan.committed'
                        AND json_extract(payload_json, '$.call_id') = ?8)`,
      p.taskId,
      p.ownerId,
      p.deviceId,
      p.fence,
      p.now,
      p.expectedRevision,
      p.newPlanRevision,
      p.callId,
    ),
    ...p.steps.map((s) =>
      db
        .prepare(
          `INSERT INTO task_steps (id, task_id, plan_revision, ordinal, tool_id, args_json, action_hash, checks_json,
                                   created_at, updated_at)
           VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9)`,
        )
        .bind(
          s.id,
          p.taskId,
          p.newPlanRevision,
          s.ordinal,
          s.toolId,
          s.argsJson,
          s.actionHash,
          s.checksJson,
          p.now,
        ),
    ),
    db
      .prepare(
        `UPDATE tasks SET plan_revision = ?2, phase = 'executing', revision = revision + 1, updated_at = ?3,
                          event_seq = event_seq + 1
          WHERE id = ?1`,
      )
      .bind(p.taskId, p.newPlanRevision, p.now),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'plan.committed',
                json_object('call_id', ?2, 'plan_revision', ?3, 'steps', ?4, 'approvals_needed', ?5), ?6
           FROM tasks WHERE id = ?1`,
      )
      .bind(p.taskId, p.callId, p.newPlanRevision, p.steps.length, p.approvalsNeeded, p.now),
  ]);
  return outcome.ok;
}
