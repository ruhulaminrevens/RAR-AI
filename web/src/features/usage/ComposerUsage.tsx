import { useEffect, useState } from 'react';
import { useSession } from '../../app/session';
import { useI18n } from '../../lib/i18n';
import { resetsIn } from './todayUsage';
import { UsageRing } from './UsageRing';
import { useTodayUsage } from './useTodayUsage';
import styles from './usage.module.css';

/**
 * T160: "আজ ৩০% · ৫ঘ ২০মি পরে নতুন" under the composer, beside the model and memory chips: today's
 * used share of the free answers and when the daily count starts again. Same numbers and colours
 * as the account ring; the full sentence is the tooltip and is read by screen readers.
 */
export function ComposerUsage() {
  const { t, formatNumber } = useI18n();
  const session = useSession();
  const state = useTodayUsage(session.state.kind === 'ready');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNow(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  if (!state) return null;
  const { hours, minutes } = resetsIn(now);
  const time = t('usage.hm', { h: formatNumber(hours), m: formatNumber(minutes) });
  const label = `${t('usage.ringLabel', {
    used: formatNumber(state.used),
    limit: formatNumber(state.limit),
    left: formatNumber(state.left),
  })} ${t('usage.resetsLabel', { time })}`;
  return (
    <span className={styles.composer}>
      <span aria-hidden="true" className={styles.composerShown}>
        <UsageRing
          state={state}
          label={label}
          size={14}
          percent={t('usage.today', { percent: `${formatNumber(state.usedPercent)}%` })}
        />
        <span className={styles.resets}>· {t('usage.resetsIn', { time })}</span>
      </span>
      <span className="visually-hidden">{label}</span>
    </span>
  );
}
