import { nfc } from '../../../../shared/validation/normalize';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { ConversationSummary } from '../../../../shared/contracts/conversations';
import { LIMITS } from '../../../../shared/limits';
import { useSession } from '../../app/session';
import { Button } from '../../components/Button';
import { TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { InlineAlert } from '../../components/InlineAlert';
import { Page, PageHeader } from '../../components/Page';
import { Skeleton } from '../../components/Skeleton';
import { StatusToast } from '../../components/StatusToast';
import controls from '../../components/controls.module.css';
import { ApiFailure } from '../../lib/api';
import { useI18n } from '../../lib/i18n';
import { errorKey, type MessageKey } from '../../locales';
import { DeleteDialog, RenameDialog } from './ConversationDialogs';
import { listConversations } from './historyApi';
import styles from './history.module.css';

const DEBOUNCE_MS = 250;

/** /history — F04: title search, cursor pages, rename/delete; failed page keeps the existing list. */
export function HistoryPage() {
  const { t, formatDateTime } = useI18n();
  const { reportFailure } = useSession();
  const [input, setInput] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<ConversationSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<{ key: MessageKey; requestId: string | null } | null>(null);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const generation = useRef(0);

  const tooLong = Array.from(input.trim()).length > LIMITS.titleMaxChars;

  useEffect(() => {
    if (tooLong) return undefined;
    // NFC like the server (T18b), so the cursor's bound query matches what the server normalized.
    const timer = setTimeout(() => setQuery(nfc(input).trim()), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [input, tooLong]);

  const loadFirst = useCallback(
    async (q: string) => {
      const mine = ++generation.current;
      setLoading(true);
      try {
        const page = await listConversations(q, null);
        if (mine !== generation.current) return;
        setItems(page.items);
        setCursor(page.next_cursor);
        setError(null);
      } catch (err) {
        reportFailure(err);
        if (mine === generation.current) {
          setError({
            key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
            requestId: err instanceof ApiFailure ? err.requestId : null,
          });
        }
      } finally {
        if (mine === generation.current) setLoading(false);
      }
    },
    [reportFailure],
  );

  useEffect(() => {
    void loadFirst(query);
  }, [query, loadFirst]);

  const loadMore = async () => {
    if (!cursor) return;
    const mine = generation.current;
    try {
      const page = await listConversations(query, cursor);
      if (mine !== generation.current) return;
      setItems((list) => [...list, ...page.items.filter((p) => !list.some((x) => x.id === p.id))]);
      setCursor(page.next_cursor);
    } catch (err) {
      reportFailure(err);
      if (err instanceof ApiFailure && err.code === 'VALIDATION') {
        // Invalid or stale cursor: clear pagination and reload the first page.
        void loadFirst(query);
      } else {
        setError({
          key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
          requestId: err instanceof ApiFailure ? err.requestId : null,
        });
      }
    }
  };

  // Other devices' changes appear on focus without losing the search text.
  useEffect(() => {
    const onFocus = () => {
      if (document.visibilityState === 'visible') void loadFirst(query);
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onFocus);
    return () => {
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onFocus);
    };
  }, [query, loadFirst]);

  return (
    <Page>
      <PageHeader
        title={t('history.title')}
        actions={
          <Link className={`${controls.linkButton} ${controls.linkPrimary}`} to="/chat">
            <Icon name="plus" size={18} />
            {t('action.newChat')}
          </Link>
        }
      />
      <TextInput
        type="search"
        label={t('history.search')}
        value={input}
        onChange={(e) => setInput(e.target.value)}
        {...(tooLong ? { error: t('error.VALIDATION') } : {})}
      />
      {error ? (
        <InlineAlert
          tone="danger"
          heading={t(error.key)}
          {...(error.requestId ? { requestId: error.requestId } : {})}
          action={{ label: t('action.retry'), onClick: () => void loadFirst(query) }}
          onDismiss={() => setError(null)}
        />
      ) : null}
      {loading && items.length === 0 ? (
        <Skeleton lines={5} />
      ) : items.length === 0 && !error ? (
        <div className={styles.empty}>
          <p>{query ? t('history.noResults') : t('history.empty')}</p>
          {!query ? (
            <Link className={controls.linkButton} to="/chat">
              {t('action.newChat')}
            </Link>
          ) : null}
        </div>
      ) : (
        <ul className={styles.list} aria-busy={loading || undefined}>
          {items.map((c) => (
            <li key={c.id} className={styles.item}>
              <Link to={`/chat/${c.id}`} className={styles.itemLink}>
                <span className={styles.itemTitle}>{c.title}</span>
                <span className={styles.itemTime}>
                  {t('history.updated', { time: formatDateTime(c.updated_at) })}
                </span>
              </Link>
              <div className={styles.menu}>
                <Button
                  iconOnly
                  aria-label={t('history.more', { title: c.title })}
                  aria-expanded={menuFor === c.id}
                  aria-controls={`menu-${c.id}`}
                  onClick={() => setMenuFor((id) => (id === c.id ? null : c.id))}
                  onKeyDown={(e) => e.key === 'Escape' && setMenuFor(null)}
                >
                  <Icon name="more" />
                </Button>
                {menuFor === c.id ? (
                  <div
                    id={`menu-${c.id}`}
                    className={styles.menuPanel}
                    onKeyDown={(e) => e.key === 'Escape' && setMenuFor(null)}
                  >
                    <Button
                      className={styles.menuItem}
                      onClick={() => {
                        setMenuFor(null);
                        setRenaming(c);
                      }}
                    >
                      <Icon name="edit" size={18} />
                      {t('action.rename')}
                    </Button>
                    <Button
                      variant="danger"
                      className={styles.menuItem}
                      onClick={() => {
                        setMenuFor(null);
                        setDeleting(c);
                      }}
                    >
                      <Icon name="trash" size={18} />
                      {t('action.delete')}
                    </Button>
                  </div>
                ) : null}
              </div>
            </li>
          ))}
        </ul>
      )}
      {cursor ? (
        <Button className={styles.more} onClick={() => void loadMore()}>
          {t('action.loadMore')}
        </Button>
      ) : null}
      <RenameDialog
        conversation={renaming}
        onClose={() => setRenaming(null)}
        onRenamed={(summary) => {
          setRenaming(null);
          setItems((list) => [summary, ...list.filter((x) => x.id !== summary.id)]);
          setToast(t('history.renamed'));
        }}
      />
      <DeleteDialog
        conversation={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={(id) => {
          setDeleting(null);
          setItems((list) => list.filter((x) => x.id !== id));
          setToast(t('history.deleted'));
        }}
      />
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </Page>
  );
}
