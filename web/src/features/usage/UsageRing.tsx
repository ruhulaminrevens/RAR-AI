import type { UsageRingState } from './todayUsage';
import styles from './usage.module.css';

/**
 * T160: decorative ring whose coloured arc is today's used share (success, then warning, then
 * danger as little is left) and the used share as text. The exact numbers are the tooltip and,
 * for the account row, its accessible description: colour is never the only signal.
 */
export function UsageRing({
  state,
  label,
  percent,
  size = 20,
}: {
  state: UsageRingState;
  label: string;
  percent: string;
  size?: number;
}) {
  return (
    <span className={styles.ring} data-tone={state.tone} title={label}>
      <svg viewBox="0 0 20 20" width={size} height={size} aria-hidden="true" focusable="false">
        <circle className={styles.track} cx="10" cy="10" r="8" pathLength={100} />
        {state.usedPercent > 0 ? (
          <circle
            className={styles.arc}
            cx="10"
            cy="10"
            r="8"
            pathLength={100}
            strokeDasharray={`${state.usedPercent} 100`}
            transform="rotate(-90 10 10)"
          />
        ) : null}
      </svg>
      <span className={styles.percent}>{percent}</span>
    </span>
  );
}
