import { AGENT_LIMITS } from '../../../../shared/limits';
import { abortUnless } from './guard';

/**
 * Task, event and approval primitives (T29; docs/05_Schema.md revision2). Owner routes pass
 * the verified owner_id; machine routes pass the owner_id and device_id derived from the
 * token hash. Child rows (steps, attempts, approvals, events, reports, model calls) are only
 * reached through a join on the owned task.
 */

export interface TaskRow {
  id: string;
  owner_id: string;
  device_id: string;
  request_id: string;
  request_hash: string;
  command: string;
  workspace_id: string;
  provider_id: 'openrouter' | 'gemini' | 'groq';
  model_id: string;
  scope_json: string;
  title: string;
  status: string;
  phase: string | null;
  revision: number;
  plan_revision: number;
  policy_revision: number;
  fence: number;
  lease_expires_at: number | null;
  model_attempts: number;
  tool_attempts: number;
  active_ms: number;
  reconciliation_required: number;
  error_code: string | null;
  event_seq: number;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  finished_at: number | null;
  /** T41b: the owner's latest added instruction (≤ 6,000 characters) and when it was given. */
  owner_input: string | null;
  owner_input_at: number | null;
}

export interface NewTask {
  id: string;
  ownerId: string;
  deviceId: string;
  requestId: string;
  requestHash: string;
  command: string;
  workspaceId: string;
  providerId: 'openrouter' | 'gemini' | 'groq';
  modelId: string;
  scopeJson: string;
  title: string;
  policyRevision: number;
  now: number;
  /** T33: 'waiting_device' when the computer is offline at creation; default 'queued'. */
  initialStatus?: 'queued' | 'waiting_device';
}

/**
 * Guard for task admission (bound: ?1 owner, ?2 device): the device is the user's and active,
 * fewer than 10 tasks wait (queued/waiting_device) and fewer than 50 are stored.
 */
export const TASK_ADMISSION_CONDITION = `
  EXISTS (SELECT 1 FROM devices WHERE id = ?2 AND owner_id = ?1 AND status = 'active')
  AND (SELECT count(*) FROM tasks WHERE owner_id = ?1 AND status IN ('queued', 'waiting_device'))
      < ${AGENT_LIMITS.maxQueuedTasksPerUser}
  AND (SELECT count(*) FROM tasks WHERE owner_id = ?1) < ${AGENT_LIMITS.maxStoredTasksPerUser}`;

/**
 * Admission batch: guard, insert the queued task, record event 1 (task.created). Run with
 * guardedBatch: a failed guard writes nothing; a duplicate request_id is a constraint error
 * for the idempotent-replay lookup.
 */
export function admitTaskStatements(db: D1Database, t: NewTask): D1PreparedStatement[] {
  return [
    abortUnless(db, TASK_ADMISSION_CONDITION, t.ownerId, t.deviceId),
    db
      .prepare(
        `INSERT INTO tasks (id, owner_id, device_id, request_id, request_hash, command, workspace_id, provider_id,
                            model_id, scope_json, title, policy_revision, created_at, updated_at, status)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?13, ?14)`,
      )
      .bind(
        t.id,
        t.ownerId,
        t.deviceId,
        t.requestId,
        t.requestHash,
        t.command,
        t.workspaceId,
        t.providerId,
        t.modelId,
        t.scopeJson,
        t.title,
        t.policyRevision,
        t.now,
        t.initialStatus ?? 'queued',
      ),
    ...appendEventStatements(db, t.ownerId, t.id, 'task.created', '{}', t.now),
  ];
}

/** Why an admission guard failed, read after the fact (for the error code only). */
export async function admissionBlocker(
  db: D1Database,
  ownerId: string,
  deviceId: string,
): Promise<'DEVICE_UNAVAILABLE' | 'QUEUE_FULL' | 'STORAGE_LIMIT' | null> {
  const row = await db
    .prepare(
      `SELECT EXISTS (SELECT 1 FROM devices WHERE id = ?2 AND owner_id = ?1 AND status = 'active') AS device_ok,
              (SELECT count(*) FROM tasks WHERE owner_id = ?1 AND status IN ('queued', 'waiting_device')) AS waiting,
              (SELECT count(*) FROM tasks WHERE owner_id = ?1) AS stored`,
    )
    .bind(ownerId, deviceId)
    .first<{ device_ok: number; waiting: number; stored: number }>();
  if (!row || !row.device_ok) return 'DEVICE_UNAVAILABLE';
  if (row.stored >= AGENT_LIMITS.maxStoredTasksPerUser) return 'STORAGE_LIMIT';
  if (row.waiting >= AGENT_LIMITS.maxQueuedTasksPerUser) return 'QUEUE_FULL';
  return null;
}

/**
 * Allocates the next event sequence number and inserts the event in the same batch. Both
 * statements filter by owner, so another person's task ID writes nothing.
 */
export function appendEventStatements(
  db: D1Database,
  ownerId: string,
  taskId: string,
  kind: string,
  payloadJson: string,
  now: number,
): D1PreparedStatement[] {
  return [
    db
      .prepare('UPDATE tasks SET event_seq = event_seq + 1 WHERE id = ?1 AND owner_id = ?2')
      .bind(taskId, ownerId),
    db
      .prepare(
        `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
         SELECT id, event_seq, ?3, ?4, ?5 FROM tasks WHERE id = ?1 AND owner_id = ?2`,
      )
      .bind(taskId, ownerId, kind, payloadJson, now),
  ];
}

export async function readOwnedTask(
  db: D1Database,
  ownerId: string,
  taskId: string,
): Promise<TaskRow | null> {
  return db
    .prepare('SELECT * FROM tasks WHERE id = ?1 AND owner_id = ?2')
    .bind(taskId, ownerId)
    .first<TaskRow>();
}

export interface EventRow {
  seq: number;
  kind: string;
  payload_json: string;
  created_at: number;
}

export async function listOwnedEvents(
  db: D1Database,
  ownerId: string,
  taskId: string,
  afterSeq: number,
  limit: number,
): Promise<EventRow[]> {
  const res = await db
    .prepare(
      `SELECT e.seq, e.kind, e.payload_json, e.created_at
         FROM task_events e JOIN tasks t ON t.id = e.task_id
        WHERE e.task_id = ?1 AND t.owner_id = ?2 AND e.seq > ?3
        ORDER BY e.seq LIMIT ?4`,
    )
    .bind(taskId, ownerId, afterSeq, Math.min(Math.max(limit, 1), 100))
    .all<EventRow>();
  return res.results;
}

/**
 * Consumes one exact, unexpired, approved grant for this step. The grant must match the
 * task's current plan revision, its assigned device and that device's current policy
 * revision (T31: a policy change silently invalidates every older grant), and the task must
 * belong to `ownerId`. Exactly one concurrent caller wins (consumed_at IS NULL).
 */
export const VALID_APPROVAL_CONDITION = `
  EXISTS (SELECT 1 FROM approvals a JOIN tasks t ON t.id = a.task_id
           WHERE a.task_id = ?1 AND a.step_id = ?2 AND a.action_hash = ?3 AND t.owner_id = ?4
             AND a.decision = 'approved' AND a.consumed_at IS NULL AND a.expires_at >= ?5
             AND a.plan_revision = t.plan_revision AND a.device_id = t.device_id
             AND a.policy_revision = (SELECT p.revision FROM device_policies p WHERE p.device_id = t.device_id))`;

export function consumeApproval(
  db: D1Database,
  ownerId: string,
  taskId: string,
  stepId: string,
  actionHash: string,
  now: number,
): D1PreparedStatement {
  return db
    .prepare(
      `UPDATE approvals SET consumed_at = ?5
        WHERE id = (
          SELECT a.id FROM approvals a JOIN tasks t ON t.id = a.task_id
           WHERE a.task_id = ?1 AND a.step_id = ?2 AND a.action_hash = ?3 AND t.owner_id = ?4
             AND a.decision = 'approved' AND a.consumed_at IS NULL AND a.expires_at >= ?5
             AND a.plan_revision = t.plan_revision AND a.device_id = t.device_id
             AND a.policy_revision = (SELECT p.revision FROM device_policies p WHERE p.device_id = t.device_id)
           ORDER BY a.created_at, a.id LIMIT 1)
          AND consumed_at IS NULL`,
    )
    .bind(taskId, stepId, actionHash, ownerId, now);
}

/**
 * SQL predicate: the UUID bound at ?{n} is not yet used as a Chat turn request ID or an Agent
 * model-call ID (the two namespaces must stay disjoint; two UNIQUE indexes cannot enforce it).
 */
export function callIdUnused(param: number): string {
  return `NOT EXISTS (SELECT 1 FROM turns WHERE request_id = ?${param})
      AND NOT EXISTS (SELECT 1 FROM task_model_calls WHERE id = ?${param})`;
}
