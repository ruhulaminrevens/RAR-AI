import { useEffect, useState } from 'react';
import type { UsageDto } from '../../../../shared/contracts/usage';
import { apiJson } from '../../lib/api';
import { todayFreeUsage, usageRingState, type UsageRingState } from './todayUsage';
import { USAGE_CHANGED } from './usageEvents';

/**
 * T160: one shared read of GET /api/v1/usage for the sidebar ring and the composer line. Read
 * when the first of them appears, when the tab becomes visible again and after each answer
 * (USAGE_CHANGED). A failed read keeps the last numbers (or none); it never shows an alert.
 */
let current: UsageRingState | null = null;
const listeners = new Set<(state: UsageRingState | null) => void>();
let busy = false;
let again = false;

function load(): void {
  if (document.visibilityState !== 'visible') return;
  if (busy) {
    again = true;
    return;
  }
  busy = true;
  apiJson<UsageDto>('/api/v1/usage')
    .then(
      (usage) => {
        const { used, limit } = todayFreeUsage(usage);
        current = usageRingState(used, limit);
        for (const listener of listeners) listener(current);
      },
      () => undefined,
    )
    .finally(() => {
      busy = false;
      if (again) {
        again = false;
        load();
      }
    });
}

export function useTodayUsage(enabled: boolean): UsageRingState | null {
  const [state, setState] = useState(current);
  useEffect(() => {
    if (!enabled) return undefined;
    listeners.add(setState);
    if (listeners.size === 1) {
      window.addEventListener(USAGE_CHANGED, load);
      document.addEventListener('visibilitychange', load);
    }
    load();
    return () => {
      listeners.delete(setState);
      if (listeners.size === 0) {
        window.removeEventListener(USAGE_CHANGED, load);
        document.removeEventListener('visibilitychange', load);
      }
    };
  }, [enabled]);
  return enabled ? state : null;
}
