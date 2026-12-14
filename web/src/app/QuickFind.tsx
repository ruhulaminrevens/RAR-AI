import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import type { ConversationSummary } from '../../../shared/contracts/conversations';
import { Icon, type IconName } from '../components/Icon';
import { useI18n } from '../lib/i18n';
import type { MessageKey } from '../locales';
import styles from './QuickFind.module.css';

interface Props {
  pages: { to: string; key: MessageKey; icon: IconName }[];
  recent: ConversationSummary[] | null;
  dismiss: () => void;
  onSelect: () => void;
}

/** Only the titles already in the signed-in drawer. Never fetch, persist or log a query. */
export default function QuickFind({ pages, recent, dismiss, onSelect }: Props) {
  const { t } = useI18n();
  const navigate = useNavigate();
  const dialog = useRef<HTMLDialogElement>(null);
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const results = [
    ...pages.map(({ to, key, icon }) => ({ to, label: t(key), icon })),
    ...(recent ?? []).map((c) => ({ to: '/chat/' + c.id, label: c.title, icon: 'chat' as const })),
  ].filter((item) => item.label.toLowerCase().includes(query.trim().toLowerCase()));
  const active = Math.min(index, results.length - 1);

  useEffect(() => {
    const el = dialog.current;
    el?.showModal();
    return () => el?.close();
  }, []);
  useEffect(() => {
    dialog.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' });
  }, [active, query]);

  const close = () => {
    dialog.current?.close();
    dismiss();
  };
  const choose = (to: string) => {
    close();
    onSelect();
    navigate(to);
  };
  return (
    <dialog
      ref={dialog}
      className={styles.panel}
      aria-label={t('find.open')}
      onCancel={close}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className={styles.bar}>
        <Icon name="search" />
        <input
          type="text"
          role="combobox"
          autoComplete="off"
          spellCheck={false}
          aria-label={t('find.placeholder')}
          placeholder={t('find.placeholder')}
          aria-expanded="true"
          aria-controls="find-results"
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? 'find-' + active : undefined}
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setIndex(0);
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing || !results.length) return;
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setIndex((active + (e.key === 'ArrowDown' ? 1 : -1) + results.length) % results.length);
            } else if (e.key === 'Enter') {
              e.preventDefault();
              const item = results[active];
              if (item) choose(item.to);
            }
          }}
        />
        <button type="button" onClick={close} aria-label={t('dialog.close')}>
          <Icon name="close" size={18} />
        </button>
      </div>
      <ul id="find-results" role="listbox" aria-label={t('find.open')}>
        {results.map(({ to, label, icon }, i) => (
          <li key={to} role="option" id={'find-' + i} aria-selected={i === active} onClick={() => choose(to)}>
            <Icon name={icon} size={18} />
            <span>{label}</span>
          </li>
        ))}
      </ul>
      {!results.length ? <p role="status">{t(recent === null ? 'app.loading' : 'find.empty')}</p> : null}
    </dialog>
  );
}
