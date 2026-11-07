import { AGENT_LIMITS } from '../../../../shared/limits';
import { TASK_RECEIPTS_MAX_BYTES, type StepOutcome } from '../../../../shared/agent/receipts';
import { abortUnless, guardedBatch } from './guard';

/**
 * Step results (T38; docs/04_TRD.md machine protocol "steps/:step/result"). One guarded batch
 * records the receipt of an authorized attempt exactly once: the claim must still be live
 * under the same fence, the attempt must be this step's authorized attempt of the current
 * plan, and all receipts of the task together stay within the evidence budget. An unknown
 * outcome stops the task at once (needs_input, reconciliation required): nothing further is
 * authorized until the owner has reconciled it (T39).
 */
export interface StepResultInput {
  ownerId: string;
  deviceId: string;
  taskId: string;
  stepId: string;
  attemptId: string;
  fence: number;
  state: StepOutcome;
  receiptJson: string;
  receiptHash: string;
  errorCode: string | null;
  eventPayload: string;
  now: number;
}

export async function commitStepResult(db: D1Database, r: StepResultInput): Promise<boolean> {
  const counted = `min(${AGENT_LIMITS.maxActiveMsPerTask}, active_ms + max(0, ?2 - COALESCE(active_interval_started_at, ?2)))`;
  const statements: D1PreparedStatement[] = [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks t
                 JOIN task_steps s ON s.task_id = t.id AND s.plan_revision = t.plan_revision
                 JOIN step_attempts a ON a.task_id = t.id AND a.step_id = s.id
                WHERE t.id = ?1 AND t.owner_id = ?2 AND t.device_id = ?3
                  AND t.status IN ('running', 'cancelling') AND t.fence = ?4 AND t.lease_expires_at > ?5
                  AND s.id = ?6 AND s.status = 'permitted'
                  AND a.id = ?7 AND a.fence = ?4 AND a.state = 'authorized')
       AND (SELECT COALESCE(sum(length(CAST(receipt_json AS BLOB))), 0) FROM step_attempts WHERE task_id = ?1)
           + ?8 <= ${TASK_RECEIPTS_MAX_BYTES}`,
      r.taskId,
      r.ownerId,
      r.deviceId,
      r.fence,
      r.now,
      r.stepId,
      r.attemptId,
      new TextEncoder().encode(r.receiptJson).byteLength,
    ),
    db
      .prepare(
        `UPDATE step_attempts SET state = ?2, receipt_json = ?3, receipt_hash = ?4, finished_at = ?5
          WHERE id = ?1`,
      )
      .bind(r.attemptId, r.state, r.receiptJson, r.receiptHash, r.now),
    db
      .prepare(
        'UPDATE task_steps SET status = ?3, error_code = ?4, updated_at = ?5 WHERE id = ?1 AND task_id = ?2',
      )
      .bind(r.stepId, r.taskId, r.state, r.errorCode, r.now),
    db
      .prepare('UPDATE tasks SET event_seq = event_seq + 1, updated_at = ?2 WHERE id = ?1')
      .bind(r.taskId, r.now),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'step.result', ?2, ?3 FROM tasks WHERE id = ?1`,
      )
      .bind(r.taskId, r.eventPayload, r.now),
  ];
  if (r.state === 'unknown') {
    statements.push(
      db
        .prepare(
          `UPDATE tasks SET reconciliation_required = 1, revision = revision + 1, updated_at = ?2,
                            status = CASE status WHEN 'running' THEN 'needs_input' ELSE status END,
                            active_ms = CASE status WHEN 'running' THEN ${counted} ELSE active_ms END,
                            active_interval_started_at = CASE status WHEN 'running' THEN NULL ELSE active_interval_started_at END,
                            lease_expires_at = CASE status WHEN 'running' THEN NULL ELSE lease_expires_at END
            WHERE id = ?1`,
        )
        .bind(r.taskId, r.now),
      db.prepare('UPDATE tasks SET event_seq = event_seq + 1 WHERE id = ?1').bind(r.taskId),
      db
        .prepare(
          `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
           SELECT id, event_seq, 'task.outcome_unknown', json_object('step_id', ?2), ?3 FROM tasks WHERE id = ?1`,
        )
        .bind(r.taskId, r.stepId, r.now),
    );
  }
  return (await guardedBatch(db, statements)).ok;
}

/**
 * Late evidence for an interrupted attempt (T39; docs/04_TRD.md "Durable execution"): the
 * task stopped under reconciliation (needs_input, or cancelled after a cancel without
 * acknowledgement) and no newer claim exists (same fence), so the receipt of the attempt
 * that was in flight is recorded from the computer's journal. When the evidence is exact
 * (succeeded or proven not done) and no unresolved attempt remains, the reconciliation
 * clears by itself; an ambiguous effect (unknown) keeps it for the owner.
 */
export async function commitReconciliation(db: D1Database, r: StepResultInput): Promise<boolean> {
  const unresolved = `EXISTS (SELECT 1 FROM step_attempts
                               WHERE task_id = ?1 AND state IN ('authorized', 'started', 'unknown'))`;
  const statements: D1PreparedStatement[] = [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks t
                 JOIN task_steps s ON s.task_id = t.id AND s.plan_revision = t.plan_revision
                 JOIN step_attempts a ON a.task_id = t.id AND a.step_id = s.id
                WHERE t.id = ?1 AND t.owner_id = ?2 AND t.device_id = ?3
                  AND t.status IN ('needs_input', 'cancelled') AND t.reconciliation_required = 1 AND t.fence = ?4
                  AND s.id = ?5 AND s.status IN ('permitted', 'started')
                  AND a.id = ?6 AND a.fence = ?4 AND a.state IN ('authorized', 'started'))
       AND (SELECT COALESCE(sum(length(CAST(receipt_json AS BLOB))), 0) FROM step_attempts WHERE task_id = ?1)
           + ?7 <= ${TASK_RECEIPTS_MAX_BYTES}`,
      r.taskId,
      r.ownerId,
      r.deviceId,
      r.fence,
      r.stepId,
      r.attemptId,
      new TextEncoder().encode(r.receiptJson).byteLength,
    ),
    db
      .prepare(
        `UPDATE step_attempts SET state = ?2, receipt_json = ?3, receipt_hash = ?4, finished_at = ?5
          WHERE id = ?1`,
      )
      .bind(r.attemptId, r.state, r.receiptJson, r.receiptHash, r.now),
    db
      .prepare(
        'UPDATE task_steps SET status = ?3, error_code = ?4, updated_at = ?5 WHERE id = ?1 AND task_id = ?2',
      )
      .bind(r.stepId, r.taskId, r.state, r.errorCode, r.now),
    db
      .prepare(
        'UPDATE tasks SET event_seq = event_seq + 1, revision = revision + 1, updated_at = ?2 WHERE id = ?1',
      )
      .bind(r.taskId, r.now),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'step.reconciled', ?2, ?3 FROM tasks WHERE id = ?1`,
      )
      .bind(r.taskId, r.eventPayload, r.now),
    // Exact evidence for the last open attempt: nothing is left for the owner to check.
    db
      .prepare(
        `UPDATE tasks SET event_seq = event_seq + 1, reconciliation_required = 0
          WHERE id = ?1 AND reconciliation_required = 1 AND NOT ${unresolved}`,
      )
      .bind(r.taskId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'task.reconciled', json_object('by', 'evidence'), ?2 FROM tasks
          WHERE id = ?1 AND reconciliation_required = 0 AND NOT EXISTS
                (SELECT 1 FROM task_events e WHERE e.task_id = tasks.id AND e.seq = tasks.event_seq)`,
      )
      .bind(r.taskId, r.now),
  ];
  return (await guardedBatch(db, statements)).ok;
}
