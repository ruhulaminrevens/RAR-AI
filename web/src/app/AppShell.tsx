import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import type { ConversationSummary } from '../../../shared/contracts/conversations';
import { Button } from '../components/Button';
import { Icon } from '../components/Icon';
import { InlineAlert } from '../components/InlineAlert';
import { OverflowMenu, type OverflowItem } from '../components/OverflowMenu';
import { Skeleton } from '../components/Skeleton';
import { DeleteDialog, RenameDialog } from '../features/history/ConversationDialogs';
import {
  CONVERSATIONS_CHANGED,
  listConversations,
  notifyConversationRenamed,
} from '../features/history/historyApi';
import { useI18n } from '../lib/i18n';
import { applyUpdate, onUpdateAvailable } from '../lib/swUpdate';
import { ModeSwitch } from './ModeSwitch';
import { useSession } from './session';
import styles from './AppShell.module.css';

const AGENT_NAV = [
  { to: '/agent', key: 'nav.agent', icon: 'send' },
  { to: '/devices', key: 'nav.devices', icon: 'computer' },
] as const;

const NAV = [
  { to: '/history', key: 'nav.history', icon: 'history' },
  { to: '/settings', key: 'nav.settings', icon: 'settings' },
  { to: '/help', key: 'nav.help', icon: 'help' },
] as const;

/** Signed-in rows under New chat (owner decision 2026-11-08, T22b): History, then Agent links. */
const TOP_NAV = [{ to: '/history', key: 'nav.history', icon: 'history' }] as const;

const RECENT_MAX = 12;

/**
 * Account row at the bottom of the sidebar (T22b): the signed-in person's initial, name and
 * role; it opens a small disclosure (not an ARIA menu) above it with Settings, Help and Log
 * out. Escape or a click outside closes it and returns focus to the row; navigating closes it.
 */
function AccountMenu() {
  const { t } = useI18n();
  const session = useSession();
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setOpen(false);
        buttonRef.current?.focus();
      }
    };
    const onPointer = (event: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) setOpen(false);
    };
    // Capture phase so Escape closes this disclosure before the drawer's own Escape handler.
    document.addEventListener('keydown', onKey, true);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [open]);

  if (session.state.kind !== 'ready') return null;
  const isOwner = session.state.role === 'owner';
  const name = session.state.displayName || (isOwner ? 'Owner' : t('members.unnamed'));
  const role = t(isOwner ? 'account.role.owner' : 'account.role.member');
  const initial = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? '?';

  return (
    <div className={styles.account} ref={rootRef}>
      <button
        type="button"
        ref={buttonRef}
        className={styles.accountButton}
        aria-expanded={open}
        aria-controls="account-menu"
        aria-label={t('nav.accountLabel', { name, role })}
        onClick={() => setOpen((v) => !v)}
      >
        <span className={styles.avatar} aria-hidden="true">
          {initial}
        </span>
        <span className={styles.accountText}>
          <span className={styles.accountName}>{name}</span>
          <span className={styles.accountRole}>{role}</span>
        </span>
        <Icon name="unfold" size={18} />
      </button>
      {/* After the row in the DOM, so Tab moves from the row into the open menu; drawn above it. */}
      {open ? (
        <ul id="account-menu" className={styles.accountMenu}>
          <li>
            <NavLink to="/settings" className={({ isActive }) => (isActive ? styles.active : '')}>
              <Icon name="settings" size={18} />
              {t('nav.settings')}
            </NavLink>
          </li>
          <li>
            <NavLink to="/help" className={({ isActive }) => (isActive ? styles.active : '')}>
              <Icon name="help" size={18} />
              {t('nav.help')}
            </NavLink>
          </li>
          <li className={styles.accountMenuSep}>
            <button type="button" onClick={session.logout}>
              <Icon name="logout" size={18} />
              {t('nav.logout')}
            </button>
          </li>
        </ul>
      ) : null}
    </div>
  );
}

function Brand() {
  const { t } = useI18n();
  return (
    <span className={styles.brand}>
      <span className={styles.brandMark} aria-hidden="true" />
      {t('app.name')}
    </span>
  );
}

/** First page of the signed-in person's conversations, refreshed on navigation and focus. */
function RecentConversations() {
  const { t } = useI18n();
  const location = useLocation();
  const [items, setItems] = useState<ConversationSummary[] | null>(null);

  useEffect(() => {
    let alive = true;
    const load = () => {
      if (document.visibilityState !== 'visible') return;
      listConversations('', null).then(
        (page) => alive && setItems(page.items.slice(0, RECENT_MAX)),
        () => alive && setItems((current) => current ?? []),
      );
    };
    load();
    window.addEventListener('focus', load);
    window.addEventListener(CONVERSATIONS_CHANGED, load);
    return () => {
      alive = false;
      window.removeEventListener('focus', load);
      window.removeEventListener(CONVERSATIONS_CHANGED, load);
    };
  }, [location.pathname]);

  const navigate = useNavigate();
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);

  const openMenu = useCallback((id: string) => setMenuFor(id), []);
  const onOpenChange = useCallback(
    (id: string) => (open: boolean) => setMenuFor((cur) => (open ? id : cur === id ? null : cur)),
    [],
  );

  if (items === null) return null;
  const actionsFor = (c: ConversationSummary): OverflowItem[] => [
    // T125: Rename and Delete now. Pin, Archive and Move to project join this list only after
    // their backend (and, for pin/archive, a migration) is approved — see 03_UI_Spec.md.
    { key: 'rename', icon: 'edit', label: t('action.rename'), onSelect: () => setRenaming(c) },
    { key: 'delete', icon: 'trash', label: t('action.delete'), danger: true, onSelect: () => setDeleting(c) },
  ];
  return (
    <section className={styles.recent} aria-labelledby="recent-heading">
      <h2 id="recent-heading" className={styles.sectionLabel}>
        {t('nav.recent')}
      </h2>
      {items.length === 0 ? (
        <p className={styles.recentEmpty}>{t('nav.recentEmpty')}</p>
      ) : (
        <ul className={styles.recentList}>
          {items.map((c) => (
            <RecentRow
              key={c.id}
              conversation={c}
              open={menuFor === c.id}
              onOpenMenu={openMenu}
              onOpenChange={onOpenChange(c.id)}
              actions={actionsFor(c)}
              moreLabel={t('history.more', { title: c.title })}
            />
          ))}
        </ul>
      )}
      <RenameDialog
        conversation={renaming}
        onClose={() => setRenaming(null)}
        onRenamed={(summary) => {
          setRenaming(null);
          setItems((cur) => cur?.map((x) => (x.id === summary.id ? summary : x)) ?? cur);
          // An open chat page shows the new title without reloading.
          notifyConversationRenamed(summary);
        }}
      />
      <DeleteDialog
        conversation={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(id) => {
          setDeleting(null);
          setItems((cur) => cur?.filter((x) => x.id !== id) ?? cur);
          // Deleting the chat that is open leaves it for a new chat.
          if (location.pathname === `/chat/${id}`) navigate('/chat', { replace: true });
        }}
      />
    </section>
  );
}

/**
 * One recent conversation (T125): a tap opens it as before; press-and-hold on touch, right-click
 * on desktop or the keyboard context-menu key opens RAR-AI's own action panel instead of the
 * browser's link menu; the ⋯ button does the same for everyone.
 */
function RecentRow({
  conversation: c,
  open,
  onOpenMenu,
  onOpenChange,
  actions,
  moreLabel,
}: {
  conversation: ConversationSummary;
  open: boolean;
  onOpenMenu: (id: string) => void;
  onOpenChange: (open: boolean) => void;
  actions: OverflowItem[];
  moreLabel: string;
}) {
  const press = useRef<{ timer: number; x: number; y: number } | null>(null);
  const suppressClick = useRef(false);
  const LONG_PRESS_MS = 500;

  const cancelPress = () => {
    if (press.current) window.clearTimeout(press.current.timer);
    press.current = null;
  };
  useEffect(() => cancelPress, []);

  return (
    <li className={`${styles.recentRow} ${open ? styles.recentRowOpen : ''}`}>
      <NavLink
        to={`/chat/${c.id}`}
        className={({ isActive }) => `${styles.recentLink} ${isActive ? styles.recentActive : ''}`}
        onContextMenu={(e) => {
          // Desktop right-click, Android long-press and the context-menu key all arrive here.
          e.preventDefault();
          cancelPress();
          onOpenMenu(c.id);
        }}
        onPointerDown={(e) => {
          suppressClick.current = false;
          if (e.pointerType !== 'touch') return;
          // Fallback for browsers that do not fire contextmenu on a long touch.
          const timer = window.setTimeout(() => {
            suppressClick.current = true;
            press.current = null;
            onOpenMenu(c.id);
          }, LONG_PRESS_MS);
          press.current = { timer, x: e.clientX, y: e.clientY };
        }}
        onPointerMove={(e) => {
          const p = press.current;
          if (p && Math.hypot(e.clientX - p.x, e.clientY - p.y) > 10) cancelPress(); // a scroll, not a hold
        }}
        onPointerUp={cancelPress}
        onPointerCancel={cancelPress}
        onClick={(e) => {
          if (suppressClick.current) {
            // The hold opened the menu; the finger lifting must not also open the chat.
            e.preventDefault();
            suppressClick.current = false;
          }
        }}
      >
        {c.title}
      </NavLink>
      <OverflowMenu
        id={`recent-menu-${c.id}`}
        label={moreLabel}
        items={actions}
        open={open}
        onOpenChange={onOpenChange}
        className={styles.recentMore ?? ''}
      />
    </li>
  );
}

/**
 * Sidebar (>= 768px) or drawer (below) with brand, New chat, recent
 * conversations and secondary navigation, plus the main landmark.
 */
export function ShellFrame({
  children,
  privateNav = false,
}: {
  children: React.ReactNode;
  privateNav?: boolean;
}) {
  const { t } = useI18n();
  const session = useSession();
  // Agent is owner-only (tasks routes until T94): members never see the switch or link.
  const agent = privateNav && session.state.kind === 'ready' && session.state.role === 'owner';
  const links = agent ? [...TOP_NAV, ...AGENT_NAV] : TOP_NAV;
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
        <Brand />
        {agent ? <ModeSwitch /> : null}
        {privateNav ? (
          <Link
            to="/chat"
            className={styles.headerNewChat}
            aria-label={t('action.newChat')}
            title={t('action.newChat')}
          >
            <Icon name="edit" />
          </Link>
        ) : null}
      </header>
      <nav
        id="primary-nav"
        aria-label={t('nav.primary')}
        className={`${styles.nav} ${drawerOpen ? styles.navOpen : ''}`}
      >
        <div className={styles.navBrand}>
          <Brand />
        </div>
        {privateNav ? (
          <Link to="/chat" className={styles.newChat}>
            <Icon name="edit" size={18} />
            {t('action.newChat')}
          </Link>
        ) : null}
        {privateNav ? (
          <ul className={styles.topLinks}>
            {links.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} className={({ isActive }) => (isActive ? styles.active : '')}>
                  <Icon name={item.icon} size={18} />
                  {t(item.key)}
                </NavLink>
              </li>
            ))}
          </ul>
        ) : null}
        {privateNav ? <RecentConversations /> : <div className={styles.spacer} />}
        {privateNav ? (
          <AccountMenu />
        ) : (
          <ul className={styles.navLinks}>
            {NAV.map((item) => (
              <li key={item.to}>
                <NavLink to={item.to} className={({ isActive }) => (isActive ? styles.active : '')}>
                  <Icon name={item.icon} size={18} />
                  {t(item.key)}
                </NavLink>
              </li>
            ))}
          </ul>
        )}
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
 * Owner-only pages (ADR11): a member sees a short notice inside the shell and the
 * page never mounts, so it never calls an admin API (a 403 there would end the session).
 */
export function OwnerOnly({ children }: { children: React.ReactNode }) {
  const { t } = useI18n();
  const session = useSession();
  if (session.state.kind === 'ready' && session.state.role !== 'owner') {
    return (
      <>
        <h1>{t('ownerOnly.title')}</h1>
        <p>{t('ownerOnly.body')}</p>
        <Link to="/chat">{t('action.home')}</Link>
      </>
    );
  }
  return <>{children}</>;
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
  return <ShellFrame privateNav={session.state.kind === 'ready'}>{body}</ShellFrame>;
}
