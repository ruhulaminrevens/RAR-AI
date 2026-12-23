import { useEffect, useId, useState } from 'react';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { INSTALL_STEPS } from '../../components/InstallHelp';
import { Section } from '../../components/Page';
import { useI18n } from '../../lib/i18n';
import { detectPlatform, onInstallState, promptInstall, type InstallState } from '../../lib/installPrompt';
import { checkForUpdate } from '../../lib/swUpdate';
import { clearAndReload, offlineReady, sizeOf, storedBytes } from './deviceApp';
import { RELEASES } from './releases';
import styles from './settings.module.css';
import { useSettingsText } from './text';

/** T149: install the app on this device, or send its link to another one. */
export function InstallSection({ onToast }: { onToast: (message: string) => void }) {
  const { t } = useI18n();
  const text = useSettingsText();
  const [state, setState] = useState<InstallState>('manual');
  const [open, setOpen] = useState(false);
  const stepsId = useId();
  useEffect(() => onInstallState(setState), []);
  // The Help page has the install button and the steps for every kind of device.
  const link = `${window.location.origin}/help`;
  const guide = INSTALL_STEPS[detectPlatform()];

  return (
    <Section
      id="app-heading"
      icon="arrowDown"
      title={text.app}
      description={text.installHint}
      actions={
        state === 'installed' ? (
          <span className={styles.ready}>{text.installed}</span>
        ) : state === 'available' ? (
          <Button
            variant="primary"
            onClick={() => void promptInstall().then((accepted) => setOpen(!accepted))}
          >
            {t('install.button')}
          </Button>
        ) : (
          <Button aria-expanded={open} aria-controls={stepsId} onClick={() => setOpen((v) => !v)}>
            {text.steps}
          </Button>
        )
      }
    >
      <div id={stepsId} hidden={!open || state === 'installed'} className={styles.muted}>
        <p className={styles.strong}>{t(guide.title)}</p>
        <ol className={styles.list}>
          {guide.steps.map((key) => (
            <li key={key}>{t(key)}</li>
          ))}
        </ol>
      </div>
      <div className={styles.linkRow}>
        <div className={styles.grow}>
          <p className={styles.strong}>{text.link}</p>
          <a className={styles.link} href={link}>
            {link.replace(/^https?:\/\//, '')}
          </a>
        </div>
        <Button
          onClick={() =>
            void Promise.resolve()
              .then(() => navigator.clipboard.writeText(link))
              .then(
                () => onToast(text.copied),
                () => onToast(text.copyFailed),
              )
          }
        >
          {text.copy}
        </Button>
      </div>
      <p className={styles.muted}>{text.linkHint}</p>
    </Section>
  );
}

function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);
  return online;
}

/** T149: version, offline copy, connection and storage; check for update; clear the device's copy. */
export function AppInfoSection({ onToast }: { onToast: (message: string) => void }) {
  const { locale, formatNumber } = useI18n();
  const text = useSettingsText();
  const online = useOnline();
  const [offline, setOffline] = useState<boolean | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [checking, setChecking] = useState(false);
  const [news, setNews] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const newsId = useId();
  useEffect(() => {
    let live = true;
    void Promise.all([offlineReady(), storedBytes()]).then(([ready, used]) => {
      if (!live) return;
      setOffline(ready);
      setBytes(used);
    });
    return () => {
      live = false;
    };
  }, []);

  const day = (date: string) =>
    new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', {
      dateStyle: 'medium',
      timeZone: 'UTC',
    }).format(new Date(`${date}T00:00:00Z`));
  const size = bytes === null ? null : sizeOf(bytes);
  const facts: { label: string; value: string; tone?: 'ready' | 'quota' }[] = [
    { label: text.version, value: `${RELEASES[0].version} · ${day(RELEASES[0].date)}` },
    offline
      ? { label: text.offline, value: text.offlineReady, tone: 'ready' }
      : { label: text.offline, value: offline === null ? '…' : text.offlineNotReady },
    online
      ? { label: text.internet, value: text.online, tone: 'ready' }
      : { label: text.internet, value: text.disconnected, tone: 'quota' },
    { label: text.storage, value: size ? `${formatNumber(size.value)} ${size.unit}` : text.unknown },
  ];

  const check = async () => {
    setChecking(true);
    const result = await checkForUpdate();
    setChecking(false);
    // 'found' needs no toast: the update popup itself says it.
    if (result !== 'found') onToast(result === 'latest' ? text.latest : text.checkFailed);
  };

  return (
    <Section
      id="info-heading"
      icon="info"
      title={text.info}
      actions={
        <>
          <Button aria-expanded={news} aria-controls={newsId} onClick={() => setNews((v) => !v)}>
            {text.whatsNew}
          </Button>
          <Button disabled={checking} loading={checking} onClick={() => void check()}>
            {checking ? text.checking : text.check}
          </Button>
        </>
      }
    >
      <dl className={styles.facts}>
        {facts.map((fact) => (
          <div key={fact.label}>
            <dt>{fact.label}</dt>
            <dd className={fact.tone ? styles[fact.tone] : undefined}>{fact.value}</dd>
          </div>
        ))}
      </dl>
      <div id={newsId} hidden={!news} className={styles.muted}>
        {RELEASES.map((release) => (
          <div key={release.version}>
            <p className={styles.strong}>
              {release.version} · {day(release.date)}
            </p>
            <ul className={styles.list}>
              {release.notes[locale].map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          </div>
        ))}
      </div>
      <div className={styles.linkRow}>
        <div className={styles.grow}>
          <p className={styles.strong}>{text.clear}</p>
          <p className={styles.muted}>{text.clearHint}</p>
        </div>
        <Button
          variant="danger"
          disabled={!online}
          disabledReason={text.clearOffline}
          onClick={() => setConfirming(true)}
        >
          {text.clearAction}
        </Button>
      </div>
      <ConfirmDialog
        open={confirming}
        heading={text.clearConfirm}
        description={text.clearHint}
        confirmLabel={text.clearAction}
        destructive
        onCancel={() => setConfirming(false)}
        onConfirm={() => void clearAndReload()}
      />
    </Section>
  );
}
