/**
 * Read-only single-batch D1 telemetry aggregator for the ASI Command Center (T168).
 *
 * Security & isolation invariants:
 * - Zero D1 writes; runs as one consistent snapshotRead(db, [...]) batch.
 * - Every per-user table (decision_memory, tasks, task_steps/approvals, devices,
 *   knowledge_notes, memories) binds WHERE owner_id = ?1.
 * - Never selects devices.credential_hash, raw manifest text, decision question/feedback text,
 *   or memory/note content bodies.
 * - Global/account-wide tables (children/child_usage/child_spend, model_catalog, model_evaluations)
 *   are reachable only behind the router's ownerOnly guard (/api/v1/admin/*).
 */
import {
  classifyDeviceConnectivity,
  EVAL_P95_THRESHOLD_MS,
  type ChildTelemetryItem,
  type CommandCenterCatalogProvider,
  type CommandCenterTelemetry,
  type DecisionHotspot,
  type LatestEvalSummary,
} from '../../../shared/commandCenter/summary';
import { CHILDREN } from '../../../shared/contracts/children';
import {
  DECISION_DOMAINS,
  MAX_DECISIONS,
  type DecisionDomain,
  type DecisionOutcome,
} from '../../../shared/decision/workspace';
import { LIMITS } from '../../../shared/limits';
import type { TaskClass } from '../../../shared/router/evals';
import { utcMonthStart } from '../services/childAi';
import { CATALOG_MAX_AGE_MS } from '../services/providers/catalogPolicy';
import { utcDayStart } from '../services/quota';
import { snapshotRead } from './db';

interface DecisionRow {
  domain: string | null;
  status: string | null;
  outcome: string;
}

interface TaskStatusRow {
  status: string;
  cnt: number;
  recon_cnt: number;
}

interface WaitingApprovalsRow {
  waiting_approvals: number;
}

interface DeviceRow {
  status: string;
  last_seen_at: number | null;
  local_stop: number;
  has_pending: number;
}

interface ChildRow {
  id: string;
  enabled: number;
  daily_limit: number;
  used: number;
}

interface ChildSpendRow {
  reserved_micro_usd: number;
}

interface KnowledgeRow {
  total: number;
  shared: number;
  total_chars: number;
}

interface MemoryRow {
  profiles: number;
  note_count: number;
  total_chars: number;
}

interface ModelCatalogRow {
  catalog_total: number;
  quarantined: number;
  stale_count: number;
}

interface ModelEvalAggRow {
  eval_runs: number;
  eval_failures_total: number;
  eval_provider_errors_total: number;
  slow_p95_count: number;
  max_p95_ms: number | null;
}

interface LatestEvalRow {
  provider_id: string;
  model_id: string;
  task_class: string;
  score: number;
  failures: number;
  provider_errors: number;
  p95_ms: number | null;
  run_at: number;
}

const VALID_DOMAINS = new Set<string>(DECISION_DOMAINS);
const VALID_PROVIDERS = new Set<string>(['openai', 'anthropic', 'gemini', 'deepseek', 'openrouter', 'groq']);

function normalizeDomain(raw: string | null): DecisionDomain {
  if (raw !== null && VALID_DOMAINS.has(raw)) return raw as DecisionDomain;
  return 'unknown';
}

function normalizeOutcome(raw: string): DecisionOutcome {
  if (raw === 'helpful' || raw === 'not_helpful' || raw === 'uncertain') return raw;
  return 'pending';
}

function normalizeProvider(raw: string): CommandCenterCatalogProvider {
  if (VALID_PROVIDERS.has(raw)) return raw as CommandCenterCatalogProvider;
  return 'openrouter';
}

function normalizeTaskClass(raw: string): TaskClass {
  return raw === 'technical' ? 'technical' : 'bangla_general';
}

function num(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0;
}

function nullableNum(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export async function readCommandCenterTelemetry(
  db: D1Database,
  ownerId: string,
  now: number,
): Promise<CommandCenterTelemetry> {
  const dayStart = utcDayStart(now);
  const monthStart = utcMonthStart(now);

  const results = await snapshotRead(db, [
    // 0: decision_memory (owner-scoped; no question/option/feedback text selected)
    db
      .prepare(
        `SELECT json_extract(draft_json, '$.domain') AS domain,
                json_extract(result_json, '$.status') AS status,
                outcome
           FROM decision_memory
          WHERE owner_id = ?1
          ORDER BY updated_at DESC, id
          LIMIT ?2`,
      )
      .bind(ownerId, MAX_DECISIONS),

    // 1: tasks grouped by status (owner-scoped)
    db
      .prepare(
        `SELECT status,
                COUNT(*) AS cnt,
                COALESCE(SUM(CASE WHEN reconciliation_required = 1 THEN 1 ELSE 0 END), 0) AS recon_cnt
           FROM tasks
          WHERE owner_id = ?1
          GROUP BY status`,
      )
      .bind(ownerId),

    // 2: waiting approvals on current plan revision (owner-scoped via tasks join)
    db
      .prepare(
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
      )
      .bind(ownerId, now),

    // 3: devices (owner-scoped; NEVER selects credential_hash or raw manifest JSON)
    db
      .prepare(
        `SELECT status,
                last_seen_at,
                local_stop,
                CASE WHEN pending_manifest_json IS NOT NULL THEN 1 ELSE 0 END AS has_pending
           FROM devices
          WHERE owner_id = ?1`,
      )
      .bind(ownerId),

    // 4: children + today's usage (account-wide, owner-only endpoint)
    db
      .prepare(
        `SELECT c.id, c.enabled, c.daily_limit, COALESCE(u.attempts, 0) AS used
           FROM children c
           LEFT JOIN child_usage u ON u.child_id = c.id AND u.day = ?1`,
      )
      .bind(dayStart),

    // 5: child monthly reserved spend (account-wide, owner-only endpoint)
    db
      .prepare(
        `SELECT reserved_micro_usd
           FROM child_spend
          WHERE month = ?1`,
      )
      .bind(monthStart),

    // 6: knowledge_notes aggregate (owner-scoped; no title/body text selected)
    db
      .prepare(
        `SELECT COUNT(*) AS total,
                COALESCE(SUM(shared), 0) AS shared,
                COALESCE(SUM(length(title) + length(body)), 0) AS total_chars
           FROM knowledge_notes
          WHERE owner_id = ?1`,
      )
      .bind(ownerId),

    // 7: memories aggregate (owner-scoped; no memory text selected)
    db
      .prepare(
        `SELECT COALESCE(SUM(CASE WHEN kind = 'profile' THEN 1 ELSE 0 END), 0) AS profiles,
                COALESCE(SUM(CASE WHEN kind = 'note' THEN 1 ELSE 0 END), 0) AS note_count,
                COALESCE(SUM(length(text)), 0) AS total_chars
           FROM memories
          WHERE owner_id = ?1`,
      )
      .bind(ownerId),

    // 8: model_catalog aggregate (account-wide, owner-only endpoint)
    db
      .prepare(
        `SELECT COUNT(*) AS catalog_total,
                COALESCE(SUM(CASE WHEN quarantined_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS quarantined,
                COALESCE(SUM(CASE WHEN checked_at > ?1 OR (?1 - checked_at) > ?2 THEN 1 ELSE 0 END), 0) AS stale_count
           FROM model_catalog`,
      )
      .bind(now, CATALOG_MAX_AGE_MS),

    // 9: model_evaluations aggregate (account-wide, owner-only endpoint)
    db
      .prepare(
        `SELECT COUNT(*) AS eval_runs,
                COALESCE(SUM(failures), 0) AS eval_failures_total,
                COALESCE(SUM(provider_errors), 0) AS eval_provider_errors_total,
                COALESCE(SUM(CASE WHEN p95_ms IS NOT NULL AND p95_ms > ?1 THEN 1 ELSE 0 END), 0) AS slow_p95_count,
                MAX(p95_ms) AS max_p95_ms
           FROM model_evaluations`,
      )
      .bind(EVAL_P95_THRESHOLD_MS),

    // 10: latest 20 model_evaluations summaries
    db.prepare(
      `SELECT provider_id, model_id, task_class, score, failures, provider_errors, p95_ms, run_at
         FROM model_evaluations
        ORDER BY run_at DESC, id DESC
        LIMIT 20`,
    ),
  ]);

  // 0: Decisions
  const decisionRows = (results[0]?.results ?? []) as DecisionRow[];
  const hotspotMap = new Map<DecisionDomain, DecisionHotspot>();
  let reviewRequired = 0;
  let selectedAdvisory = 0;
  let pending = 0;
  let helpful = 0;
  let notHelpful = 0;
  let uncertain = 0;

  for (const row of decisionRows) {
    const domain = normalizeDomain(row.domain);
    const outcome = normalizeOutcome(row.outcome);
    const isReview = row.status === 'REVIEW_REQUIRED';

    if (isReview) reviewRequired += 1;
    else if (row.status === 'SELECTED_ADVISORY') selectedAdvisory += 1;

    if (outcome === 'helpful') helpful += 1;
    else if (outcome === 'not_helpful') notHelpful += 1;
    else if (outcome === 'uncertain') uncertain += 1;
    else pending += 1;

    let entry = hotspotMap.get(domain);
    if (!entry) {
      entry = {
        domain,
        count: 0,
        review_required: 0,
        not_helpful: 0,
        uncertain: 0,
        helpful: 0,
        pending: 0,
      };
      hotspotMap.set(domain, entry);
    }
    entry.count += 1;
    if (isReview) entry.review_required += 1;
    entry[outcome] += 1;
  }

  const hotspots = [...hotspotMap.values()].sort(
    (a, b) =>
      b.not_helpful - a.not_helpful ||
      b.review_required - a.review_required ||
      b.count - a.count ||
      a.domain.localeCompare(b.domain),
  );

  // 1 & 2: Tasks + waiting approvals
  const taskRows = (results[1]?.results ?? []) as TaskStatusRow[];
  const taskCounts: Record<string, number> = {};
  let tasksTotal = 0;
  let reconciliationRequired = 0;
  for (const row of taskRows) {
    const count = num(row.cnt);
    taskCounts[row.status] = (taskCounts[row.status] ?? 0) + count;
    tasksTotal += count;
    reconciliationRequired += num(row.recon_cnt);
  }
  const queued = taskCounts['queued'] ?? 0;
  const waitingDevice = taskCounts['waiting_device'] ?? 0;
  const running = taskCounts['running'] ?? 0;
  const needsInput = taskCounts['needs_input'] ?? 0;
  const pausedBudget = taskCounts['paused_budget'] ?? 0;
  const cancelling = taskCounts['cancelling'] ?? 0;
  const completed = taskCounts['completed'] ?? 0;
  const failed = taskCounts['failed'] ?? 0;
  const cancelled = taskCounts['cancelled'] ?? 0;
  const activeTasks = queued + waitingDevice + running + needsInput + pausedBudget + cancelling;

  const waitingRow = results[2]?.results[0] as WaitingApprovalsRow | undefined;
  const waitingApprovals = num(waitingRow?.waiting_approvals);

  // 3: Devices
  const deviceRows = (results[3]?.results ?? []) as DeviceRow[];
  let activeDevices = 0;
  let revokedDevices = 0;
  let online = 0;
  let stale = 0;
  let offline = 0;
  let localStopActive = 0;
  let pendingManifest = 0;

  for (const row of deviceRows) {
    if (row.status === 'active') {
      activeDevices += 1;
      const conn = classifyDeviceConnectivity(row.last_seen_at, now);
      if (conn === 'online') online += 1;
      else if (conn === 'stale') stale += 1;
      else offline += 1;

      if (row.local_stop === 1) localStopActive += 1;
      if (row.has_pending === 1) pendingManifest += 1;
    } else {
      revokedDevices += 1;
    }
  }

  // 4 & 5: Children + usage + monthly spend
  const childRows = (results[4]?.results ?? []) as ChildRow[];
  const childById = new Map(childRows.map((r) => [r.id, r]));
  const childItems: ChildTelemetryItem[] = CHILDREN.map(({ id, name }) => {
    const row = childById.get(id);
    return {
      id,
      name,
      enabled: row?.enabled === 1,
      daily_limit: row ? num(row.daily_limit) : LIMITS.childDailyDefault,
      used_today: row ? num(row.used) : 0,
    };
  });
  const enabledChildren = childItems.filter((c) => c.enabled).length;
  const childrenUsedToday = childItems.reduce((acc, c) => acc + c.used_today, 0);
  const childrenDailyLimitTotal = childItems.reduce((acc, c) => acc + (c.enabled ? c.daily_limit : 0), 0);
  const spendRow = results[5]?.results[0] as ChildSpendRow | undefined;
  const monthlyReservedMicroUsd = num(spendRow?.reserved_micro_usd);

  // 6: Knowledge notes
  const knowledgeRow = results[6]?.results[0] as KnowledgeRow | undefined;

  // 7: Memories
  const memoryRow = results[7]?.results[0] as MemoryRow | undefined;

  // 8: Model catalog
  const catalogRow = results[8]?.results[0] as ModelCatalogRow | undefined;

  // 9 & 10: Model evaluations
  const evalAggRow = results[9]?.results[0] as ModelEvalAggRow | undefined;
  const latestEvalRows = (results[10]?.results ?? []) as LatestEvalRow[];
  const latestEvals: LatestEvalSummary[] = latestEvalRows.map((row) => ({
    provider_id: normalizeProvider(row.provider_id),
    model_id: row.model_id,
    task_class: normalizeTaskClass(row.task_class),
    score: num(row.score),
    failures: num(row.failures),
    provider_errors: num(row.provider_errors),
    p95_ms: nullableNum(row.p95_ms),
    run_at: num(row.run_at),
  }));

  return {
    generated_at: now,
    decisions: {
      total: decisionRows.length,
      review_required: reviewRequired,
      selected_advisory: selectedAdvisory,
      pending,
      helpful,
      not_helpful: notHelpful,
      uncertain,
      hotspots,
    },
    tasks: {
      total: tasksTotal,
      active: activeTasks,
      queued,
      waiting_device: waitingDevice,
      running,
      needs_input: needsInput,
      paused_budget: pausedBudget,
      cancelling,
      completed,
      failed,
      cancelled,
      reconciliation_required: reconciliationRequired,
      waiting_approvals: waitingApprovals,
    },
    devices: {
      total: deviceRows.length,
      active: activeDevices,
      revoked: revokedDevices,
      online,
      stale,
      offline,
      local_stop_active: localStopActive,
      pending_manifest: pendingManifest,
    },
    children: {
      total: childItems.length,
      enabled: enabledChildren,
      used_today: childrenUsedToday,
      daily_limit_total: childrenDailyLimitTotal,
      monthly_reserved_micro_usd: monthlyReservedMicroUsd,
      items: childItems,
    },
    knowledge: {
      total: num(knowledgeRow?.total),
      shared: num(knowledgeRow?.shared),
      total_chars: num(knowledgeRow?.total_chars),
    },
    memories: {
      has_profile: num(memoryRow?.profiles) > 0,
      note_count: num(memoryRow?.note_count),
      total_chars: num(memoryRow?.total_chars),
    },
    models: {
      catalog_total: num(catalogRow?.catalog_total),
      quarantined: num(catalogRow?.quarantined),
      stale_count: num(catalogRow?.stale_count),
      eval_runs: num(evalAggRow?.eval_runs),
      eval_failures_total: num(evalAggRow?.eval_failures_total),
      eval_provider_errors_total: num(evalAggRow?.eval_provider_errors_total),
      slow_p95_count: num(evalAggRow?.slow_p95_count),
      max_p95_ms: nullableNum(evalAggRow?.max_p95_ms),
      latest_evals: latestEvals,
    },
  };
}
