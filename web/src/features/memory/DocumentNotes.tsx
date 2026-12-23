import { useMemo, useRef, useState } from 'react';
import { LIMITS } from '../../../../shared/limits';
import { Button } from '../../components/Button';
import { TextInput } from '../../components/Field';
import { Icon } from '../../components/Icon';
import { useI18n } from '../../lib/i18n';
import { FILE_ACCEPT, extractFile, sanitizeName, type ExtractError } from '../attachments/extract';
import styles from './memory.module.css';

// A source exists only in this view. These numbers are extracted sections, not page numbers.
function splitSource(text: string) {
  const sections: string[] = [];
  let part = '';
  for (const word of text.split(/(\s+)/u)) {
    if (!word) continue;
    if (!word.trim()) {
      if (part && part.length + word.length <= 310) part += word;
      else if (part) {
        sections.push(part.trim());
        part = '';
      }
      continue;
    }
    if (part.length + word.length > 310 && part) {
      sections.push(part.trim());
      part = '';
    }
    if (word.length > 310) {
      for (const point of word) {
        if (part.length + point.length > 310) {
          sections.push(part);
          part = '';
        }
        part += point;
      }
    } else part += word;
  }
  if (part.trim()) sections.push(part.trim());
  return sections;
}

type DocumentState = { name: string; sections: string[]; truncated: boolean };
export function DocumentNotes({ canDraft, onDraft }: { canDraft: boolean; onDraft: (text: string) => void }) {
  const { t, formatNumber } = useI18n();
  const picker = useRef<HTMLInputElement>(null);
  const [source, setSource] = useState<DocumentState | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<ExtractError | null>(null);
  const [query, setQuery] = useState('');
  const [position, setPosition] = useState(0);
  const matches = useMemo(() => {
    const needle = query.normalize().trim().toLowerCase();
    return (
      source?.sections.flatMap((text, index) =>
        !needle || text.normalize().toLowerCase().includes(needle) ? [index] : [],
      ) ?? []
    );
  }, [source, query]);
  const index = matches[position];
  const section = index === undefined ? null : source?.sections[index];
  const read = async (file: File) => {
    setBusy(true);
    setError(null);
    setQuery('');
    setPosition(0);
    try {
      const result = await extractFile(file);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setSource({
        name: sanitizeName(file.name),
        sections: splitSource(result.value.text),
        truncated: result.value.truncated,
      });
    } catch {
      setError('corrupt');
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.document}>
      <input
        hidden
        type="file"
        accept={FILE_ACCEPT}
        ref={picker}
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = '';
          if (file) void read(file);
        }}
      />
      {!source ? (
        <div className={styles.pick}>
          <Button disabled={busy} loading={busy} onClick={() => picker.current?.click()}>
            <Icon name="file" />
            {busy ? t('attach.extracting') : t('knowledge.choose')}
          </Button>
          <p className={styles.muted}>{t('knowledge.notice')}</p>
        </div>
      ) : null}
      {error && <p role="alert">{t(`attach.error.${error}`)}</p>}
      {source && (
        <>
          <p className={styles.muted}>{t('knowledge.notice')}</p>
          <div className={styles.noteActions}>
            <bdi>{source.name}</bdi>
            <Button
              onClick={() => {
                setSource(null);
                setQuery('');
                setPosition(0);
              }}
            >
              {t('knowledge.clear')}
            </Button>
          </div>
          {source.truncated && <p role="status">{t('knowledge.partial')}</p>}
          <TextInput
            type="search"
            maxLength={120}
            label={t('knowledge.find')}
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setPosition(0);
            }}
          />
          <span role="status">
            {matches.length
              ? t('knowledge.result', { at: formatNumber(position + 1), count: formatNumber(matches.length) })
              : t('knowledge.none')}
          </span>
          {section && index !== undefined && (
            <>
              <blockquote className={styles.noteText} dir="auto">
                {section}
              </blockquote>
              <div className={styles.noteActions}>
                {position > 0 && (
                  <Button onClick={() => setPosition(position - 1)}>{t('knowledge.previous')}</Button>
                )}
                {position + 1 < matches.length && (
                  <Button onClick={() => setPosition(position + 1)}>{t('knowledge.next')}</Button>
                )}
                {canDraft ? (
                  <Button
                    onClick={() => {
                      const suffix = ' · #' + String(index + 1) + '] ' + section;
                      const space = LIMITS.memoryNoteMaxChars - suffix.length - 1;
                      let name = source.name;
                      if (name.length > space) {
                        name = '';
                        for (const ch of source.name) {
                          if (name.length + ch.length >= space) break;
                          name += ch;
                        }
                        name += '…';
                      }
                      onDraft('[' + name + suffix);
                    }}
                  >
                    {t('knowledge.draft')}
                  </Button>
                ) : (
                  <span>{t('knowledge.finish')}</span>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}
