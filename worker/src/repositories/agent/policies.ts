import { AGENT_LIMITS } from '../../../../shared/limits';
import { abortUnless, guardedBatch } from './guard';
import { VALID_APPROVAL_CONDITION, consumeApproval } from './tasks';

/**
 * Device policy, manifest review, approvals and step permits (T31; docs/04_TRD.md ADR06).
 * Every write is a guarded batch; a policy or manifest change bumps device_policies.revision,
 * which invalidates all older approvals and action hashes at once.
 */

export interface PolicyBundle {
  device_id: string;
  device_status: 'active' | 'revoked';
  device_revision: number;
  manifest_json: string;
  pending_manifest_json: string | null;
  local_policy_revision: number;
  local_stop: number;
  policy_revision: number;
  policy_local_revision: number;
  rules_json: string;
  policy_updated_at: number;
}

export async function readPolicyBundle(
  db: D1Database,
  ownerId: string,
  deviceId: string,
): Promise<PolicyBundle | null> {
  return db
    .prepare(
      `SELECT d.id AS device_id, d.status AS device_status, d.revision AS device_revision, d.manifest_json,
              d.pending_manifest_json, d.local_policy_revision, d.local_stop,
              p.revision AS policy_revision, p.local_revision AS policy_local_revision, p.rules_json,
              p.updated_at AS policy_updated_at
         FROM devices d JOIN device_policies p ON p.device_id = d.id AND p.owner_id = d.owner_id
        WHERE d.id = ?1 AND d.owner_id = ?2`,
    )
    .bind(deviceId, ownerId)
    .first<PolicyBundle>();
}

/** task.policy_changed event for every unfinished task of the device, same batch. */
function policyChangedEvents(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  now: number,
): D1PreparedStatement[] {
  const unfinished =
    "device_id = ?1 AND owner_id = ?2 AND status NOT IN ('completed', 'failed', 'cancelled')";
  return [
    db.prepare(`UPDATE tasks SET event_seq = event_seq + 1 WHERE ${unfinished}`).bind(deviceId, ownerId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'task.policy_changed', '{}', ?3 FROM tasks WHERE ${unfinished}`,
      )
      .bind(deviceId, ownerId, now),
  ];
}

/** Owner PATCH: compare-and-set on the policy revision of an active device. */
export async function updatePolicy(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  expectedRevision: number,
  rulesJson: string,
  now: number,
): Promise<boolean> {
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM device_policies p JOIN devices d ON d.id = p.device_id
                WHERE p.device_id = ?1 AND p.owner_id = ?2 AND p.revision = ?3 AND d.status = 'active')`,
      deviceId,
      ownerId,
      expectedRevision,
    ),
    db
      .prepare(
        `UPDATE device_policies
            SET rules_json = ?3, revision = revision + 1, updated_at = ?4,
                local_revision = (SELECT local_policy_revision FROM devices WHERE id = ?1)
          WHERE device_id = ?1 AND owner_id = ?2`,
      )
      .bind(deviceId, ownerId, rulesJson, now),
    ...policyChangedEvents(db, ownerId, deviceId, now),
  ]);
  return outcome.ok;
}

/** Heartbeat with a different manifest: keep it for review; the reviewed one stays in force. */
export function storePendingManifest(
  db: D1Database,
  deviceId: string,
  manifestJson: string,
): D1PreparedStatement {
  return db
    .prepare("UPDATE devices SET pending_manifest_json = ?2 WHERE id = ?1 AND status = 'active'")
    .bind(deviceId, manifestJson);
}

/**
 * Owner accepts the pending manifest (bound to its exact text) and the narrowed policy in
 * one batch; both revisions increase.
 */
export async function acceptPendingManifest(
  db: D1Database,
  ownerId: string,
  deviceId: string,
  expectedDeviceRevision: number,
  pendingManifestJson: string,
  narrowedRulesJson: string,
  now: number,
): Promise<boolean> {
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM devices WHERE id = ?1 AND owner_id = ?2 AND revision = ?3 AND status = 'active'
                 AND pending_manifest_json = ?4)`,
      deviceId,
      ownerId,
      expectedDeviceRevision,
      pendingManifestJson,
    ),
    db
      .prepare(
        `UPDATE devices SET manifest_json = pending_manifest_json, pending_manifest_json = NULL, revision = revision + 1
          WHERE id = ?1 AND owner_id = ?2`,
      )
      .bind(deviceId, ownerId),
    db
      .prepare(
        `UPDATE device_policies SET rules_json = ?3, revision = revision + 1, updated_at = ?4,
                local_revision = (SELECT local_policy_revision FROM devices WHERE id = ?1)
          WHERE device_id = ?1 AND owner_id = ?2`,
      )
      .bind(deviceId, ownerId, narrowedRulesJson, now),
    ...policyChangedEvents(db, ownerId, deviceId, now),
  ]);
  return outcome.ok;
}

export interface ApprovalInput {
  ownerId: string;
  taskId: string;
  stepId: string;
  actionHash: string;
  planRevision: number;
  policyRevision: number;
  decision: 'approved' | 'rejected';
  now: number;
}

export type ApprovalOutcome =
  { ok: true; approvalId: string; expiresAt: number; existing: boolean } | { ok: false };

/**
 * Owner decision on one exact action. The task must be the owner's and unfinished, the step
 * must be a not-yet-started step of the current plan with this action hash, and the policy
 * revision must be the device's current one. A repeated identical approval returns the
 * still-valid grant instead of creating a second one.
 */
export async function decideApproval(db: D1Database, a: ApprovalInput): Promise<ApprovalOutcome> {
  const existing = await db
    .prepare(
      `SELECT a.id, a.expires_at FROM approvals a JOIN tasks t ON t.id = a.task_id
        WHERE a.task_id = ?1 AND a.step_id = ?2 AND a.action_hash = ?3 AND t.owner_id = ?4 AND a.decision = ?5
          AND a.consumed_at IS NULL AND a.expires_at >= ?6 AND a.plan_revision = ?7 AND a.policy_revision = ?8
        ORDER BY a.created_at DESC LIMIT 1`,
    )
    .bind(a.taskId, a.stepId, a.actionHash, a.ownerId, a.decision, a.now, a.planRevision, a.policyRevision)
    .first<{ id: string; expires_at: number }>();
  if (existing && a.decision === 'approved')
    return { ok: true, approvalId: existing.id, expiresAt: existing.expires_at, existing: true };

  const id = crypto.randomUUID();
  const expiresAt = a.now + AGENT_LIMITS.approvalTtlMs;
  const outcome = await guardedBatch(db, [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks t
                 JOIN task_steps s ON s.task_id = t.id AND s.plan_revision = t.plan_revision
                 JOIN device_policies p ON p.device_id = t.device_id
                WHERE t.id = ?1 AND t.owner_id = ?2 AND t.plan_revision = ?3
                  AND t.status NOT IN ('completed', 'failed', 'cancelled')
                  AND s.id = ?4 AND s.action_hash = ?5 AND s.status = 'proposed' AND p.revision = ?6)`,
      a.taskId,
      a.ownerId,
      a.planRevision,
      a.stepId,
      a.actionHash,
      a.policyRevision,
    ),
    db
      .prepare(
        `INSERT INTO approvals (id, task_id, step_id, device_id, action_hash, plan_revision, policy_revision, decision,
                                created_at, expires_at)
         SELECT ?1, t.id, ?3, t.device_id, ?4, ?5, ?6, ?7, ?8, ?9 FROM tasks t WHERE t.id = ?2`,
      )
      .bind(
        id,
        a.taskId,
        a.stepId,
        a.actionHash,
        a.planRevision,
        a.policyRevision,
        a.decision,
        a.now,
        expiresAt,
      ),
    db
      .prepare('UPDATE tasks SET event_seq = event_seq + 1 WHERE id = ?1 AND owner_id = ?2')
      .bind(a.taskId, a.ownerId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'approval.decided', json_object('step_id', ?3, 'decision', ?4), ?5
           FROM tasks WHERE id = ?1 AND owner_id = ?2`,
      )
      .bind(a.taskId, a.ownerId, a.stepId, a.decision, a.now),
  ]);
  return outcome.ok ? { ok: true, approvalId: id, expiresAt, existing: false } : { ok: false };
}

export interface PermitInput {
  ownerId: string;
  deviceId: string;
  taskId: string;
  stepId: string;
  attemptId: string;
  fence: number;
  actionHash: string;
  policyRevision: number;
  useApproval: boolean;
  permitExpiresAt: number;
  now: number;
}

/**
 * One atomic permit: the guard re-checks the claim (running, fence, unexpired lease, no
 * reconciliation pending), the device (active, not locally stopped, current policy), the
 * step (current plan, exact hash, still proposed), the tool-attempt budget and, when needed,
 * a valid approval; then it consumes that approval, records the authorized attempt, marks
 * the step permitted and counts the attempt.
 */
export async function grantPermit(db: D1Database, p: PermitInput): Promise<boolean> {
  const statements: D1PreparedStatement[] = [
    abortUnless(
      db,
      `EXISTS (SELECT 1 FROM tasks t
                 JOIN devices d ON d.id = t.device_id
                 JOIN device_policies pol ON pol.device_id = t.device_id
                 JOIN task_steps s ON s.task_id = t.id AND s.plan_revision = t.plan_revision
                WHERE t.id = ?1 AND t.owner_id = ?2 AND t.device_id = ?3 AND t.status = 'running'
                  AND t.fence = ?4 AND t.lease_expires_at > ?5 AND t.reconciliation_required = 0
                  AND t.tool_attempts < ${AGENT_LIMITS.maxToolAttemptsPerTask}
                  AND t.active_ms + (?5 - COALESCE(t.active_interval_started_at, ?5)) < ${AGENT_LIMITS.maxActiveMsPerTask}
                  AND d.status = 'active' AND d.local_stop = 0 AND pol.revision = ?6
                  AND s.id = ?7 AND s.action_hash = ?8 AND s.status = 'proposed')
       AND NOT EXISTS (SELECT 1 FROM step_attempts WHERE id = ?9)`,
      p.taskId,
      p.ownerId,
      p.deviceId,
      p.fence,
      p.now,
      p.policyRevision,
      p.stepId,
      p.actionHash,
      p.attemptId,
    ),
  ];
  if (p.useApproval) {
    statements.push(
      abortUnless(db, VALID_APPROVAL_CONDITION, p.taskId, p.stepId, p.actionHash, p.ownerId, p.now),
      consumeApproval(db, p.ownerId, p.taskId, p.stepId, p.actionHash, p.now),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO step_attempts (id, task_id, step_id, fence, action_hash, permit_expires_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)`,
      )
      .bind(p.attemptId, p.taskId, p.stepId, p.fence, p.actionHash, p.permitExpiresAt, p.now),
    db
      .prepare("UPDATE task_steps SET status = 'permitted', updated_at = ?3 WHERE id = ?1 AND task_id = ?2")
      .bind(p.stepId, p.taskId, p.now),
    db
      .prepare('UPDATE tasks SET tool_attempts = tool_attempts + 1, updated_at = ?2 WHERE id = ?1')
      .bind(p.taskId, p.now),
    db.prepare('UPDATE tasks SET event_seq = event_seq + 1 WHERE id = ?1').bind(p.taskId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, 'step.permitted', json_object('step_id', ?2, 'approval', ?3), ?4 FROM tasks WHERE id = ?1`,
      )
      .bind(p.taskId, p.stepId, p.useApproval ? 1 : 0, p.now),
  );
  return (await guardedBatch(db, statements)).ok;
}
