import { nfc } from '../../../../shared/validation/normalize';
import { useEffect, useState } from 'react';
import type { ConversationSummary } from '../../../../shared/contracts/conversations';
import { LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextInput } from '../../components/Field';
import { InlineAlert } from '../../components/InlineAlert';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { getConversation } from '../chat/chatApi';
import { deleteConversation, renameConversation, notifyConversationsChanged } from './historyApi';

interface RenameProps {
  conversation: ConversationSummary | null;
  onClose: () => void;
  onRenamed: (summary: ConversationSummary) => void;
}

/** Rename with revision CAS: a 409 keeps the typed title and offers Reload (AppFlow F04). */
export function RenameDialog({ conversation, onClose, onRenamed }: RenameProps) {
  const { t } = useI18n();
  const { reportFailure } = useSession();
  const [title, setTitle] = useState('');
  const [revision, setRevision] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!conversation) return;
    setTitle(conversation.title);
    setRevision(conversation.revision);
    setError(null);
    setConflict(null);
  }, [conversation]);

  const save = async () => {
    if (!conversation) return;
    // Same NFC form the server stores (T18b); the limit is counted after normalizing.
    const trimmed = nfc(title).trim();
    if (trimmed === '') return setError(t('history.titleRequired'));
    if (Array.from(trimmed).length > LIMITS.titleMaxChars) return setError(t('error.VALIDATION'));
    setBusy(true);
    try {
      const renamed = await renameConversation(conversation.id, trimmed, revision);
      notifyConversationsChanged();
      onRenamed(renamed);
    } catch (err) {
      reportFailure(err);
      const code = err instanceof ApiFailure ? err.code : 'UNKNOWN';
      if (code === 'REVISION_CONFLICT') setConflict('history.changedElsewhere');
      else if (code === 'VALIDATION') setError(t('error.VALIDATION'));
      else setConflict(errorKey(code));
    } finally {
      setBusy(false);
    }
  };

  const reload = async () => {
    if (!conversation) return;
    try {
      const latest = await getConversation(conversation.id);
      setRevision(latest.conversation.revision); // keep the typed title
      setConflict(null);
    } catch (err) {
      reportFailure(err);
      setConflict(errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'));
    }
  };

  return (
    <ConfirmDialog
      open={conversation !== null}
      heading={t('history.renameTitle')}
      description=""
      confirmLabel={t('action.save')}
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void save()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <TextInput
          label={t('history.titleLabel')}
          value={title}
          maxLength={LIMITS.titleMaxChars * 2}
          onChange={(e) => {
            setTitle(e.target.value);
            setError(null);
          }}
          {...(error ? { error } : {})}
        />
      </form>
      {conflict ? (
        <InlineAlert
          tone="warning"
          heading={t(conflict)}
          {...(conflict === 'history.changedElsewhere'
            ? { action: { label: t('action.reload'), onClick: () => void reload() } }
            : {})}
        />
      ) : null}
    </ConfirmDialog>
  );
}

interface DeleteProps {
  conversation: ConversationSummary | null;
  onClose: () => void;
  onDeleted: (id: string) => void;
}

/** Permanent delete with exact title; Cancel has default focus; 409 explains why nothing was deleted. */
export function DeleteDialog({ conversation, onClose, onDeleted }: DeleteProps) {
  const { t } = useI18n();
  const { reportFailure } = useSession();
  const [problem, setProblem] = useState<MessageKey | null>(null);
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);

  useEffect(() => {
    if (!conversation) return;
    setProblem(null);
    setRevision(conversation.revision);
  }, [conversation]);

  const confirm = async () => {
    if (!conversation) return;
    setBusy(true);
    try {
      await deleteConversation(conversation.id, revision);
      notifyConversationsChanged();
      onDeleted(conversation.id);
    } catch (err) {
      reportFailure(err);
      const code = err instanceof ApiFailure ? err.code : 'UNKNOWN';
      if (code === 'NOT_FOUND') {
        notifyConversationsChanged();
        onDeleted(conversation.id);
      } else if (code === 'REVISION_CONFLICT') {
        setProblem('history.changedElsewhere');
        getConversation(conversation.id).then((d) => setRevision(d.conversation.revision), reportFailure);
      } else setProblem(errorKey(code));
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open={conversation !== null}
      heading={t('history.deleteTitle')}
      description={t('history.deleteBody', { title: conversation?.title ?? '' })}
      confirmLabel={t('action.delete')}
      destructive
      busy={busy}
      onCancel={onClose}
      onConfirm={() => void confirm()}
    >
      {problem ? <InlineAlert tone="warning" heading={t(problem)} /> : null}
    </ConfirmDialog>
  );
}
