import { useState } from 'react';
import { Link } from 'react-router';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { deleteNote, type SaveReceipt } from './memoryApi';
import styles from './memory.module.css';

// Ephemeral, scoped to this chat. The receipt holds no copy of the user's note.
export function MemoryReceipt({ receipt }: { receipt: SaveReceipt }) {
  const { t } = useI18n();
  const { reportFailure } = useSession();
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<MessageKey | null>(null);
  const undo = async () => {
    if (!receipt.created || busy || result) return;
    setBusy(true);
    try {
      await deleteNote(receipt.id, receipt.revision);
      setResult('memory.deleted');
    } catch (err) {
      reportFailure(err);
      const code = err instanceof ApiFailure ? err.code : 'UNKNOWN';
      setResult(code === 'REVISION_CONFLICT' || code === 'NOT_FOUND' ? 'memory.changed' : errorKey(code));
    } finally {
      setBusy(false);
      setConfirm(false);
    }
  };
  return (
    <div className={styles.receipt}>
      <span role="status">{t(result ?? 'memory.saved')}</span>
      <Link to="/settings/memory">{t('memory.review')}</Link>
      {receipt.created && !result && <Button onClick={() => setConfirm(true)}>{t('memory.undo')}</Button>}
      <ConfirmDialog
        open={confirm}
        busy={busy}
        destructive
        heading={t('memory.undoTitle')}
        description={t('memory.undoBody')}
        confirmLabel={t('action.delete')}
        onCancel={() => setConfirm(false)}
        onConfirm={() => void undo()}
      />
    </div>
  );
}
