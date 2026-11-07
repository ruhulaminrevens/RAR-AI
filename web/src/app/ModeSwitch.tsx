import { NavLink } from 'react-router';
import { useI18n } from '../lib/i18n';
import styles from './AppShell.module.css';

/**
 * Chat | Agent (docs/03_UI_Spec.md ModeSwitch; owner only). Links, because each mode is its
 * own page: switching never sends anything, and Chat Send never runs a task.
 */
export function ModeSwitch() {
  const { t } = useI18n();
  const cls = ({ isActive }: { isActive: boolean }) =>
    `${styles.modeLink} ${isActive ? styles.modeActive : ''}`;
  return (
    <nav aria-label={t('mode.label')} className={styles.modeSwitch}>
      <NavLink to="/chat" className={cls}>
        {t('mode.chat')}
      </NavLink>
      <NavLink to="/agent" className={cls}>
        {t('mode.agent')}
      </NavLink>
    </nav>
  );
}
