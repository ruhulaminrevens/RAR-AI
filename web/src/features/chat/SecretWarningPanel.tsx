import { useEffect, useId, useRef } from 'react';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { useI18n } from '../../lib/i18n';
import { canConfirm, type SecretWarningState } from './secretWarning';
import controls from '../../components/controls.module.css';
import styles from './chat.module.css';

interface Props {
  state: SecretWarningState;
  /** Replace every finding in the draft and attachment texts with a label; the person reviews and sends. */
  onMask: () => void;
  /** Close and put the caret in the message to change it by hand. */
  onEdit: () => void;
  /** Close and keep the draft exactly as it is. */
  onCancel: () => void;
  /** Only offered for Confirm-tier findings ("this is not a secret — send"). */
  onConfirm?: () => void;
  /** True while the confirmed send is being prepared. */
  busy?: boolean;
}

/**
 * Inline panel above the message (UI spec "Secret warning panel", T128b). Announced as an alert,
 * names only kinds and counts (never the value), focuses Mask, and never offers a confirmation for
 * API keys, tokens or private keys. Reuses the alert tokens; no new colours or spacing.
 */
export function SecretWarning({ state, onMask, onEdit, onCancel, onConfirm, busy = false }: Props) {
  const { t, formatNumber } = useI18n();
  const headingId = useId();
  const bodyId = useId();
  const maskRef = useRef<HTMLButtonElement>(null);
  const block = !onConfirm || state.tier === 'block';
  const confirmable = onConfirm && canConfirm(state);

  useEffect(() => {
    maskRef.current?.focus();
  }, [state]);

  return (
    <div
      className={`${controls.alert} ${controls[block ? 'alert-danger' : 'alert-warning']} ${styles.secretWarning}`}
      role="alert"
      aria-labelledby={headingId}
      aria-describedby={bodyId}
      data-testid="secret-warning"
      onKeyDown={(event) => {
        if (event.key === 'Escape') {
          event.preventDefault();
          onCancel();
        }
      }}
    >
      <span className={controls.alertIcon}>
        <Icon name={block ? 'danger' : 'warning'} />
      </span>
      <div className={controls.alertBody}>
        <p id={headingId} className={controls.alertHeading}>
          {t(!onConfirm ? 'memory.secretHeading' : block ? 'secret.blockHeading' : 'secret.confirmHeading')}
        </p>
        <div id={bodyId}>
          <p className={styles.secretText}>
            {t(!onConfirm ? 'error.MEMORY_SECRET' : block ? 'secret.blockBody' : 'secret.confirmBody')}
          </p>
          <ul className={styles.secretList} aria-label={t('secret.foundLabel')}>
            {state.findings.map((f) => (
              <li key={f.kind}>
                {t('secret.finding', { kind: t(`secret.kind.${f.kind}`), count: formatNumber(f.count) })}
              </li>
            ))}
          </ul>
        </div>
        <div className={controls.actions}>
          <Button ref={maskRef} variant="primary" onClick={onMask} disabled={busy}>
            {t('secret.mask')}
          </Button>
          <Button onClick={onEdit} disabled={busy}>
            {t('secret.edit')}
          </Button>
          {confirmable ? (
            <Button onClick={onConfirm} loading={busy} disabled={busy}>
              {t('secret.notSecret')}
            </Button>
          ) : null}
          <Button onClick={onCancel} disabled={busy}>
            {t('action.cancel')}
          </Button>
        </div>
      </div>
    </div>
  );
}
