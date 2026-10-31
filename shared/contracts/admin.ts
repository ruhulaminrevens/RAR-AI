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
