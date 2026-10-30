import { useEffect, useRef, useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation } from 'react-router';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { InlineAlert } from '../components/InlineAlert';
import { Skeleton } from '../components/Skeleton';
import { useI18n } from '../lib/i18n';
import { applyUpdate, onUpdateAvailable } from '../lib/swUpdate';
import { useSession } from './session';
import styles from './AppShell.module.css';

const NAV = [
  { to: '/chat', key: 'nav.chat' },
  { to: '/history', key: 'nav.history' },
  { to: '/settings', key: 'nav.settings' },
  { to: '/help', key: 'nav.help' },
] as const;

/** Header, navigation (sidebar >= 768px, drawer below) and the main landmark. */
export function ShellFrame({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const [drawerOpen, setDrawerOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const location = useLocation();
  const [updateReady, setUpdateReady] = useState(false);
  useEffect(() => onUpdateAvailable((worker) => setUpdateReady(worker !== null)), []);

  // Close the drawer after navigation.
  useEffect(() => {
    setDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!drawerOpen) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setDrawerOpen(false);
        toggleRef.current?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [drawerOpen]);

  return (
    <div className={styles.shell}>
      <a className="skip-link" href="#content">
        {t('app.skipToContent')}
      </a>
      <header className={styles.header}>
        <Button
          iconOnly
          className={styles.menuToggle}
          aria-label={drawerOpen ? t('nav.closeMenu') : t('nav.openMenu')}
          aria-expanded={drawerOpen}
          aria-controls="primary-nav"
          onClick={() => setDrawerOpen((open) => !open)}
          ref={toggleRef}
        >
          <Icon name={drawerOpen ? 'close' : 'menu'} />
        </Button>
        <span className={styles.brand}>{t('app.name')}</span>
      </header>
      <nav
        id="primary-nav"
        aria-label={t('nav.primary')}
        className={`${styles.nav} ${drawerOpen ? styles.navOpen : ''}`}
      >
        <ul>
          {NAV.map((item) => (
            <li key={item.to}>
              <NavLink to={item.to} className={({ isActive }) => (isActive ? styles.active : '')}>
                {t(item.key)}
              </NavLink>
            </li>
          ))}
        </ul>
      </nav>
      {drawerOpen ? (
        <div className={styles.scrim} aria-hidden="true" onClick={() => setDrawerOpen(false)} />
      ) : null}
      <main id="content" className={styles.main} tabIndex={-1}>
        {updateReady ? (
          <InlineAlert
            tone="info"
            heading={t('update.available')}
            action={{ label: t('update.reload'), onClick: applyUpdate }}
          />
        ) : null}
        {children}
      </main>
    </div>
  );
}

/**
 * Private routes: bootstrap /me + /settings, then render the page. 401 shows a
 * non-dismissable sign-in alert (no private content); 403 goes to /access-denied.
 */
export function PrivateLayout() {
  const { t } = useI18n();
  const session = useSession();
  const { start } = session;

  useEffect(() => {
    start();
  }, [start]);

  if (session.state.kind === 'forbidden') return <Navigate to="/access-denied" replace />;

  let body: React.ReactNode;
  if (session.state.kind === 'ready') {
    body = <Outlet />;
  } else if (session.state.kind === 'auth_required') {
    body = (
      <>
        <h1>{t('auth.signIn')}</h1>
        <InlineAlert
          tone="danger"
          heading={t('auth.required')}
          action={{
            label: t('auth.signIn'),
            onClick: () => window.location.assign(window.location.pathname),
          }}
        />
      </>
    );
  } else if (session.state.kind === 'error') {
    body = (
      <>
        <h1>{t('app.name')}</h1>
        <InlineAlert
          tone="danger"
          heading={t(`error.${session.state.code}` as 'error.UNKNOWN')}
          {...(session.state.requestId ? { requestId: session.state.requestId } : {})}
          action={{ label: t('action.retry'), onClick: session.retry }}
        />
      </>
    );
  } else {
    body = (
      <>
        <h1 className="visually-hidden">{t('app.loading')}</h1>
        <Skeleton lines={4} />
      </>
    );
  }
  return <ShellFrame>{body}</ShellFrame>;
}
