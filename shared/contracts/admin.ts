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
}

export interface PaidPolicyDto {
  mode: PaidMode;
  monthly_budget_micro_usd: number;
  daily_paid_call_cap: number;
  approved_models: ApprovedPaidModelDto[];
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
