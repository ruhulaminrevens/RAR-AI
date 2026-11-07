import { AGENT_LIMITS } from '../../../../shared/limits';
import { abortUnless, guardedBatch } from './guard';

/**
 * Task lifecycle (T33; docs/02_AppFlow.md F08/F09 state diagram, docs/04_TRD.md machine
 * protocol): fenced claim, lease renewal with server-side active time, lease expiry on the
 * next authenticated tick, owner cancel/resume/delete by revision compare-and-set. A task is
 * pinned to its device; nothing here ever moves it to another computer or replays an action.
 */

const MAX_ACTIVE = AGENT_LIMITS.maxActiveMsPerTask;
const LEASE = AGENT_LIMITS.taskLeaseMs;

/** Appends `kind` to every task matching `where` (bound params shared), in the same batch. */
function eventsWhere(
  db: D1Database,
  where: string,
  binds: unknown[],
  kind: string,
  now: number,
): D1PreparedStatement[] {
  const n = binds.length;
  return [
    db.prepare(`UPDATE tasks SET event_seq = event_seq + 1 WHERE ${where}`).bind(...binds),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, '${kind}', '{}', ?${n + 1} FROM tasks WHERE ${where}`,
      )
      .bind(...binds, now),
  ];
}

/**
 * Coordinator tick for one user: an expired running lease means the computer went silent
 * mid-task -> needs_input with reconciliation_required (an effect may have happened); an
 * expired cancelling lease finalizes cancelled, also flagged. Active time is counted up to
 * the lease expiry, never beyond the 15-minute budget.
 */
export function expireLeasesStatements(db: D1Database, ownerId: string, now: number): D1PreparedStatement[] {
  const running = "owner_id = ?1 AND status = 'running' AND lease_expires_at <= ?2";
  const cancelling = "owner_id = ?1 AND status = 'cancelling' AND lease_expires_at <= ?2";
  const counted = `min(${MAX_ACTIVE}, active_ms + max(0, lease_expires_at - COALESCE(active_interval_started_at, lease_expires_at)))`;
  return [
    ...eventsWhere(db, running, [ownerId, now], 'task.lease_expired', now),
    ...eventsWhere(db, cancelling, [ownerId, now], 'task.cancelled', now),
    db
      .prepare(
        `UPDATE tasks SET status = 'needs_input', reconciliation_required = 1, active_ms = ${counted},
                          lease_expires_at = NULL, active_interval_started_at = NULL, revision = revision + 1,
                          updated_at = ?2
          WHERE ${running}`,
      )
      .bind(ownerId, now),
    db
      .prepare(
        `UPDATE tasks SET status = 'cancelled', reconciliation_required = 1, active_ms = ${counted}, phase = NULL,
                          lease_expires_at = NULL, active_interval_started_at = NULL, revision = revision + 1,
                          finished_at = ?2, updated_at = ?2
          WHERE ${cancelling}`,
      )
      .bind(ownerId, now),
  ];
}

export async function expireLeases(db: D1Database, ownerId: string, now: number): Promise<void> {
  await guardedBatch(db, expireLeasesStatements(db, ownerId, now));
}

/** Heartbeat: tasks that waited for this computer and never started go back to the queue. */
export function wakeWaitingStatements(db: D1Database, deviceId: string, now: number): D1PreparedStatement[] {
  const where = "device_id = ?1 AND status = 'waiting_device' AND fence = 0";
  return [
    ...eventsWhere(db, where, [deviceId], 'task.device_online', now),
    db
      .prepare(`UPDATE tasks SET status = 'queued', revision = revision + 1, updated_at = ?2 WHERE ${where}`)
      .bind(deviceId, now),
  ];
}

export interface ClaimedTask {
  id: string;
  command: string;
  workspace_id: string;
  provider_id: string;
  model_id: string;
  scope_json: string;
  plan_revision: number;
  policy_revision: number;
  revision: number;
  fence: number;
  lease_expires_at: number;
  status: string;
  owner_input: string | null;
}

const CLAIM_COLUMNS =
  'id, command, workspace_id, provider_id, model_id, scope_json, plan_revision, policy_revision, revision, fence, lease_expires_at, status, owner_input';

export type ClaimOutcome =
  { kind: 'claimed' | 'replayed'; task: ClaimedTask } | { kind: 'none' } | { kind: 'conflict' };

/**
 * Fenced claim of the oldest queued task assigned to this device. Requires an active,
 * not locally stopped device, no other occupied task of the same user (partial unique index
 * as the final arbiter) and budget left. A repeated claim_id returns the same live lease.
 */
export async function claimTask(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  claimId: string,
  now: number,
): Promise<ClaimOutcome> {
  await expireLeases(db, ownerId, now);
  const prior = await db
    .prepare(`SELECT ${CLAIM_COLUMNS}, device_id FROM tasks WHERE last_claim_id = ?1`)
    .bind(claimId)
    .first<ClaimedTask & { device_id: string }>();
  if (prior) {
    if (
      prior.device_id === deviceId &&
      (prior.status === 'running' || prior.status === 'cancelling') &&
      prior.lease_expires_at > now
    )
      return { kind: 'replayed', task: prior };
    return { kind: 'conflict' };
  }
  const pick = `SELECT id FROM tasks WHERE device_id = ?2 AND owner_id = ?1 AND status = 'queued'
                  AND active_ms < ${MAX_ACTIVE} ORDER BY created_at, id LIMIT 1`;
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM devices d JOIN owners o ON o.id = d.owner_id
                WHERE d.id = ?2 AND d.owner_id = ?1 AND d.status = 'active' AND d.local_stop = 0 AND o.status = 'active')
       AND NOT EXISTS (SELECT 1 FROM tasks WHERE owner_id = ?1
                        AND status IN ('running', 'needs_input', 'paused_budget', 'cancelling'))
       AND EXISTS (${pick})`,
      ownerId,
      deviceId,
    ),
    db
      .prepare(
        `UPDATE tasks
            SET status = 'running', phase = CASE WHEN plan_revision = 0 THEN 'planning' ELSE 'executing' END,
                fence = fence + 1, lease_expires_at = ?3 + ${LEASE}, last_claim_id = ?4,
                started_at = COALESCE(started_at, ?3), active_interval_started_at = ?3,
                revision = revision + 1, updated_at = ?3, event_seq = event_seq + 1
          WHERE id = (${pick})`,
      )
      .bind(ownerId, deviceId, now, claimId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'task.claimed', json_object('fence', fence), ?2 FROM tasks WHERE last_claim_id = ?1`,
      )
      .bind(claimId, now),
  ]);
  if (!outcome.ok) return { kind: 'none' };
  const task = await db
    .prepare(`SELECT ${CLAIM_COLUMNS} FROM tasks WHERE last_claim_id = ?1`)
    .bind(claimId)
    .first<ClaimedTask>();
  return task ? { kind: 'claimed', task } : { kind: 'none' };
}

export type RenewOutcome =
  | {
      kind: 'renewed';
      lease_expires_at: number;
      revision: number;
      cancel_requested: boolean;
      active_ms: number;
    }
  | { kind: 'budget_exhausted' }
  | { kind: 'stale' };

/**
 * Lease renewal (every ~20 s). Active time accumulates on the server from the interval start;
 * when it reaches 15 minutes the task pauses (paused_budget) and the lease ends. The update
 * is a compare-and-set on fence, lease and interval start, so a duplicate renew counts once.
 */
export async function renewTask(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  taskId: string,
  fence: number,
  now: number,
): Promise<RenewOutcome> {
  const row = await db
    .prepare(
      `SELECT status, fence, lease_expires_at, active_ms, active_interval_started_at, revision FROM tasks
        WHERE id = ?1 AND owner_id = ?2 AND device_id = ?3`,
    )
    .bind(taskId, ownerId, deviceId)
    .first<{
      status: string;
      fence: number;
      lease_expires_at: number | null;
      active_ms: number;
      active_interval_started_at: number | null;
      revision: number;
    }>();
  if (
    !row ||
    (row.status !== 'running' && row.status !== 'cancelling') ||
    row.fence !== fence ||
    (row.lease_expires_at ?? 0) <= now
  )
    return { kind: 'stale' };
  const start = row.active_interval_started_at ?? now;
  const active = Math.min(MAX_ACTIVE, row.active_ms + Math.max(0, now - start));
  const cas = 'id = ?1 AND fence = ?2 AND lease_expires_at > ?3 AND active_interval_started_at IS ?4';
  if (active >= MAX_ACTIVE && row.status === 'running') {
    const ok = await guardedBatch(db, [
      abortUnless(
        db,
        `EXISTS (SELECT 1 FROM tasks WHERE ${cas} AND status = 'running')`,
        taskId,
        fence,
        now,
        row.active_interval_started_at,
      ),
      db
        .prepare(
          `UPDATE tasks SET status = 'paused_budget', active_ms = ?2, lease_expires_at = NULL,
                            active_interval_started_at = NULL, revision = revision + 1, updated_at = ?3
            WHERE id = ?1`,
        )
        .bind(taskId, MAX_ACTIVE, now),
      ...eventsWhere(db, 'id = ?1', [taskId], 'task.paused_budget', now),
    ]);
    return ok.ok ? { kind: 'budget_exhausted' } : { kind: 'stale' };
  }
  const leaseUntil = now + LEASE;
  const ok = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks WHERE ${cas} AND status IN ('running', 'cancelling'))`,
      taskId,
      fence,
      now,
      row.active_interval_started_at,
    ),
    db
      .prepare(
        `UPDATE tasks SET lease_expires_at = ?2, active_ms = ?3, active_interval_started_at = ?4, updated_at = ?4
          WHERE id = ?1`,
      )
      .bind(taskId, leaseUntil, active, now),
  ]);
  if (!ok.ok) return { kind: 'stale' };
  return {
    kind: 'renewed',
    lease_expires_at: leaseUntil,
    revision: row.revision,
    cancel_requested: row.status === 'cancelling',
    active_ms: active,
  };
}

export type OwnerTransition =
  | { ok: true; status: string; revision: number }
  | { ok: false; reason: 'not_found' | 'conflict' | 'reconcile' | 'budget' | 'state' };

/**
 * Owner cancel (revision CAS): waiting and paused tasks end at once; a running task becomes
 * cancelling until the companion acknowledges or the lease expires. Cancelling an already
 * cancelling or finished task is idempotent.
 */
export async function cancelTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
  expectedRevision: number,
  now: number,
): Promise<OwnerTransition> {
  await expireLeases(db, ownerId, now);
  const row = await db
    .prepare('SELECT status, revision FROM tasks WHERE id = ?1 AND owner_id = ?2')
    .bind(taskId, ownerId)
    .first<{ status: string; revision: number }>();
  if (!row) return { ok: false, reason: 'not_found' };
  if (['cancelling', 'completed', 'failed', 'cancelled'].includes(row.status))
    return { ok: true, status: row.status, revision: row.revision };
  if (row.revision !== expectedRevision) return { ok: false, reason: 'conflict' };
  const immediate = row.status !== 'running';
  const where = 'id = ?1 AND owner_id = ?2 AND revision = ?3';
  const ok = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks WHERE ${where} AND status = ?4)`,
      taskId,
      ownerId,
      expectedRevision,
      row.status,
    ),
    immediate
      ? db
          .prepare(
            `UPDATE tasks SET status = 'cancelled', phase = NULL, lease_expires_at = NULL, active_interval_started_at = NULL,
                              finished_at = ?4, updated_at = ?4, revision = revision + 1
              WHERE ${where}`,
          )
          .bind(taskId, ownerId, expectedRevision, now)
      : db
          .prepare(
            `UPDATE tasks SET status = 'cancelling', updated_at = ?4, revision = revision + 1 WHERE ${where}`,
          )
          .bind(taskId, ownerId, expectedRevision, now),
    ...eventsWhere(
      db,
      'id = ?1 AND owner_id = ?2',
      [taskId, ownerId],
      immediate ? 'task.cancelled' : 'task.cancel_requested',
      now,
    ),
  ]);
  if (!ok.ok) return { ok: false, reason: 'conflict' };
  return { ok: true, status: immediate ? 'cancelled' : 'cancelling', revision: expectedRevision + 1 };
}

/**
 * Owner resume from needs_input or paused_budget back to the queue (same device only).
 * Pending reconciliation needs the owner's explicit acknowledgement that they checked the
 * computer; a used-up budget cannot be resumed (no override of the hard ceilings).
 */
export async function resumeTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
  expectedRevision: number,
  reconciliationAck: boolean,
  now: number,
): Promise<OwnerTransition> {
  await expireLeases(db, ownerId, now);
  const row = await db
    .prepare(
      `SELECT t.status, t.revision, t.reconciliation_required, t.model_attempts, t.tool_attempts, t.active_ms,
              d.status AS device_status
         FROM tasks t JOIN devices d ON d.id = t.device_id WHERE t.id = ?1 AND t.owner_id = ?2`,
    )
    .bind(taskId, ownerId)
    .first<{
      status: string;
      revision: number;
      reconciliation_required: number;
      model_attempts: number;
      tool_attempts: number;
      active_ms: number;
      device_status: string;
    }>();
  if (!row) return { ok: false, reason: 'not_found' };
  if (row.revision !== expectedRevision) return { ok: false, reason: 'conflict' };
  if (row.status !== 'needs_input' && row.status !== 'paused_budget') return { ok: false, reason: 'state' };
  if (row.device_status !== 'active') return { ok: false, reason: 'state' };
  if (row.reconciliation_required && !reconciliationAck) return { ok: false, reason: 'reconcile' };
  if (
    row.model_attempts >= AGENT_LIMITS.maxModelCallsPerTask ||
    row.tool_attempts >= AGENT_LIMITS.maxToolAttemptsPerTask ||
    row.active_ms >= MAX_ACTIVE
  )
    return { ok: false, reason: 'budget' };
  const where = "id = ?1 AND owner_id = ?2 AND revision = ?3 AND status IN ('needs_input', 'paused_budget')";
  const ok = await guardedBatch(db, [
    abortUnless(db, `EXISTS (SELECT 1 FROM tasks WHERE ${where})`, taskId, ownerId, expectedRevision),
    db
      .prepare(
        `UPDATE tasks SET status = 'queued', phase = NULL, reconciliation_required = 0, updated_at = ?4,
                          revision = revision + 1
          WHERE ${where}`,
      )
      .bind(taskId, ownerId, expectedRevision, now),
    // The owner checked the computer: attempts nobody has evidence for stay unknown for
    // good (never replayed); their late evidence is refused from now on (T39).
    db
      .prepare(
        `UPDATE step_attempts SET state = 'unknown', finished_at = ?2
          WHERE task_id = ?1 AND state IN ('authorized', 'started')`,
      )
      .bind(taskId, now),
    db
      .prepare(
        `UPDATE task_steps SET status = 'unknown', error_code = 'OWNER_CHECKED', updated_at = ?2
          WHERE task_id = ?1 AND status IN ('permitted', 'started')`,
      )
      .bind(taskId, now),
    db.prepare('UPDATE tasks SET event_seq = event_seq + 1 WHERE id = ?1').bind(taskId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'task.resumed', json_object('reconciliation_ack', ?2), ?3 FROM tasks WHERE id = ?1`,
      )
      .bind(taskId, reconciliationAck && row.reconciliation_required ? 1 : 0, now),
  ]);
  if (!ok.ok) return { ok: false, reason: 'conflict' };
  return { ok: true, status: 'queued', revision: expectedRevision + 1 };
}

/** Owner delete of a finished task (cloud metadata only; files on the computer are untouched). */
export async function deleteTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
  expectedRevision: number,
): Promise<OwnerTransition> {
  const res = await db
    .prepare(
      `DELETE FROM tasks WHERE id = ?1 AND owner_id = ?2 AND revision = ?3
          AND status IN ('completed', 'failed', 'cancelled') RETURNING id`,
    )
    .bind(taskId, ownerId, expectedRevision)
    .all();
  if (res.results.length === 1) return { ok: true, status: 'deleted', revision: expectedRevision };
  const row = await db
    .prepare('SELECT status FROM tasks WHERE id = ?1 AND owner_id = ?2')
    .bind(taskId, ownerId)
    .first<{ status: string }>();
  if (!row) return { ok: false, reason: 'not_found' };
  return {
    ok: false,
    reason: ['completed', 'failed', 'cancelled'].includes(row.status) ? 'conflict' : 'state',
  };
}

/**
 * Owner input (T41b; docs/04_TRD.md POST /tasks/:id/input, owner decision 2026-11-07): the
 * owner adds an instruction to a task that is not running — queued, waiting for its
 * computer, or stopped for input. It replaces any earlier added instruction, and the plan
 * revision moves on so a plan made without it (and its approvals) can never be released;
 * the next run asks the model again with command + instruction. Refused while an outcome is
 * still unknown (the owner checks the computer first). Nothing runs here.
 */
export async function addOwnerInput(
  db: D1Database,
  ownerId: string,
  taskId: string,
  expectedRevision: number,
  text: string,
  now: number,
): Promise<OwnerTransition> {
  await expireLeases(db, ownerId, now);
  const row = await db
    .prepare('SELECT status, revision, reconciliation_required FROM tasks WHERE id = ?1 AND owner_id = ?2')
    .bind(taskId, ownerId)
    .first<{ status: string; revision: number; reconciliation_required: number }>();
  if (!row) return { ok: false, reason: 'not_found' };
  if (!['queued', 'waiting_device', 'needs_input'].includes(row.status))
    return { ok: false, reason: 'state' };
  if (row.reconciliation_required === 1) return { ok: false, reason: 'reconcile' };
  if (row.revision !== expectedRevision) return { ok: false, reason: 'conflict' };
  const where = 'id = ?1 AND owner_id = ?2';
  const ok = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks WHERE ${where} AND revision = ?3 AND reconciliation_required = 0
                 AND status IN ('queued', 'waiting_device', 'needs_input'))`,
      taskId,
      ownerId,
      expectedRevision,
    ),
    db
      .prepare(
        `UPDATE tasks SET owner_input = ?3, owner_input_at = ?4, plan_revision = plan_revision + 1,
                          revision = revision + 1, updated_at = ?4, event_seq = event_seq + 1
          WHERE ${where}`,
      )
      .bind(taskId, ownerId, text, now),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'task.owner_input', json_object('chars', ?3), ?4 FROM tasks WHERE ${where}`,
      )
      .bind(taskId, ownerId, [...text].length, now),
  ]);
  if (!ok.ok) return { ok: false, reason: 'conflict' };
  return { ok: true, status: row.status, revision: expectedRevision + 1 };
}
