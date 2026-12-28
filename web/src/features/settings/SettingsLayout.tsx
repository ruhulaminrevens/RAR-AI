import { Suspense } from 'react';
import { NavLink, Outlet } from 'react-router';
import { useSession } from '../../app/session';
import { Icon, type IconName } from '../../components/Icon';
import { Skeleton } from '../../components/Skeleton';
import { useI18n } from '../../lib/i18n';
import type { MessageKey } from '../../locales';
import { useSettingsText, type SettingsText } from './text';
import styles from './SettingsLayout.module.css';

type TabItem = { to: string; icon: IconName; owner?: true } & (
  { key: MessageKey } | { localKey: keyof SettingsText }
);

const TABS: TabItem[] = [
  { to: '/settings', key: 'settings.tab.general', icon: 'settings' },
  { to: '/settings/memory', key: 'nav.memory', icon: 'bookmark' },
  { to: '/settings/command-center', localKey: 'tabCommandCenter', icon: 'summary', owner: true },
  { to: '/settings/office-os', localKey: 'tabOfficeOs', icon: 'excel', owner: true },
  { to: '/settings/cascade', localKey: 'tabCascade', icon: 'unfold', owner: true },
  { to: '/settings/daily-brief', localKey: 'tabDailyBrief', icon: 'history', owner: true },
  { to: '/settings/economics', localKey: 'tabEconomics', icon: 'data', owner: true },
  { to: '/settings/rsi-studio', localKey: 'tabRsiStudio', icon: 'key', owner: true },
  { to: '/settings/decisions', key: 'nav.decisions', icon: 'agent', owner: true },
  { to: '/settings/providers', key: 'settings.tab.cost', icon: 'data', owner: true },
  { to: '/settings/members', key: 'members.cardTitle', icon: 'people', owner: true },
];

/** One tab row above every Settings page (T146). Members see only the tabs they can open. */
export function SettingsLayout() {
  const { t } = useI18n();
  const s = useSettingsText();
  const session = useSession();
  const isOwner = session.state.kind === 'ready' && session.state.role === 'owner';
  return (
    <>
      <nav className={styles.tabs} aria-label={t('settings.sections')}>
        {TABS.filter((tab) => isOwner || !tab.owner).map((tab) => (
          <NavLink
            key={tab.to}
            to={tab.to}
            end
            className={({ isActive }) => `${styles.tab} ${isActive ? styles.active : ''}`}
          >
            <Icon name={tab.icon} size={18} />
            <span>{'key' in tab ? t(tab.key) : s[tab.localKey]}</span>
          </NavLink>
        ))}
      </nav>
      <Suspense fallback={<Skeleton lines={4} />}>
        <Outlet />
      </Suspense>
    </>
  );
}
