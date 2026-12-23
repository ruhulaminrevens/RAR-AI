import { useCallback, useEffect, useRef, useState } from 'react';
import type { MemoryListDto, MemoryNoteDto } from '../../../../shared/contracts/memory';
import type { SettingsDto } from '../../../../shared/contracts/settings';
import { LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { TextArea, TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Note, Page, PageHeader, Section, SectionFooter, UsageBar } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { StatusToast } from '../../components/StatusToast';
import { ApiFailure, apiJson, apiSend } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { createNote, deleteNote, getMemories, putProfile, updateNote } from './memoryApi';
import { DocumentNotes } from './DocumentNotes';
import { KnowledgeSection } from './KnowledgeSection';
import { useMemoryGuard } from './useMemoryGuard';
import styles from './memory.module.css';

const chars = (s: string) => Array.from(s.trim()).length;

/** /settings/memory — F21: owner-controlled profile and notes, on/off switch, usage (R31). */
export function MemoryPage() {
  const { t, formatNumber } = useI18n();
  const session = useSession();
  const { reportFailure, setSettings } = session;
  const settings = session.state.kind === 'ready' ? session.state.settings : null;

  const [data, setData] = useState<MemoryListDto | null>(null);
  const [problem, setProblem] = useState<{ key: MessageKey; requestId: string | null } | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [draft, setProfile] = useState<string | null>(null);
  const profile = draft ?? data?.profile?.text ?? '';
  const [query, setQuery] = useState('');
  const [refresh, setRefresh] = useState(0);
  const refreshing = refresh > 0;
  const [refreshFailed, setRefreshFailed] = useState(false);
  const [newNote, setNewNote] = useState('');
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [deleting, setDeleting] = useState<MemoryNoteDto | null>(null);
  const [busy, setBusy] = useState(false);

  const profileGuard = useMemoryGuard(profile, setProfile);
  // Losing the response after a successful insert must not duplicate a passage on retry.
  const pendingNoteId = useRef<string | null>(null);
  const noteGuard = useMemoryGuard(newNote, (value) => {
    pendingNoteId.current = null;
    setNewNote(value);
  });
  const editGuard = useMemoryGuard(editing?.text ?? '', (value) => {
    if (editing) setEditing({ ...editing, text: value });
  });

  const load = useCallback(async () => {
    try {
      const list = await getMemories();
      setData(list);
      setRefreshFailed(false);
    } catch (err) {
      reportFailure(err);
      setProblem({
        key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
        requestId: err instanceof ApiFailure ? err.requestId : null,
      });
    }
  }, [reportFailure]);

  useEffect(() => {
    void load();
  }, [load]);

  // A focus/reconnect fetch must not replace an in-progress edit, or race a write.
  const loaded = data !== null;
  const paused = busy || !!editing || !!deleting || draft !== null;
  useEffect(() => {
    if (paused) return;
    let current = true;
    const reload = () => {
      if (loaded) setRefresh((n) => n + 1);
    };
    window.addEventListener('online', reload);
    window.addEventListener('focus', reload);
    if (refresh > 0) {
      Promise.all([getMemories(), apiJson<SettingsDto>('/api/v1/settings')])
        .then(
          ([list, nextSettings]) => {
            if (!current) return;
            if (settings && nextSettings.revision > settings.revision) setSettings(nextSettings);
            setProblem(null);
            setData(list);
            setRefreshFailed(false);
          },
          (err: unknown) => {
            if (!current) return;
            reportFailure(err);
            setRefreshFailed(true);
          },
        )
        .finally(() => {
          if (current) {
            setRefresh(0);
          }
        });
    }
    return () => {
      current = false;
      window.removeEventListener('online', reload);
      window.removeEventListener('focus', reload);
    };
  }, [loaded, paused, refresh, reportFailure, settings, setSettings]);

  /** Runs a write; a revision conflict reloads the list so the owner sees the current state. */
  const run = async (work: () => Promise<void>, success: string) => {
    setBusy(true);
    setProblem(null);
    try {
      await work();
      setToast(success);
      await load();
    } catch (err) {
      reportFailure(err);
      const code = err instanceof ApiFailure ? err.code : 'UNKNOWN';
      setProblem({
        key: code === 'REVISION_CONFLICT' ? 'memory.changed' : errorKey(code),
        requestId: err instanceof ApiFailure ? err.requestId : null,
      });
      if (code === 'REVISION_CONFLICT') await load();
    } finally {
      setBusy(false);
    }
  };

  const toggle = async (enabled: boolean) => {
    if (!settings) return;
    await run(async () => {
      try {
        const saved = await apiSend<SettingsDto>('/api/v1/settings', 'PATCH', {
          theme: settings.theme,
          locale: settings.locale,
          memory_enabled: enabled,
          expected_revision: settings.revision,
        });
        setSettings(saved);
        setData((current) => (current ? { ...current, enabled: saved.memory_enabled } : current));
      } catch (err) {
        if (err instanceof ApiFailure && err.code === 'REVISION_CONFLICT') {
          apiJson<SettingsDto>('/api/v1/settings').then(setSettings, reportFailure);
        }
        throw err;
      }
    }, t('settings.saved'));
  };

  if (!settings) return null;
  const enabled = data?.enabled ?? settings.memory_enabled;
  const needle = query.trim().normalize().toLowerCase();
  const matches =
    data?.notes.filter(
      (note) => note.id === editing?.id || note.text.normalize().toLowerCase().includes(needle),
    ) ?? [];

  return (
    <Page>
      <PageHeader
        title={t('memory.title')}
        description={t('memory.intro')}
        actions={
          <Button
            iconOnly
            aria-label={t('memory.refresh')}
            disabled={paused || refreshing || (!data && !problem)}
            loading={refreshing && !paused}
            onClick={() => setRefresh((n) => n + 1)}
          >
            {refreshing && !paused ? null : <Icon name="refresh" />}
          </Button>
        }
      />
      {paused && !busy ? <p className={styles.muted}>{t('memory.draft')}</p> : null}
      {refreshFailed && <p role="alert">{t('memory.refreshFailed')}</p>}
      {problem ? (
        <InlineAlert
          tone="danger"
          heading={t(problem.key)}
          {...(problem.requestId ? { requestId: problem.requestId } : {})}
          onDismiss={() => setProblem(null)}
        />
      ) : null}

      <Section
        id="memory-switch-heading"
        icon="bookmark"
        title={<label htmlFor="memory-switch">{t('memory.toggle')}</label>}
        actions={
          <span className={styles.switch}>
            <input
              id="memory-switch"
              type="checkbox"
              checked={enabled}
              disabled={busy}
              onChange={(e) => void toggle(e.target.checked)}
            />
          </span>
        }
      >
        {data ? (
          <div className={styles.usage}>
            <p className={styles.muted}>
              {t('memory.usage', {
                chars: formatNumber(data.usage.chars),
                maxChars: formatNumber(data.usage.limits.total_chars),
                count: formatNumber(data.usage.count),
                maxNotes: formatNumber(data.usage.limits.notes),
              })}
            </p>
            <UsageBar used={data.usage.chars} limit={data.usage.limits.total_chars} />
          </div>
        ) : null}
        <Note>{t('memory.notice')}</Note>
      </Section>

      {data === null && !problem ? (
        <Skeleton lines={4} />
      ) : data ? (
        <>
          <Section id="memory-profile-heading" icon="people" title={t('memory.profileTitle')}>
            <TextArea
              label={t('memory.profileLabel')}
              hint={t('memory.profileHint', { max: formatNumber(LIMITS.memoryProfileMaxChars) })}
              value={profile}
              maxLength={LIMITS.memoryProfileMaxChars}
              rows={2}
              ref={profileGuard.ref}
              readOnly={busy}
              onChange={(e) => profileGuard.update(e.target.value)}
            />
            {profileGuard.panel}
            <SectionFooter>
              {draft !== null && (
                <Button
                  disabled={busy}
                  onClick={() => {
                    profileGuard.clear();
                    setProfile(null);
                  }}
                >
                  {t('action.cancel')}
                </Button>
              )}
              <Button
                variant="primary"
                disabled={busy || profile.trim() === (data.profile?.text ?? '')}
                onClick={() =>
                  profileGuard.allowed() &&
                  void run(async () => {
                    await putProfile(profile, data.profile?.revision ?? 0);
                    setProfile(null);
                  }, t('memory.saved'))
                }
              >
                {t('memory.saveProfile')}
              </Button>
            </SectionFooter>
          </Section>

          <Section id="memory-notes-heading" icon="summary" title={t('memory.notes')}>
            <form
              className={styles.addForm}
              onSubmit={(e) => {
                e.preventDefault();
                if (chars(newNote) === 0 || !noteGuard.allowed()) return;
                void run(async () => {
                  pendingNoteId.current ??= crypto.randomUUID();
                  await createNote(pendingNoteId.current, newNote);
                  pendingNoteId.current = null;
                  setNewNote('');
                  setQuery('');
                }, t('memory.saved'));
              }}
            >
              <TextArea
                label={t('memory.noteLabel')}
                hint={t('memory.noteHint', { max: formatNumber(LIMITS.memoryNoteMaxChars) })}
                value={newNote}
                maxLength={LIMITS.memoryNoteMaxChars}
                rows={2}
                ref={noteGuard.ref}
                readOnly={busy}
                onChange={(e) => noteGuard.update(e.target.value)}
              />
              {noteGuard.panel}
              <div className={styles.actions}>
                <Button type="submit" variant="primary" disabled={busy || chars(newNote) === 0}>
                  {t('memory.add')}
                </Button>
              </div>
            </form>
            <DocumentNotes
              canDraft={!busy && newNote.length === 0}
              onDraft={(value) => {
                noteGuard.update(value);
                noteGuard.ref.current?.focus();
              }}
            />
            {(data.notes.length > 0 || query) && (
              <TextInput
                type="search"
                label={t('memory.find')}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            {matches.length === 0 ? (
              <p className={styles.muted}>{t(needle ? 'memory.noMatch' : 'memory.empty')}</p>
            ) : (
              <ul className={styles.notes}>
                {matches.map((note) => (
                  <li key={note.id} className={styles.note}>
                    {editing?.id === note.id ? (
                      <form
                        className={styles.editForm}
                        onSubmit={(e) => {
                          e.preventDefault();
                          if (!editGuard.allowed()) return;
                          const text = editing.text;
                          void run(async () => {
                            await updateNote(note.id, text, note.revision);
                            setEditing(null);
                          }, t('memory.saved'));
                        }}
                      >
                        <TextArea
                          label={t('memory.editLabel')}
                          value={editing.text}
                          maxLength={LIMITS.memoryNoteMaxChars}
                          rows={2}
                          ref={editGuard.ref}
                          onChange={(e) => editGuard.update(e.target.value)}
                        />
                        {editGuard.panel}
                        <div className={styles.actions}>
                          <Button
                            onClick={() => {
                              editGuard.clear();
                              setEditing(null);
                            }}
                          >
                            {t('action.cancel')}
                          </Button>
                          <Button
                            type="submit"
                            variant="primary"
                            disabled={busy || chars(editing.text) === 0}
                          >
                            {t('action.save')}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <p className={styles.noteText}>{note.text}</p>
                        <div className={styles.noteActions}>
                          <Button
                            iconOnly
                            aria-label={t('memory.editLabel')}
                            onClick={() => setEditing({ id: note.id, text: note.text })}
                          >
                            <Icon name="edit" size={18} />
                          </Button>
                          <Button iconOnly aria-label={t('action.delete')} onClick={() => setDeleting(note)}>
                            <Icon name="trash" size={18} />
                          </Button>
                        </div>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </Section>
        </>
      ) : null}
      <KnowledgeSection />

      <ConfirmDialog
        open={deleting !== null}
        heading={t('memory.deleteTitle')}
        description={t('memory.deleteBody')}
        confirmLabel={t('action.delete')}
        destructive
        busy={busy}
        onCancel={() => setDeleting(null)}
        onConfirm={() => {
          const note = deleting;
          if (!note) return;
          void run(async () => {
            await deleteNote(note.id, note.revision);
            setDeleting(null);
          }, t('memory.deleted'));
        }}
      />
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </Page>
  );
}
