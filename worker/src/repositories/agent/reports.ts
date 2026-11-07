import { buildTaskReport, type ReportInput, type TaskReportV1 } from '../../../../shared/agent/report';
import { AGENT_LIMITS } from '../../../../shared/limits';
import { abortUnless, guardedBatch } from './guard';

/**
 * Task reports (T40; 05_Schema.md task_reports — only the finalize service writes them).
 * finalizeTask closes a claimed task in one guarded batch: the report built from persisted
 * rows, the terminal status chosen by that report (never by the computer or a model), the
 * lease cleared and active time counted. ensureReport writes the same deterministic report
 * for a task that reached a terminal state another way (cancelled while queued, a cancel the
 * computer never acknowledged), so every final state has its report.
 */
interface TaskRowForReport {
  id: string;
  status: string;
  device_id: string;
  device_name: string;
  plan_revision: number;
  model_attempts: number;
  tool_attempts: number;
  active_ms: number;
  active_interval_started_at: number | null;
  started_at: number | null;
  finished_at: number | null;
  reconciliation_required: number;
}

export async function loadReportInput(
  db: D1Database,
  ownerId: string,
  taskId: string,
): Promise<{
  task: TaskRowForReport;
  steps: ReportInput['steps'];
  attempts: ReportInput['attempts'];
  receiptBytes: number;
} | null> {
  const [taskRes, stepsRes, attemptsRes] = await db.batch([
    db
      .prepare(
        `SELECT t.id, t.status, t.device_id, d.name AS device_name, t.plan_revision, t.model_attempts,
                t.tool_attempts, t.active_ms, t.active_interval_started_at, t.started_at, t.finished_at,
                t.reconciliation_required
           FROM tasks t JOIN devices d ON d.id = t.device_id WHERE t.id = ?1 AND t.owner_id = ?2`,
      )
      .bind(taskId, ownerId),
    db
      .prepare(
        `SELECT id, plan_revision, ordinal, tool_id, args_json, checks_json, status, error_code
           FROM task_steps WHERE task_id = ?1 ORDER BY plan_revision, ordinal`,
      )
      .bind(taskId),
    db
      .prepare(
        `SELECT id, step_id, state, receipt_json, length(CAST(receipt_json AS BLOB)) AS bytes
           FROM step_attempts WHERE task_id = ?1 ORDER BY created_at, rowid`,
      )
      .bind(taskId),
  ]);
  const task = taskRes?.results[0] as TaskRowForReport | undefined;
  if (!task) return null;
  const attempts = (attemptsRes?.results ?? []) as (ReportInput['attempts'][number] & {
    bytes: number | null;
  })[];
  return {
    task,
    steps: (stepsRes?.results ?? []) as ReportInput['steps'],
    attempts: attempts.map((a) => ({
      id: a.id,
      step_id: a.step_id,
      state: a.state,
      receipt_json: a.receipt_json,
    })),
    receiptBytes: attempts.reduce((n, a) => n + (a.bytes ?? 0), 0),
  };
}

export interface FinalizeInput {
  ownerId: string;
  deviceId: string;
  taskId: string;
  fence: number;
  expectedRevision: number;
  /** running -> completed/failed by the report; cancelling -> cancelled (the stop acknowledged). */
  fromStatus: 'running' | 'cancelling';
  report: TaskReportV1;
  taskStatus: 'completed' | 'failed' | 'cancelled';
  errorCode: string | null;
  evidenceBytes: number;
  now: number;
}

export async function finalizeTask(db: D1Database, f: FinalizeInput): Promise<boolean> {
  const counted = `min(${AGENT_LIMITS.maxActiveMsPerTask}, active_ms + max(0, ?2 - COALESCE(active_interval_started_at, ?2)))`;
  const reportJson = JSON.stringify(f.report);
  return (
    await guardedBatch(db, [
      abortUnless(
        db,
        `EXISTS (SELECT 1 FROM tasks WHERE id = ?1 AND owner_id = ?2 AND device_id = ?3 AND status = ?4
                   AND fence = ?5 AND revision = ?6 AND lease_expires_at > ?7)
         AND NOT EXISTS (SELECT 1 FROM step_attempts WHERE task_id = ?1 AND state IN ('authorized', 'started'))
         AND NOT EXISTS (SELECT 1 FROM task_reports WHERE task_id = ?1)
         AND (SELECT COALESCE(sum(length(CAST(receipt_json AS BLOB))), 0) FROM step_attempts WHERE task_id = ?1)
             + ?8 <= ${AGENT_LIMITS.reportMaxBytes}`,
        f.taskId,
        f.ownerId,
        f.deviceId,
        f.fromStatus,
        f.fence,
        f.expectedRevision,
        f.now,
        new TextEncoder().encode(reportJson).byteLength,
      ),
      db
        .prepare(
          `INSERT INTO task_reports (task_id, schema_version, outcome, report_json, evidence_bytes, created_at)
           VALUES (?1, 1, ?2, ?3, ?4, ?5)`,
        )
        .bind(f.taskId, f.report.outcome, reportJson, f.evidenceBytes, f.now),
      db
        .prepare(
          `UPDATE tasks SET status = ?3, phase = NULL, lease_expires_at = NULL, active_ms = ${counted},
                            active_interval_started_at = NULL, finished_at = ?2, error_code = ?4,
                            revision = revision + 1, updated_at = ?2, event_seq = event_seq + 1
            WHERE id = ?1`,
        )
        .bind(f.taskId, f.now, f.taskStatus, f.errorCode),
      db
        .prepare(
          `INSERT INTO task_events (task_id, seq, kind, payload_json, created_at)
           SELECT id, event_seq, 'task.' || ?2, json_object('outcome', ?3), ?4 FROM tasks WHERE id = ?1`,
        )
        .bind(f.taskId, f.taskStatus, f.report.outcome, f.now),
    ])
  ).ok;
}

const TERMINAL = new Set(['completed', 'failed', 'cancelled']);

/** The stored report, written now for a terminal task that has none yet. */
export async function ensureReport(
  db: D1Database,
  ownerId: string,
  taskId: string,
  now: number,
): Promise<{ report: TaskReportV1; created_at: number } | null> {
  const stored = await db
    .prepare(
      `SELECT r.report_json, r.created_at FROM task_reports r JOIN tasks t ON t.id = r.task_id
        WHERE r.task_id = ?1 AND t.owner_id = ?2`,
    )
    .bind(taskId, ownerId)
    .first<{ report_json: string; created_at: number }>();
  if (stored)
    return { report: JSON.parse(stored.report_json) as TaskReportV1, created_at: stored.created_at };
  const input = await loadReportInput(db, ownerId, taskId);
  if (!input || !TERMINAL.has(input.task.status)) return null;
  const built = buildTaskReport({
    task: input.task,
    device: { id: input.task.device_id, name: input.task.device_name },
    steps: input.steps,
    attempts: input.attempts,
    cancelled: input.task.status === 'cancelled',
    stoppedEarly: input.task.status === 'cancelled' ? null : 'NOT_FINALIZED',
    modelSummary: null,
    finishedAt: input.task.finished_at ?? now,
  });
  const report = built.report;
  // Reached its state another way: NOT_FINALIZED keeps it from ever reading completed.
  const json = JSON.stringify(report);
  const evidence = Math.min(
    AGENT_LIMITS.reportMaxBytes,
    input.receiptBytes + new TextEncoder().encode(json).byteLength,
  );
  await db
    .prepare(
      `INSERT INTO task_reports (task_id, schema_version, outcome, report_json, evidence_bytes, created_at)
       SELECT ?1, 1, ?2, ?3, ?4, ?5 WHERE NOT EXISTS (SELECT 1 FROM task_reports WHERE task_id = ?1)`,
    )
    .bind(taskId, report.outcome, json, evidence, now)
    .run();
  return ensureReportStored(db, ownerId, taskId);
}

async function ensureReportStored(db: D1Database, ownerId: string, taskId: string) {
  const row = await db
    .prepare(
      `SELECT r.report_json, r.created_at FROM task_reports r JOIN tasks t ON t.id = r.task_id
        WHERE r.task_id = ?1 AND t.owner_id = ?2`,
    )
    .bind(taskId, ownerId)
    .first<{ report_json: string; created_at: number }>();
  return row ? { report: JSON.parse(row.report_json) as TaskReportV1, created_at: row.created_at } : null;
}
