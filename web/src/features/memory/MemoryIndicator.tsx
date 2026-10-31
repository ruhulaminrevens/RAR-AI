import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '../../app/session';
import { Icon } from '../../components/Icon';
import { useI18n } from '../../lib/i18n';
import { getMemories } from './memoryApi';
import styles from './indicator.module.css';

/**
 * Small text chip next to the model chip (docs/03_UI_Spec.md MemoryIndicator):
 * "Memory on" / "Memory off", linking to the memory page; hidden when memory is
 * both off and empty. The text, not color, carries the state.
 */
export function MemoryIndicator() {
  const { t } = useI18n();
  const session = useSession();
  const enabled = session.state.kind === 'ready' ? session.state.settings.memory_enabled : null;
  const [hasContent, setHasContent] = useState<boolean | null>(null);

  useEffect(() => {
    if (enabled !== false) return undefined;
    let live = true;
    getMemories().then(
      (list) => live && setHasContent(list.profile !== null || list.notes.length > 0),
      () => live && setHasContent(false),
    );
    return () => {
      live = false;
    };
  }, [enabled]);

  if (enabled === null || (enabled === false && !hasContent)) return null;
  const label = enabled ? t('memory.indicatorOn') : t('memory.indicatorOff');
  return (
    <Link to="/settings/memory" className={`${styles.chip} ${enabled ? '' : styles.off}`} title={label}>
      <Icon name="bookmark" size={16} />
      <span className={styles.label}>{label}</span>
    </Link>
  );
}
