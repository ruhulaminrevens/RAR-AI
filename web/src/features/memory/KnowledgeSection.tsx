import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  KnowledgeListDto,
  KnowledgeNoteDto,
  KnowledgeSaveResult,
} from '../../../../shared/contracts/knowledge';
import { LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextArea, TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Section } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { Switch } from '../../components/Switch';
import { StatusToast } from '../../components/StatusToast';
import { ApiFailure, apiJson, apiSend } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import { notesFromFile, notesToFile, type NoteText } from './knowledgeFile';
import { useKnowledgeText } from './knowledgeText';
import { useMemoryGuard } from './useMemoryGuard';
import styles from './memory.module.css';

const PATH = '/api/v1/knowledge';
const FILE_MAX_BYTES = 1024 * 1024;

/** Titled notes about the person's projects, websites and work rules (T151). */
export function KnowledgeSection() {
  const { t } = useI18n();
  const k = useKnowledgeText();
  const { state, reportFailure } = useSession();
  const isOwner = state.kind === 'ready' && state.role === 'owner';
  const [data, setData] = useState<KnowledgeListDto | null>(null);
  const [problem, setProblem] = useState<{ text: string; requestId?: string } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [query, setQuery] = useState('');
  /** id null is a new note. */
  const [draft, setDraft] = useState<(NoteText & { id: string | null }) | null>(null);
  const [deleting, setDeleting] = useState<KnowledgeNoteDto | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  const guard = useMemoryGuard(draft?.body ?? '', (body) => setDraft((d) => (d ? { ...d, body } : d)));

  const fail = useCallback(
    (err: unknown) => {
      reportFailure(err);
      const code = err instanceof ApiFailure ? err.code : 'UNKNOWN';
      setProblem({
        text: code === 'MEMORY_LIMIT' ? k('full') : t(errorKey(code)),
        ...(err instanceof ApiFailure && err.requestId ? { requestId: err.requestId } : {}),
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- k follows the same locale as t
    [reportFailure, t],
  );
  const load = useCallback(() => apiJson<KnowledgeListDto>(PATH).then(setData), []);
  useEffect(() => {
    load().catch(fail);
  }, [load, fail]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setProblem(null);
    try {
      setToast(await work());
    } catch (err) {
      fail(err);
    }
    // Also after a failure: some notes of a file may have been saved before it.
    await load().catch(fail);
    setBusy(false);
  };

  const save = async (notes: readonly NoteText[]) => {
    for (let i = 0; i < notes.length; i += LIMITS.knowledgePerRequest)
      await apiSend<KnowledgeSaveResult>(PATH, 'POST', {
        notes: notes.slice(i, i + LIMITS.knowledgePerRequest).map(({ title, body }) => ({ title, body })),
      });
  };

  const addFiles = async (files: readonly File[]) => {
    if (files.some((f) => f.size > FILE_MAX_BYTES)) return setProblem({ text: k('tooBig') });
    // Two files can use the same heading: the later one wins, as it would when added one after the other.
    const notes = new Map<string, NoteText>();
    for (const file of files)
      for (const note of notesFromFile(file.name, await file.text())) notes.set(note.title, note);
    if (notes.size === 0) return setProblem({ text: k('noText') });
    await run(async () => {
      await save([...notes.values()]);
      return k('added', { count: notes.size });
    });
  };

  const download = () => {
    const url = URL.createObjectURL(new Blob([notesToFile(data?.notes ?? [])], { type: 'text/markdown' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'rar-ai-knowledge.md';
    link.click();
    URL.revokeObjectURL(url);
  };

  const notes = data?.notes ?? [];
  const needle = query.normalize().trim().toLowerCase();
  const matches = notes.filter((n) => `${n.title}\n${n.body}`.toLowerCase().includes(needle));

  const editor = draft ? (
    <form
      className={styles.editForm}
      onSubmit={(e) => {
        e.preventDefault();
        const title = draft.title.normalize('NFC').replace(/\s+/gu, ' ').trim();
        if (!title || !draft.body.trim() || !guard.allowed()) return;
        if (draft.id === null && notes.some((n) => n.title === title))
          return setProblem({ text: k('exists') });
        void run(async () => {
          await save([{ title, body: draft.body }]);
          setDraft(null);
          return t('memory.saved');
        });
      }}
    >
      {draft.id === null ? (
        <TextInput
          label={k('name')}
          value={draft.title}
          maxLength={LIMITS.knowledgeTitleMaxChars}
          autoFocus
          onChange={(e) => setDraft({ ...draft, title: e.target.value })}
        />
      ) : (
        <strong>{draft.title}</strong>
      )}
      <TextArea
        label={k('body')}
        hint={k('bodyHint', { max: LIMITS.knowledgeBodyMaxChars })}
        value={draft.body}
        maxLength={LIMITS.knowledgeBodyMaxChars}
        rows={6}
        ref={guard.ref}
        readOnly={busy}
        onChange={(e) => guard.update(e.target.value)}
      />
      {guard.panel}
      <div className={styles.actions}>
        <Button
          disabled={busy}
          onClick={() => {
            guard.clear();
            setDraft(null);
          }}
        >
          {t('action.cancel')}
        </Button>
        <Button type="submit" variant="primary" disabled={busy || !draft.title.trim() || !draft.body.trim()}>
          {t('action.save')}
        </Button>
      </div>
    </form>
  ) : null;

  return (
    <Section id="knowledge-heading" icon="data" title={k('title')} description={k('hint')}>
      <input
        hidden
        multiple
        type="file"
        accept=".md,.markdown,.txt,text/markdown,text/plain"
        ref={picker}
        aria-label={k('file')}
        onChange={(e) => {
          const files = [...(e.target.files ?? [])];
          e.target.value = '';
          if (files.length > 0) void addFiles(files).catch(fail);
        }}
      />
      {problem ? (
        <InlineAlert
          tone="danger"
          heading={problem.text}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
          onDismiss={() => setProblem(null)}
        />
      ) : null}
      {data === null ? (
        problem ? null : (
          <Skeleton lines={2} />
        )
      ) : (
        <>
          <div className={styles.knowledgeBar}>
            <Button variant="primary" disabled={busy || !!draft} onClick={() => picker.current?.click()}>
              <Icon name="file" size={18} />
              {k('file')}
            </Button>
            <Button disabled={busy || !!draft} onClick={() => setDraft({ id: null, title: '', body: '' })}>
              <Icon name="plus" size={18} />
              {k('add')}
            </Button>
            {notes.length > 0 ? <Button onClick={download}>{k('download')}</Button> : null}
          </div>
          {draft?.id === null ? editor : null}
          {notes.length === 0 ? (
            <p className={styles.muted}>{k('empty')}</p>
          ) : (
            <>
              <p className={styles.muted}>
                {k('usage', {
                  count: notes.length,
                  maxNotes: data.usage.limits.notes,
                  chars: data.usage.chars,
                  maxChars: data.usage.limits.total_chars,
                })}
              </p>
              {notes.length > 5 ? (
                <TextInput
                  type="search"
                  label={k('find')}
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              ) : null}
              {matches.length === 0 ? <p className={styles.muted}>{k('noMatch')}</p> : null}
              <ul className={styles.notes}>
                {matches.map((note) => (
                  <li key={note.id} className={styles.knowledgeNote}>
                    {draft?.id === note.id ? (
                      editor
                    ) : (
                      <details>
                        <summary>
                          {note.title}
                          {isOwner && note.shared ? (
                            <span className={styles.badge}>{k('shared')}</span>
                          ) : null}
                        </summary>
                        <p className={styles.noteText}>{note.body}</p>
                        <div className={styles.actions}>
                          {isOwner ? (
                            <span className={styles.share}>
                              <Switch
                                id={`share-${note.id}`}
                                checked={note.shared}
                                disabled={busy}
                                onChange={(shared) =>
                                  void run(async () => {
                                    await apiSend(`${PATH}/${encodeURIComponent(note.id)}`, 'PATCH', {
                                      shared,
                                    });
                                    return k(shared ? 'sharedOn' : 'sharedOff');
                                  })
                                }
                              />
                              <label htmlFor={`share-${note.id}`}>{k('share')}</label>
                            </span>
                          ) : null}
                          <Button
                            disabled={busy || !!draft}
                            onClick={() => setDraft({ id: note.id, title: note.title, body: note.body })}
                          >
                            <Icon name="edit" size={18} />
                            {t('memory.editLabel')}
                          </Button>
                          <Button disabled={busy || !!draft} onClick={() => setDeleting(note)}>
                            <Icon name="trash" size={18} />
                            {t('action.delete')}
                          </Button>
                        </div>
                      </details>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <ConfirmDialog
        open={deleting !== null}
        heading={k('deleteTitle')}
        description={k('deleteBody')}
        confirmLabel={t('action.delete')}
        destructive
        busy={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const note = deleting;
          if (!note) return;
          void run(async () => {
            await apiSend(`${PATH}/${encodeURIComponent(note.id)}`, 'DELETE', {});
            setDeleting(null);
            return k('deleted');
          });
        }}
      />
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </Section>
  );
}
