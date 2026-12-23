import { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { ApiFailure, apiJson } from '../lib/api';
import { Icon } from '../components/Icon';
import { Mascot } from '../components/Mascot';
import { Page, PageHeader, Section } from '../components/Page';
import controls from '../components/controls.module.css';
import { InstallHelp } from '../components/InstallHelp';
import { useI18n } from '../lib/i18n';
import { ShellFrame } from './AppShell';
import styles from './pages.module.css';

/** `/` — brand, privacy note and Continue. Owners with a live session go straight to /chat. */
export function LandingPage() {
  const { t } = useI18n();
  const [owner, setOwner] = useState<boolean | null>(null);
  useEffect(() => {
    let cancelled = false;
    apiJson('/api/v1/me')
      .then(() => !cancelled && setOwner(true))
      .catch((err: unknown) => {
        if (cancelled) return;
        setOwner(err instanceof ApiFailure && err.code === 'FORBIDDEN' ? null : false);
        if (err instanceof ApiFailure && err.code === 'FORBIDDEN') window.location.replace('/access-denied');
      });
    return () => {
      cancelled = true;
    };
  }, []);
  if (owner) return <Navigate to="/chat" replace />;
  return (
    <main id="content" className={styles.centered}>
      <Mascot className={styles.mascot} />
      <h1>{t('app.name')}</h1>
      <p className={styles.lead}>{t('landing.title')}</p>
      <p>{t('landing.privacy')}</p>
      {/* Full navigation so the Access gateway can run its login flow; fixed same-origin target. */}
      <a className={`${controls.linkButton} ${controls.linkPrimary}`} href="/chat">
        {t('landing.continue')}
      </a>
      <p className={styles.muted}>{t('app.notProductionReady')}</p>
    </main>
  );
}

/** `/help` — public shell, no personal API calls. */
export function HelpPage() {
  const { t } = useI18n();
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
  return (
    <ShellFrame>
      <Page>
        <PageHeader
          title={t('help.title')}
          actions={
            <Link className={controls.linkButton} to="/chat">
              <Icon name="chat" size={18} />
              {t('nav.chat')}
            </Link>
          }
        />
        <Section
          id="limits-heading"
          icon="data"
          title={t('help.limits')}
          description={t('help.quota')}
          actions={
            <p role="status" className={online ? styles.online : styles.offline}>
              {t('help.connection', { status: online ? t('help.online') : t('help.offline') })}
            </p>
          }
        />
        <InstallHelp />
      </Page>
    </ShellFrame>
  );
}

/** `/access-denied` — generic denial, no data API calls, no automatic loop. */
export function AccessDeniedPage() {
  const { t } = useI18n();
  return (
    <main id="content" className={styles.centered}>
      <Mascot className={styles.mascot} />
      <h1>{t('denied.title')}</h1>
      <p>{t('denied.body')}</p>
      <a className={`${controls.linkButton} ${controls.linkPrimary}`} href="/cdn-cgi/access/logout">
        {t('auth.signIn')}
      </a>
    </main>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <main id="content" className={styles.centered}>
      <Mascot className={styles.mascot} />
      <h1>{t('notFound.title')}</h1>
      <p>{t('notFound.body')}</p>
      <Link className={`${controls.linkButton} ${controls.linkPrimary}`} to="/">
        {t('action.home')}
      </Link>
    </main>
  );
}
