/**
 * Restart recovery (T39; docs/04_TRD.md "Durable execution", 02_AppFlow.md F08–F12). Before
 * a restarted companion claims new work it settles every journaled attempt whose final
 * receipt the server has not acknowledged: the local source states what the journal and
 * the disk prove (never by running anything again), and the receipt goes to the step
 * result route under the attempt's own fence. The server records it while the claim is
 * live, or as reconciliation evidence after the task stopped (needs_input, or cancelled
 * without acknowledgement); exact evidence can clear the reconciliation, an ambiguous
 * effect stays for the owner. A definitive refusal (a newer claim, the owner already
 * checked, an invalid receipt) is acknowledged too, so nothing is resent forever; a network
 * failure keeps the attempt for the next start. No Node import.
 */
import { DeviceApiError, type DeviceApi } from './api';
import type { JournalEntry } from './journal-types';
import type { ExecOutcome } from './loop';

export interface RecoverySource {
  pending(): JournalEntry[];
  /** What the journal proves; null when nothing can be proven (left for the owner). */
  reconcile(entry: JournalEntry): ExecOutcome | null;
  acknowledge(entry: JournalEntry): void;
}

export interface RecoveryItem {
  task_id: string;
  step_id: string;
  attempt_id: string;
  state?: ExecOutcome['state'];
  outcome: 'recorded' | 'reconciled' | 'replayed' | 'refused' | 'kept' | 'unprovable';
  code?: string;
  reconciliation_required?: boolean;
}

/** Codes that are final for this attempt: resending the same receipt cannot change them. */
const FINAL_REFUSALS = new Set([
  'STALE_FENCE',
  'NOT_FOUND',
  'IDEMPOTENCY_CONFLICT',
  'VALIDATION',
  'UNSUPPORTED_TOOL',
  'BUDGET_EXHAUSTED',
]);

export async function recoverPending(
  source: RecoverySource,
  api: DeviceApi,
): Promise<{ items: RecoveryItem[]; revoked: boolean }> {
  const items: RecoveryItem[] = [];
  for (const entry of source.pending()) {
    const base = { task_id: entry.taskId, step_id: entry.stepId, attempt_id: entry.attemptId };
    const out = source.reconcile(entry);
    if (!out) {
      items.push({ ...base, outcome: 'unprovable' });
      continue;
    }
    try {
      const res = await api.result(entry.taskId, entry.stepId, {
        fence: entry.fence,
        attempt_id: entry.attemptId,
        state: out.state,
        receipt: out.receipt,
      });
      source.acknowledge(entry);
      items.push({
        ...base,
        state: out.state,
        outcome: res.replayed ? 'replayed' : res.reconciled ? 'reconciled' : 'recorded',
        reconciliation_required: res.reconciliation_required,
      });
    } catch (err) {
      if (err instanceof DeviceApiError && err.code === 'DEVICE_REVOKED') {
        items.push({ ...base, state: out.state, outcome: 'kept', code: err.code });
        return { items, revoked: true };
      }
      if (err instanceof DeviceApiError && FINAL_REFUSALS.has(err.code)) {
        source.acknowledge(entry);
        items.push({ ...base, state: out.state, outcome: 'refused', code: err.code });
      } else {
        items.push({
          ...base,
          state: out.state,
          outcome: 'kept',
          code: err instanceof DeviceApiError ? err.code : 'NETWORK',
        });
      }
    }
  }
  return { items, revoked: false };
}
