import { useEffect, useState } from 'react';
import type { UsageDto } from '../../../../shared/contracts/usage';
import { apiJson } from '../../lib/api';
import { todayFreeUsage, usageRingState, type UsageRingState } from './todayUsage';
import { USAGE_CHANGED } from './usageEvents';
import styles from './usage.module.css';

/**
 * T160: the ring beside the account row. Loaded lazily, and its strings live here rather than in
 * web/src/locales, so that the first download stays inside the N03 budget (as settings/text.ts).
 * The type makes a missing Bangla string a compile error.
 */
export const USAGE_EN = {
  label: 'Free answers today: {used} / {limit} used, {left} left (resets 06:00 Dhaka time)',
};
export const USAGE_BN: Record<keyof typeof USAGE_EN, string> = {
  label: 'আজ free উত্তর: {used} / {limit} ব্যবহার, বাকি {left} (সকাল ৬টায় নতুন হয়)',
};

/** The id of the hidden description; the account row points to it while the ring is shown. */
export const ACCOUNT_USAGE_ID = 'account-usage';

const R = 8;

/**
 * Reads GET /api/v1/usage when the app opens, when the tab becomes visible again and after each
 * answer (USAGE_CHANGED). A failed read keeps the last numbers (or shows nothing), never an alert.
 * The coloured arc is what is left today; the exact numbers are the tooltip and the description.
 */
export default function AccountUsage({
  bangla,
  formatNumber,
  onShown,
}: {
  /** Passed in rather than read from useI18n, so this chunk does not reshape the shared i18n chunk. */
  bangla: boolean;
  formatNumber: (n: number) => string;
  onShown: (shown: boolean) => void;
}) {
  const [state, setState] = useState<UsageRingState | null>(null);

  useEffect(() => {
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
  }, []);

  const shown = state !== null;
  useEffect(() => {
    onShown(shown);
    return () => onShown(false);
  }, [shown, onShown]);

  if (!state) return null;
  const label = (bangla ? USAGE_BN : USAGE_EN).label
    .replace('{used}', formatNumber(state.used))
    .replace('{limit}', formatNumber(state.limit))
    .replace('{left}', formatNumber(state.left));
  return (
    <>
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
        <span className={styles.percent}>{formatNumber(state.leftPercent)}%</span>
      </span>
      <span id={ACCOUNT_USAGE_ID} className="visually-hidden">
        {label}
      </span>
    </>
  );
}
