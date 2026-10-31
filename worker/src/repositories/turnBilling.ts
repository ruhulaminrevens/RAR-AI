/** Maps the revision6 billing columns of a turn row to the optional Turn.billing field. */
import type { TurnBilling } from '../../../shared/contracts/conversations';

export const BILLING_COLUMNS = 'billing_mode, estimate_micro_usd, actual_micro_usd';

export interface BillingRow {
  billing_mode?: string | null;
  estimate_micro_usd?: number | null;
  actual_micro_usd?: number | null;
}

export function billingOf(row: BillingRow): { billing?: TurnBilling } {
  if (row.billing_mode !== 'paid') return {};
  return {
    billing: {
      mode: 'paid',
      estimate_micro_usd: row.estimate_micro_usd ?? 0,
      actual_micro_usd: row.actual_micro_usd ?? null,
    },
  };
}
