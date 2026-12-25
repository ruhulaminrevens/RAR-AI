import { useEffect, useState } from 'react';
import type { UsageDto } from '../../../../shared/contracts/usage';
import { apiJson } from '../../lib/api';
import { todayFreeUsage, USAGE_CHANGED, usageRingState, type UsageRingState } from './todayUsage';
import styles from './usage.module.css';

/**
 * T160: today's free usage for the signed-in person, read from GET /api/v1/usage when the app
 * opens, when the tab becomes visible again and after each answer (USAGE_CHANGED). A failed
 * read keeps the last numbers (or shows nothing); it never shows an alert.
 */
export function useTodayUsage(enabled: boolean): UsageRingState | null {
  const [state, setState] = useState<UsageRingState | null>(null);
  useEffect(() => {
    if (!enabled) {
      setState(null);
      return undefined;
    }
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      apiJson<UsageDto>('/api/v1/usage').then(
        (usage) => {
          if (!alive) return;
          const { used, limit } = todayFreeUsage(usage);
          setState(usageRingState(used, limit));
        },
        () => undefined,
      );
    };
    load();
    window.addEventListener(USAGE_CHANGED, load);
    document.addEventListener('visibilitychange', load);
    return () => {
      alive = false;
      window.removeEventListener(USAGE_CHANGED, load);
      document.removeEventListener('visibilitychange', load);
    };
  }, [enabled]);
  return state;
}

const R = 8;

/**
 * Decorative ring (the coloured arc is what is left today) and the share left as text. The
 * exact numbers are in the caller's label, used as the tooltip and as the row's description.
 */
export function UsageRing({
  state,
  label,
  percent,
}: {
  state: UsageRingState;
  label: string;
  percent: string;
}) {
  return (
    <span className={styles.ring} data-tone={state.tone} title={label}>
      <svg viewBox="0 0 20 20" width="20" height="20" aria-hidden="true" focusable="false">
        <circle className={styles.track} cx="10" cy="10" r={R} pathLength={100} />
        {state.leftPercent > 0 ? (
          <circle
            className={styles.arc}
            cx="10"
            cy="10"
            r={R}
            pathLength={100}
            strokeDasharray={`${state.leftPercent} 100`}
            transform="rotate(-90 10 10)"
          />
        ) : null}
      </svg>
      <span className={styles.percent}>{percent}</span>
    </span>
  );
}
