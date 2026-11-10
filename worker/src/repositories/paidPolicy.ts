/**
 * Paid policy, paid usage buckets and confirmation records (docs/05_Schema.md
 * revision6, T85). Every statement carries the owner predicate. The budget and
 * daily-cap guards themselves live in the acceptance batches in turns.ts so that
 * a reservation and the turn insert commit together.
 */
import type {
  ApprovedPaidModelDto,
  PaidMode,
  PaidProviderId,
  PaidUsageDto,
} from '../../../shared/contracts/admin';
import { ApiError } from '../errors';
import { DEFAULT_PROVIDER_CAPS, paidPeriods, parseProviderCaps } from '../services/paid/pricing';

export interface PaidPolicy {
  exists: boolean;
  mode: PaidMode;
  monthlyBudget: number;
  dailyCap: number;
  approved: ApprovedPaidModelDto[];
  /** Monthly cap per model family, micro-USD (T87b). */
  providerCaps: Record<string, number>;
  updatedAt: number | null;
  revision: number;
}

interface Row {
  mode: PaidMode;
  monthly_budget_micro_usd: number;
  daily_paid_call_cap: number;
  approved_models_json: string;
  provider_caps_json: string;
  updated_at: number;
  revision: number;
}

const COLUMNS =
  'mode, monthly_budget_micro_usd, daily_paid_call_cap, approved_models_json, provider_caps_json, updated_at, revision';

function fromRow(row: Row): PaidPolicy {
  return {
    exists: true,
    mode: row.mode,
    monthlyBudget: row.monthly_budget_micro_usd,
    dailyCap: row.daily_paid_call_cap,
    approved: parseApproved(row.approved_models_json),
    providerCaps: parseProviderCaps(row.provider_caps_json),
    updatedAt: row.updated_at,
    revision: row.revision,
  };
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

function isEntry(v: unknown): v is ApprovedPaidModelDto {
  if (typeof v !== 'object' || v === null) return false;
  const e = v as Record<string, unknown>;
  return (
    e.provider_id === 'openrouter' &&
    typeof e.model_id === 'string' &&
    Number.isSafeInteger(e.prompt_price) &&
    Number.isSafeInteger(e.completion_price) &&
    Number.isSafeInteger(e.approved_at)
  );
}

/** Stored JSON is re-validated on read; a malformed entry is dropped (never trusted). */
function parseApproved(json: string): ApprovedPaidModelDto[] {
  try {
    const list: unknown = JSON.parse(json);
    if (!Array.isArray(list)) return [];
    return list.filter(isEntry).map((e) => ({
      provider_id: e.provider_id,
      model_id: e.model_id,
      prompt_price: e.prompt_price,
      completion_price: e.completion_price,
      approved_at: e.approved_at,
    }));
  } catch {
    return [];
  }
}

const DEFAULT_POLICY: PaidPolicy = {
  exists: false,
  mode: 'off',
  monthlyBudget: 0,
  dailyCap: 0,
  approved: [],
  providerCaps: { ...DEFAULT_PROVIDER_CAPS },
  updatedAt: null,
  revision: 0,
};

export function readPaidPolicy(db: D1Database, ownerId: string): Promise<PaidPolicy> {
  return guarded(async () => {
    const row = await db
      .prepare(`SELECT ${COLUMNS} FROM paid_policy WHERE owner_id = ?1`)
      .bind(ownerId)
      .first<Row>();
    if (!row) return { ...DEFAULT_POLICY, providerCaps: { ...DEFAULT_PROVIDER_CAPS } };
    return fromRow(row);
  });
}

export interface PolicyWrite {
  mode: PaidMode;
  monthlyBudget: number;
  dailyCap: number;
  approved: ApprovedPaidModelDto[];
  providerCaps: Record<string, number>;
}

/** Create (no row, expected revision 0) or compare-and-set update; revision + 1 either way. */
export function writePaidPolicy(
  db: D1Database,
  ownerId: string,
  next: PolicyWrite,
  expectedRevision: number,
  exists: boolean,
  now: number,
): Promise<PaidPolicy> {
  return guarded(async () => {
    const json = JSON.stringify(next.approved);
    const caps = JSON.stringify(next.providerCaps);
    const row = exists
      ? await db
          .prepare(
            `UPDATE paid_policy
                SET mode = ?2, monthly_budget_micro_usd = ?3, daily_paid_call_cap = ?4,
                    approved_models_json = ?5, updated_at = max(updated_at, ?6), revision = revision + 1,
                    provider_caps_json = ?8
              WHERE owner_id = ?1 AND revision = ?7
              RETURNING ${COLUMNS}`,
          )
          .bind(ownerId, next.mode, next.monthlyBudget, next.dailyCap, json, now, expectedRevision, caps)
          .first<Row>()
      : await db
          .prepare(
            `INSERT INTO paid_policy (owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap,
                                      approved_models_json, updated_at, revision, provider_caps_json)
             SELECT ?1, ?2, ?3, ?4, ?5, ?6, 1, ?8 WHERE ?7 = 0
             ON CONFLICT (owner_id) DO NOTHING
             RETURNING ${COLUMNS}`,
          )
          .bind(ownerId, next.mode, next.monthlyBudget, next.dailyCap, json, now, expectedRevision, caps)
          .first<Row>();
    if (!row) throw new ApiError('REVISION_CONFLICT');
    return fromRow(row);
  });
}

/** This month's and today's paid buckets (UTC). */
export function readPaidUsage(db: D1Database, ownerId: string, now: number): Promise<PaidUsageDto> {
  return guarded(async () => {
    const periods = paidPeriods(now);
    const [bucketRes, familyRes] = await db.batch([
      db
        .prepare(
          `SELECT period, reserved_micro_usd, recorded_micro_usd, calls FROM paid_usage_buckets
            WHERE owner_id = ?1 AND period IN (?2, ?3)`,
        )
        .bind(ownerId, periods.month, periods.day),
      db
        .prepare(
          `SELECT family, reserved_micro_usd, recorded_micro_usd, calls FROM paid_family_usage
            WHERE owner_id = ?1 AND period = ?2 ORDER BY family`,
        )
        .bind(ownerId, periods.month),
    ]);
    const results = (bucketRes?.results ?? []) as {
      period: string;
      reserved_micro_usd: number;
      recorded_micro_usd: number;
      calls: number;
    }[];
    const families = (familyRes?.results ?? []) as {
      family: string;
      reserved_micro_usd: number;
      recorded_micro_usd: number;
      calls: number;
    }[];
    const month = results.find((r) => r.period === periods.month);
    const day = results.find((r) => r.period === periods.day);
    return {
      month: periods.month,
      month_committed_micro_usd: month?.reserved_micro_usd ?? 0,
      month_recorded_micro_usd: month?.recorded_micro_usd ?? 0,
      month_calls: month?.calls ?? 0,
      day: periods.day,
      day_calls: day?.calls ?? 0,
      day_committed_micro_usd: day?.reserved_micro_usd ?? 0,
      families: families.map((f) => ({
        family: f.family,
        committed_micro_usd: f.reserved_micro_usd,
        recorded_micro_usd: f.recorded_micro_usd,
        calls: f.calls,
      })),
    };
  });
}

/** Records an issued confirmation (hash only) and purges at most 50 expired rows. */
export function recordConfirmation(
  db: D1Database,
  ownerId: string,
  hash: string,
  requestId: string,
  expiresAt: number,
  now: number,
): Promise<void> {
  return guarded(async () => {
    await db.batch([
      db
        .prepare(
          `DELETE FROM paid_confirmations WHERE rowid IN (
             SELECT rowid FROM paid_confirmations WHERE owner_id = ?1 AND expires_at <= ?2 LIMIT 50)`,
        )
        .bind(ownerId, now),
      db
        .prepare(
          `INSERT INTO paid_confirmations (token_hash, owner_id, request_id, expires_at)
           VALUES (?1, ?2, ?3, ?4)`,
        )
        .bind(hash, ownerId, requestId, expiresAt),
    ]);
  });
}

export function hasProviderKey(
  db: D1Database,
  ownerId: string,
  providerId: PaidProviderId,
): Promise<boolean> {
  return guarded(async () => {
    const row = await db
      .prepare('SELECT 1 AS ok FROM provider_keys WHERE owner_id = ?1 AND provider_id = ?2')
      .bind(ownerId, providerId)
      .first();
    return row !== null;
  });
}
