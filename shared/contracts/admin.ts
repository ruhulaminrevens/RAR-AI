/** Owner-only admin contracts (docs/04_TRD.md ADR10). Key material is never part of any response. */
export type PaidProviderId = 'openrouter';

export interface ProviderKeyDto {
  provider_id: PaidProviderId;
  /** Last four characters only, for recognition. */
  last4: string;
  created_at: number;
  updated_at: number;
  /** Provider-reported key limit in USD credits; null = no limit set (the panel warns). */
  limit_usd: number | null;
  limit_remaining_usd: number | null;
  limit_reset: string | null;
  checked_at: number;
  revision: number;
}

export interface ProviderKeyList {
  keys: ProviderKeyDto[];
  /** False when KEY_ENCRYPTION_KEY is missing or malformed: keys cannot be saved or used. */
  vault_ready: boolean;
}

/** Paid fallback policy (docs/04_TRD.md ADR10, R32). Amounts are integer micro-USD (1 USD = 1,000,000). */
export type PaidMode = 'off' | 'ask' | 'auto';

export interface ApprovedPaidModelDto {
  provider_id: PaidProviderId;
  model_id: string;
  /** Price seen at approval, micro-USD per million tokens; a higher current price blocks the model. */
  prompt_price: number;
  completion_price: number;
  approved_at: number;
}

/** Why paid answers cannot be sent right now (empty when ready). */
export type PaidBlocker = 'mode_off' | 'no_key' | 'vault' | 'no_model' | 'no_budget' | 'no_daily_cap';

export interface PaidUsageDto {
  /** 'month:YYYY-MM' (UTC). */
  month: string;
  /** Open worst-case reservations plus recorded costs; this is what the budget guard counts. */
  month_committed_micro_usd: number;
  /** Provider-reported costs, or the estimate when none was reported. Estimates, not invoices. */
  month_recorded_micro_usd: number;
  month_calls: number;
  /** 'day:YYYY-MM-DD' (UTC). */
  day: string;
  day_calls: number;
  day_committed_micro_usd: number;
  /** This month per model family (T87b): committed counts toward the family cap. */
  families: { family: string; committed_micro_usd: number; recorded_micro_usd: number; calls: number }[];
}

export interface PaidPolicyDto {
  mode: PaidMode;
  monthly_budget_micro_usd: number;
  daily_paid_call_cap: number;
  approved_models: ApprovedPaidModelDto[];
  /** Monthly cap per model family in micro-USD (T87b); a family without an entry is refused. */
  provider_caps: Record<string, number>;
  usage: PaidUsageDto;
  ready: boolean;
  blockers: PaidBlocker[];
  updated_at: number | null;
  revision: number;
}

/** PATCH /api/v1/admin/paid-policy: any subset plus expected_revision; approved_models is the full ordered list of IDs. */
export interface PaidPolicyPatch {
  mode?: PaidMode;
  monthly_budget_micro_usd?: number;
  daily_paid_call_cap?: number;
  approved_models?: string[];
  /** Full replacement map {family: micro-USD per month}, at most 10 families (T87b). */
  provider_caps?: Record<string, number>;
  expected_revision: number;
}

/** GET /api/v1/admin/paid-models: approvable paid models from the live OpenRouter registry (T86). */
export interface PaidModelDto {
  model_id: string;
  label: string;
  /** Current price, micro-USD per million tokens. */
  prompt_price: number;
  completion_price: number;
}

export interface PaidModelList {
  models: PaidModelDto[];
  checked_at: number;
}

/** Invited members (docs/04_TRD.md ADR11, R33/R34). Never carries conversation, memory or attachment content. */
export type MemberStatus = 'active' | 'suspended';

export interface MemberDto {
  id: string;
  /** The invited address, lowercase. The same address must be in the Cloudflare Access policy. */
  email: string;
  display_name: string;
  status: MemberStatus;
  daily_free_limit: number;
  /** Free attempts today (UTC), summed over providers: a count, never content. */
  used_today: number;
  /** True once the person has signed in and their Access identity is bound. */
  bound: boolean;
  last_active_at: number | null;
  created_at: number;
  revision: number;
}

export interface MemberPoolDto {
  /** Account free pool per UTC day (T90 makes it owner-adjustable). */
  daily_pool: number;
  /** Sum of all members' daily limits (suspended members keep their share). */
  assigned: number;
  /** pool − assigned: kept for the owner. */
  owner_reserve: number;
  max_members: number;
}

export interface MemberList {
  members: MemberDto[];
  pool: MemberPoolDto;
}

/** POST /api/v1/admin/members (client-generated id; a retry with the same body returns the same member). */
export interface MemberCreate {
  id: string;
  email: string;
  display_name: string;
  daily_free_limit: number;
}

/** PATCH /api/v1/admin/members/:id — any subset plus expected_revision. */
export interface MemberPatch {
  display_name?: string;
  status?: MemberStatus;
  daily_free_limit?: number;
  expected_revision: number;
}

/**
 * DELETE /api/v1/admin/members/:id. delete_data false keeps the record suspended
 * (access stays blocked, data kept); true deletes the member and all of their rows.
 */
export interface MemberDelete {
  expected_revision: number;
  delete_data: boolean;
}

/** Account-wide free pool and concurrency (docs/04_TRD.md ADR11, T90). Owner only. */
export interface AccountSettingsDto {
  /** Stored OpenRouter free answers per UTC day for everyone together. */
  free_daily_pool: number;
  /** The configured ceiling (DAILY_ATTEMPT_LIMIT, ≤ 45 without purchased credits); the pool never exceeds it. */
  pool_max: number;
  /** min(free_daily_pool, pool_max): what acceptance enforces. */
  effective_pool: number;
  /** Sum of all members' daily limits. */
  assigned: number;
  /** effective_pool − assigned: the owner's own OpenRouter answers per day. */
  owner_reserve: number;
  /** Live answers at once across everyone (1–3). */
  max_concurrent_generations: number;
  updated_at: number;
  revision: number;
}

/** PATCH /api/v1/admin/account-settings — any subset plus expected_revision. */
export interface AccountSettingsPatch {
  free_daily_pool?: number;
  max_concurrent_generations?: number;
  expected_revision: number;
}
