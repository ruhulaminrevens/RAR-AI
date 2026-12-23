import { useEffect, useState } from 'react';
import { useI18n } from '../lib/i18n';
import type { MessageKey } from '../locales/en';
import {
  detectPlatform,
  onInstallState,
  promptInstall,
  type InstallPlatform,
  type InstallState,
} from '../lib/installPrompt';
import { Button } from './Button';
import styles from './InstallHelp.module.css';

export const INSTALL_STEPS: Record<InstallPlatform, { title: MessageKey; steps: MessageKey[] }> = {
  android: { title: 'install.android', steps: ['install.android.1', 'install.android.2'] },
  desktop: {
    title: 'install.desktop',
    steps: ['install.desktop.1', 'install.desktop.2', 'install.desktop.3'],
  },
  ios: { title: 'install.ios', steps: ['install.ios.1', 'install.ios.2', 'install.ios.3'] },
};

/** R07 / F06: install on phone, laptop and desktop without relying on the browser prompt. */
export function InstallHelp() {
  const { t } = useI18n();
  const [state, setState] = useState<InstallState>('manual');
  const [dismissed, setDismissed] = useState(false);
  const [platform] = useState<InstallPlatform>(() => detectPlatform());
  useEffect(() => onInstallState(setState), []);

  const order: InstallPlatform[] = [
    platform,
    ...(['android', 'desktop', 'ios'] as const).filter((p) => p !== platform),
  ];

  return (
    <section className={styles.install} aria-labelledby="install-heading">
      <h2 id="install-heading">{t('install.title')}</h2>
      <p>{t('install.lead')}</p>
      {state === 'installed' ? (
        <p role="status" className={styles.done}>
          {t('install.installed')}
        </p>
      ) : null}
      {state === 'available' ? (
        <div className={styles.action}>
          <Button
            variant="primary"
            onClick={() => {
              void promptInstall().then((accepted) => setDismissed(!accepted));
            }}
          >
            {t('install.button')}
          </Button>
        </div>
      ) : null}
      {dismissed && state !== 'installed' ? (
        <p role="status" className={styles.note}>
          {t('install.dismissed')}
        </p>
      ) : null}
      {order.map((p) => (
        <div key={p} className={styles.platform}>
          <h3>
            {t(INSTALL_STEPS[p].title)}
            {p === platform ? <span className={styles.here}>{t('install.thisDevice')}</span> : null}
          </h3>
          <ol>
            {INSTALL_STEPS[p].steps.map((key) => (
              <li key={key}>{t(key)}</li>
            ))}
          </ol>
        </div>
      ))}
      <p className={styles.note}>{t('install.notes')}</p>
    </section>
  );
}
