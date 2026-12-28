import {
  buildCascadePlanPreview,
  collectCascadeRequestTexts,
  validateCascadePreviewRequest,
  type CascadeEnvironment,
} from '../../../shared/cascade/planner';
import { classifyDeviceConnectivity, EVAL_P95_THRESHOLD_MS } from '../../../shared/commandCenter/summary';
import { sha256Hex } from '../../../shared/crypto';
import { detectAll } from '../../../shared/router/secretGuard';
import { ApiError } from '../errors';
import { json } from '../http';
import { snapshotRead } from '../repositories/db';
import { CATALOG_MAX_AGE_MS } from '../services/providers/catalogPolicy';
import { readJsonBody, SMALL_JSON_MAX_BYTES } from './guards';
import type { RouteHandler } from './router';

interface DeviceRow {
  status: string;
  last_seen_at: number | null;
  local_stop: number;
}

interface CatalogRow {
  free_models_ready: number;
  quarantined_models: number;
  stale_models: number;
  p2_approved_models: number;
}

interface EvalRow {
  eval_failures_total: number;
  slow_p95_count: number;
}

interface PaidPolicyRow {
  mode: string;
  monthly_budget_micro_usd: number;
}

interface PaidUsageRow {
  reserved_micro_usd: number;
}

function utcMonthPeriod(now: number): string {
  const d = new Date(now);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `month:${y}-${m}`;
}

function num(v: unknown): number {
  return typeof v === 'number' && Number.isFinite(v) ? v : 0;
}

async function readCascadeEnvironment(
  db: D1Database,
  ownerId: string,
  now: number,
): Promise<CascadeEnvironment> {
  const period = utcMonthPeriod(now);
  const results = await snapshotRead(db, [
    // 0: owner-scoped devices (never selects credential_hash or raw manifest)
    db.prepare('SELECT status, last_seen_at, local_stop FROM devices WHERE owner_id = ?1').bind(ownerId),
    // 1: account-wide model_catalog readiness/quarantine/staleness/P2 retention
    db
      .prepare(
        `SELECT
           COALESCE(SUM(CASE
             WHEN quarantined_at IS NULL
              AND checked_at <= ?1 AND (?1 - checked_at) <= ?2
              AND prompt_price_micro_usd = 0 AND completion_price_micro_usd = 0
             THEN 1 ELSE 0 END), 0) AS free_models_ready,
           COALESCE(SUM(CASE WHEN quarantined_at IS NOT NULL THEN 1 ELSE 0 END), 0) AS quarantined_models,
           COALESCE(SUM(CASE WHEN checked_at > ?1 OR (?1 - checked_at) > ?2 THEN 1 ELSE 0 END), 0) AS stale_models,
           COALESCE(SUM(CASE
             WHEN quarantined_at IS NULL
              AND checked_at <= ?1 AND (?1 - checked_at) <= ?2
              AND retention_policy_json IS NOT NULL
             THEN 1 ELSE 0 END), 0) AS p2_approved_models
         FROM model_catalog`,
      )
      .bind(now, CATALOG_MAX_AGE_MS),
    // 2: account-wide model_evaluations health
    db
      .prepare(
        `SELECT
           COALESCE(SUM(failures + provider_errors), 0) AS eval_failures_total,
           COALESCE(SUM(CASE WHEN p95_ms IS NOT NULL AND p95_ms > ?1 THEN 1 ELSE 0 END), 0) AS slow_p95_count
         FROM model_evaluations`,
      )
      .bind(EVAL_P95_THRESHOLD_MS),
    // 3: owner-scoped paid_policy
    db.prepare('SELECT mode, monthly_budget_micro_usd FROM paid_policy WHERE owner_id = ?1').bind(ownerId),
    // 4: owner-scoped monthly paid usage bucket
    db
      .prepare('SELECT reserved_micro_usd FROM paid_usage_buckets WHERE owner_id = ?1 AND period = ?2')
      .bind(ownerId, period),
  ]);

  const devices = (results[0]?.results ?? []) as DeviceRow[];
  let onlineDevices = 0;
  let localStopDevices = 0;
  for (const d of devices) {
    if (d.status !== 'active') continue;
    if (d.local_stop === 1) localStopDevices += 1;
    if (classifyDeviceConnectivity(d.last_seen_at, now) === 'online') onlineDevices += 1;
  }

  const catalog = results[1]?.results[0] as CatalogRow | undefined;
  const evals = results[2]?.results[0] as EvalRow | undefined;
  const policy = results[3]?.results[0] as PaidPolicyRow | undefined;
  const usage = results[4]?.results[0] as PaidUsageRow | undefined;

  const rawMode = policy?.mode;
  const paidMode: 'off' | 'ask' | 'auto' = rawMode === 'ask' || rawMode === 'auto' ? rawMode : 'off';

  return {
    online_devices: onlineDevices,
    local_stop_devices: localStopDevices,
    free_models_ready: num(catalog?.free_models_ready),
    quarantined_models: num(catalog?.quarantined_models),
    stale_models: num(catalog?.stale_models),
    p2_approved_models: num(catalog?.p2_approved_models),
    eval_failures_total: num(evals?.eval_failures_total),
    slow_p95_count: num(evals?.slow_p95_count),
    paid_mode: paidMode,
    paid_monthly_cap_micro_usd: num(policy?.monthly_budget_micro_usd),
    paid_monthly_used_micro_usd: num(usage?.reserved_micro_usd),
  };
}

/**
 * POST /api/v1/admin/cascade-preview (T170):
 * Owner-only, same-origin, read-only L0–L4 cascade dry-run preview.
 * - P3 secret guard runs before D1 reads or planning (422 P3_BLOCKED).
 * - Single snapshotRead batch over owner-scoped D1 tables; zero D1 mutations, zero AI calls.
 */
export const postCascadePreview: RouteHandler = async ({ request, env, ownerId, now }) => {
  const raw = await readJsonBody(request, SMALL_JSON_MAX_BYTES);
  const input = validateCascadePreviewRequest(raw);
  if (!input) throw new ApiError('VALIDATION');

  const findings = detectAll(collectCascadeRequestTexts(input));
  if (findings.length > 0) {
    throw new ApiError('P3_BLOCKED');
  }

  const ts = now();
  const [cascadeEnv, inputSha] = await Promise.all([
    readCascadeEnvironment(env.DB, ownerId, ts),
    sha256Hex(JSON.stringify(input)),
  ]);

  return json(buildCascadePlanPreview(input, cascadeEnv, ts, inputSha));
};
