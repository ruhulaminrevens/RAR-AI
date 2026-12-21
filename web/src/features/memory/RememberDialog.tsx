import { useEffect, useState } from 'react';
import { LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextArea } from '../../components/Field';
import { InlineAlert } from '../../components/InlineAlert';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { useMemoryGuard } from './useMemoryGuard';
import { createNote, type SaveReceipt } from './memoryApi';

/** Cuts by code point so a Bangla grapheme is never split into a lone surrogate. */
export function clipNote(text: string): string {
  return Array.from(text.trim()).slice(0, LIMITS.memoryNoteMaxChars).join('');
}

interface Props {
  /** Prefill text; null keeps the dialog closed. */
  source: string | null;
  onClose: () => void;
  onSaved: (receipt: SaveReceipt) => void;
}

/** "Save to memory": always an explicit, editable owner action (ADR09) — the model never writes memory. */
export function RememberDialog({ source, onClose, onSaved }: Props) {
  const { t, formatNumber } = useI18n();
  const { reportFailure } = useSession();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<{ key: MessageKey; requestId: string | null } | null>(null);
  // One idempotency ID per dialog opening, so a retried Save cannot create two notes.
  const [noteId, setNoteId] = useState('');

  const guard = useMemoryGuard(text, (value) => {
    setText(value);
    setNoteId(crypto.randomUUID());
  });

  useEffect(() => {
    if (source === null) return;
    setText(clipNote(source));
    setProblem(null);
    setNoteId(crypto.randomUUID());
  }, [source]);

  const save = async () => {
    if (Array.from(text.trim()).length === 0 || !guard.allowed()) return;
    setBusy(true);
    setProblem(null);
    try {
      const receipt = await createNote(noteId, text.trim());
      onSaved(receipt);
    } catch (err) {
      reportFailure(err);
      setProblem({
        key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
        requestId: err instanceof ApiFailure ? err.requestId : null,
      });
    } finally {
      setBusy(false);
    }
  };

  return (
    <ConfirmDialog
      open={source !== null}
      heading={t('memory.rememberTitle')}
      description={t('memory.rememberBody')}
      confirmLabel={busy ? t('status.saving') : t('action.save')}
      busy={busy}
      onCancel={() => {
        guard.clear();
        onClose();
      }}
      onConfirm={() => void save()}
    >
      <TextArea
        label={t('memory.noteLabel')}
        hint={t('memory.noteHint', { max: formatNumber(LIMITS.memoryNoteMaxChars) })}
        value={text}
        maxLength={LIMITS.memoryNoteMaxChars}
        rows={4}
        readOnly={busy}
        ref={guard.ref}
        onChange={(e) => guard.update(e.target.value)}
      />
      {guard.panel}
      {problem ? (
        <InlineAlert
          tone="danger"
          heading={t(problem.key)}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
        />
      ) : null}
    </ConfirmDialog>
  );
}
