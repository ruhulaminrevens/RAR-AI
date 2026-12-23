import type { ReactNode } from 'react';
import { useI18n } from '../lib/i18n';
import { Button } from './Button';
import { Icon } from './Icon';
import styles from './controls.module.css';

export type AlertTone = 'info' | 'success' | 'warning' | 'danger';

interface InlineAlertProps {
  tone: AlertTone;
  heading: string;
  children?: ReactNode;
  /** Safe request ID only (never JWT, SQL, key or stack trace). */
  requestId?: string;
  action?: { label: string; onClick: () => void };
  /** Omit for critical errors that must not be dismissed (e.g. auth). */
  onDismiss?: () => void;
}

/** Persistent alert: icon + text (never color alone), recovery action and safe reference. */
export function InlineAlert({ tone, heading, children, requestId, action, onDismiss }: InlineAlertProps) {
  const { t } = useI18n();
  return (
    <div
      className={`${styles.alert} ${styles[`alert-${tone}`]}`}
      role={tone === 'danger' ? 'alert' : 'status'}
    >
      <span className={styles.alertIcon}>
        <Icon name={tone} />
      </span>
      <div className={styles.alertBody}>
        <p className={styles.alertHeading}>{heading}</p>
        {children ? <div>{children}</div> : null}
        {requestId ? <p className={styles.reference}>{t('status.requestId', { id: requestId })}</p> : null}
        {action ? (
          <div className={styles.actions}>
            <Button variant="secondary" onClick={action.onClick}>
              {action.label}
            </Button>
          </div>
        ) : null}
      </div>
      {onDismiss ? (
        <Button iconOnly className={styles.alertClose} aria-label={t('action.dismiss')} onClick={onDismiss}>
          <Icon name="close" size={16} />
        </Button>
      ) : null}
    </div>
  );
}
