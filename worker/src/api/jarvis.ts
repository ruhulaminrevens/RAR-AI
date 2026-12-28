import { sha256Hex } from '../../../shared/crypto';
import {
  dailyBriefDedupPayload,
  parseDhakaDateParam,
  synthesizeDailyBrief,
  type DailyBriefResponse,
  type DailyBriefTelemetry,
} from '../../../shared/jarvis/dailyBrief';
import { ApiError } from '../errors';
import { json } from '../http';
import { snapshotRead } from '../repositories/db';
import {
  BANGLA_MONTHS,
  BANGLA_MONTHS_LATIN,
  BANGLA_WEEKDAYS,
  banglaDateOf,
  banglaNumber,
} from '../services/banglaDate';
import { utcDayStart } from '../services/quota';
import type { RouteHandler } from './router';

const ENGLISH_WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

/**
 * GET /api/v1/admin/jarvis/daily-brief?date=YYYY-MM-DD (T171):
 * Owner-only, on-demand Asia/Dhaka daily brief from real owner-scoped D1 telemetry.
 * Zero D1 writes, zero AI calls, auto_send=false, deterministic SHA-256 dedup_key.
 */
export const getJarvisDailyBrief: RouteHandler = async ({ request, env, ownerId, now }) => {
  const ts = now();
  const url = new URL(request.url);
  const parsed = parseDhakaDateParam(url.searchParams.get('date'), ts);
  if (!parsed) throw new ApiError('VALIDATION');

  const utcDay = utcDayStart(parsed.start_ms);

  const results = await snapshotRead(env.DB, [
    // 0: owner-scoped decision_memory counts (no raw question/feedback text)
    env.DB.prepare(
      `SELECT
           COALESCE(SUM(CASE WHEN json_extract(result_json, '$.status') = 'REVIEW_REQUIRED' THEN 1 ELSE 0 END), 0) AS review_required,
           COALESCE(SUM(CASE WHEN outcome = 'pending' THEN 1 ELSE 0 END), 0) AS pending_outcome,
           COALESCE(SUM(CASE WHEN created_at >= ?2 AND created_at < ?3 THEN 1 ELSE 0 END), 0) AS logged_today
         FROM decision_memory
         WHERE owner_id = ?1`,
    ).bind(ownerId, parsed.start_ms, parsed.end_ms),

    // 1: owner-scoped tasks counts for business day & open reconciliation
    env.DB.prepare(
      `SELECT
           COALESCE(SUM(CASE WHEN reconciliation_required = 1 THEN 1 ELSE 0 END), 0) AS recon_required,
           COALESCE(SUM(CASE WHEN status = 'completed' AND updated_at >= ?2 AND updated_at < ?3 THEN 1 ELSE 0 END), 0) AS completed_today
         FROM tasks
         WHERE owner_id = ?1`,
    ).bind(ownerId, parsed.start_ms, parsed.end_ms),

    // 2: owner-scoped waiting approvals
    env.DB.prepare(
      `SELECT COUNT(*) AS waiting_approvals
           FROM task_steps s
           JOIN tasks t ON t.id = s.task_id AND s.plan_revision = t.plan_revision
          WHERE t.owner_id = ?1
            AND t.status IN ('running', 'needs_input', 'paused_budget')
            AND s.status = 'proposed'
            AND NOT EXISTS (
              SELECT 1 FROM approvals a
               WHERE a.task_id = t.id
                 AND a.step_id = s.id
                 AND a.action_hash = s.action_hash
                 AND (
                   (a.decision = 'approved' AND a.consumed_at IS NULL AND a.expires_at > ?2)
                   OR a.decision = 'rejected'
                 )
            )`,
    ).bind(ownerId, ts),

    // 3: owner-scoped devices (never selects credential_hash)
    env.DB.prepare(
      `SELECT
           COALESCE(SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END), 0) AS active_cnt,
           COALESCE(SUM(CASE WHEN status = 'active' AND local_stop = 1 THEN 1 ELSE 0 END), 0) AS local_stop_cnt,
           COALESCE(SUM(CASE WHEN status = 'active' AND pending_manifest_json IS NOT NULL THEN 1 ELSE 0 END), 0) AS pending_manifest_cnt
         FROM devices
         WHERE owner_id = ?1`,
    ).bind(ownerId),

    // 4: owner-scoped conversations active on this Asia/Dhaka business day (counts only)
    env.DB.prepare(
      `SELECT COUNT(*) AS active_today
           FROM conversations
          WHERE owner_id = ?1 AND updated_at >= ?2 AND updated_at < ?3`,
    ).bind(ownerId, parsed.start_ms, parsed.end_ms),

    // 5: owner-scoped memories updated on this Asia/Dhaka business day (counts only)
    env.DB.prepare(
      `SELECT COUNT(*) AS updated_today
           FROM memories
          WHERE owner_id = ?1 AND updated_at >= ?2 AND updated_at < ?3`,
    ).bind(ownerId, parsed.start_ms, parsed.end_ms),

    // 6: account-wide children + usage (owner-only route)
    env.DB.prepare(
      `SELECT
           COALESCE(SUM(CASE WHEN c.enabled = 1 THEN 1 ELSE 0 END), 0) AS enabled_cnt,
           COALESCE(SUM(COALESCE(u.attempts, 0)), 0) AS used_today
         FROM children c
         LEFT JOIN child_usage u ON u.child_id = c.id AND u.day = ?1`,
    ).bind(utcDay),
  ]);

  const decRow = results[0]?.results[0] as
    { review_required?: number; pending_outcome?: number; logged_today?: number } | undefined;
  const taskRow = results[1]?.results[0] as { recon_required?: number; completed_today?: number } | undefined;
  const waitRow = results[2]?.results[0] as { waiting_approvals?: number } | undefined;
  const devRow = results[3]?.results[0] as
    { active_cnt?: number; local_stop_cnt?: number; pending_manifest_cnt?: number } | undefined;
  const convRow = results[4]?.results[0] as { active_today?: number } | undefined;
  const memRow = results[5]?.results[0] as { updated_today?: number } | undefined;
  const childRow = results[6]?.results[0] as { enabled_cnt?: number; used_today?: number } | undefined;

  const weekdayIndex = new Date(Date.UTC(parsed.year, parsed.month - 1, parsed.day)).getUTCDay();
  const bd = banglaDateOf(parsed.year, parsed.month, parsed.day);
  const banglaDateBn = `${banglaNumber(bd.day)} ${BANGLA_MONTHS[bd.month - 1] ?? ''} ${banglaNumber(bd.year)}`;
  const banglaDateEn = `${bd.day} ${BANGLA_MONTHS_LATIN[bd.month - 1] ?? ''} ${bd.year}`;

  const telemetry: DailyBriefTelemetry = {
    date: parsed.date,
    bangla_date_bn: banglaDateBn,
    bangla_date_en: banglaDateEn,
    weekday_bn: BANGLA_WEEKDAYS[weekdayIndex] ?? '',
    weekday_en: ENGLISH_WEEKDAYS[weekdayIndex] ?? '',
    generated_at: ts,
    day_start_ms: parsed.start_ms,
    day_end_ms: parsed.end_ms,
    decisions_review_required: num(decRow?.review_required),
    decisions_pending_outcome: num(decRow?.pending_outcome),
    decisions_logged_today: num(decRow?.logged_today),
    tasks_waiting_approvals: num(waitRow?.waiting_approvals),
    tasks_reconciliation_required: num(taskRow?.recon_required),
    tasks_completed_today: num(taskRow?.completed_today),
    devices_active: num(devRow?.active_cnt),
    devices_local_stop: num(devRow?.local_stop_cnt),
    devices_pending_manifest: num(devRow?.pending_manifest_cnt),
    conversations_active_today: num(convRow?.active_today),
    memories_updated_today: num(memRow?.updated_today),
    children_enabled: num(childRow?.enabled_cnt),
    children_used_today: num(childRow?.used_today),
  };

  const core = synthesizeDailyBrief(telemetry);
  const dedupKey = await sha256Hex(dailyBriefDedupPayload(core));
  const response: DailyBriefResponse = { ...core, dedup_key: dedupKey };
  return json(response);
};
