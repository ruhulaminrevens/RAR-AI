import { useEffect, useState } from 'react';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { useI18n } from '../lib/i18n';
import { applyUpdate, onUpdateAvailable } from '../lib/swUpdate';
import styles from './UpdatePopup.module.css';

/**
 * T149: a new version is announced in a small box at the bottom of the screen, above the chat's
 * text box (`raised`). Closing it changes nothing: the update is applied on request, or by itself
 * the next time the app is fully reopened. Settings > Check for update shows it again.
 */
export function UpdatePopup({ raised }: { raised: boolean }) {
  const { t } = useI18n();
  const [ready, setReady] = useState(false);
  useEffect(() => onUpdateAvailable((worker) => setReady(worker !== null)), []);
  return (
    <div className={styles.region} data-raised={raised || undefined} role="status">
      {ready ? (
        <div className={styles.popup}>
          <span className={styles.icon}>
            <Icon name="refresh" size={18} />
          </span>
          <p>
            <strong>{t('update.available')}</strong>
            <span>{t('update.note')}</span>
          </p>
          <Button variant="primary" onClick={applyUpdate}>
            {t('update.reload')}
          </Button>
          <Button iconOnly aria-label={t('update.later')} onClick={() => setReady(false)}>
            <Icon name="close" size={16} />
          </Button>
        </div>
      ) : null}
    </div>
  );
}
