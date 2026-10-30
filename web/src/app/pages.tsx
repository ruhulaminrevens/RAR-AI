import { useEffect, useState } from 'react';
import { Link, Navigate, useNavigate } from 'react-router';
import { Button } from '../components/Button';
import { ApiFailure, apiJson } from '../lib/api';
import { useI18n } from '../lib/i18n';
import { ShellFrame } from './AppShell';
import { useSession } from './session';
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
      <h1>{t('app.name')}</h1>
      <p className={styles.lead}>{t('landing.title')}</p>
      <p>{t('landing.privacy')}</p>
      {/* Full navigation so the Access gateway can run its login flow; fixed same-origin target. */}
      <a className={styles.primaryLink} href="/chat">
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
      <h1>{t('help.title')}</h1>
      <p>{t('help.install')}</p>
      <p>{t('help.quota')}</p>
      <p role="status">{t('help.connection', { status: online ? t('help.online') : t('help.offline') })}</p>
      <Link to="/chat">{t('nav.chat')}</Link>
    </ShellFrame>
  );
}

/** `/access-denied` — generic denial, no data API calls, no automatic loop. */
export function AccessDeniedPage() {
  const { t } = useI18n();
  return (
    <main id="content" className={styles.centered}>
      <h1>{t('denied.title')}</h1>
      <p>{t('denied.body')}</p>
      <a className={styles.primaryLink} href="/cdn-cgi/access/logout">
        {t('auth.signIn')}
      </a>
    </main>
  );
}

export function NotFoundPage() {
  const { t } = useI18n();
  return (
    <main id="content" className={styles.centered}>
      <h1>{t('notFound.title')}</h1>
      <p>{t('notFound.body')}</p>
      <Link className={styles.primaryLink} to="/">
        {t('action.home')}
      </Link>
    </main>
  );
}

/** Temporary private screens until T17-T19 replace them. */
export function PlaceholderPage({ titleKey }: { titleKey: 'chat.title' | 'history.title' }) {
  const { t } = useI18n();
  return (
    <>
      <h1>{t(titleKey)}</h1>
      <p>{t('app.notProductionReady')}</p>
    </>
  );
}

export function SettingsPlaceholder() {
  const { t } = useI18n();
  const { logout } = useSession();
  const navigate = useNavigate();
  return (
    <>
      <h1>{t('settings.title')}</h1>
      <p>{t('app.notProductionReady')}</p>
      <div className={styles.row}>
        <Button onClick={() => navigate('/chat')}>{t('nav.chat')}</Button>
        <Button variant="danger" onClick={logout}>
          {t('nav.logout')}
        </Button>
      </div>
    </>
  );
}
