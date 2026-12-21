import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { LIMITS } from '../../../../shared/limits';
import { Button } from '../../components/Button';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { Icon } from '../../components/Icon';
import { useI18n } from '../../lib/i18n';
import {
  acknowledgeNotice,
  dictationLang,
  getRecognitionCtor,
  noticeAcknowledged,
  spliceDictation,
  startDictation,
  type DictationError,
  type DictationSession,
} from './dictation';
import styles from './chat.module.css';

interface Props {
  listening: boolean;
  onListeningChange: (listening: boolean) => void;
  starterDraft?: string | null;
  showStarters?: boolean;
  value: string;
  onChange: (text: string) => void;
  onSend: () => void;
  onStop: () => void;
  generating: boolean;
  /** Why Send is unavailable; null when sending is allowed. */
  disabledReason: string | null;
  /** The blank-draft reason is announced but not shown, so the hint stays visible. */
  blankReason: string;
  /** Model chip shown in the composer's bottom row. */
  modelSlot: ReactNode;
  /** "+" attach button, first in the bottom row. */
  attachSlot?: ReactNode;
  /** Attachment chips, above the text area. */
  topSlot?: ReactNode;
  /** T127: floats just above the docked composer (the "latest message" button). */
  aboveSlot?: ReactNode;
}

const COUNTER_FROM = Math.floor(LIMITS.promptMaxChars * 0.8);

/**
 * Docked composer card: auto-growing text area, then model chip, one status
 * line (error, reason, counter or hint) and the icon-only Send/Stop button.
 * Enter sends outside IME composition; Shift+Enter adds a line.
 */
export function Composer({
  listening,
  onListeningChange,
  starterDraft,
  showStarters,
  value,
  onChange,
  onSend,
  onStop,
  generating,
  disabledReason,
  blankReason,
  modelSlot,
  attachSlot,
  topSlot,
  aboveSlot,
}: Props) {
  const { t, formatNumber, locale } = useI18n();
  const inputId = useId();
  const statusId = useId();
  const dictationErrorId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Feature-detected once: browsers without speech recognition get no mic control at all (R28).
  const [Recognition] = useState(() => getRecognitionCtor(typeof window === 'undefined' ? {} : window));
  const [dictationError, setDictationError] = useState<DictationError | null>(null);
  const [noticeOpen, setNoticeOpen] = useState(false);
  const session = useRef<DictationSession | null>(null);
  const valueRef = useRef(value);
  valueRef.current = value;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  // Leaving the screen ends dictation without touching the draft.
  useEffect(() => () => session.current?.abort(), []);

  const length = Array.from(value).length;
  const tooLong = length > LIMITS.promptMaxChars;
  const blocked = Boolean(disabledReason) || tooLong || listening;

  const beginDictation = () => {
    if (!Recognition) return;
    setDictationError(null);
    const draft = valueRef.current;
    const el = inputRef.current;
    const start = el?.selectionStart ?? draft.length;
    const end = el?.selectionEnd ?? draft.length;
    const before = draft.slice(0, start);
    const after = draft.slice(end);
    let committed = '';
    let unmounted = false;
    onListeningChange(true);
    const handle = startDictation(Recognition, dictationLang(locale), {
      onText: (finalText, interim) => {
        committed = finalText;
        onChangeRef.current(
          spliceDictation(before, [finalText, interim].filter(Boolean).join(' '), after).text,
        );
      },
      onError: (error) => setDictationError(error),
      onEnd: () => {
        session.current = null;
        if (unmounted) return;
        // Only recognised (final) text stays; an unfinished guess is dropped. Never sent automatically.
        const { text, caret } = spliceDictation(before, committed, after);
        onChangeRef.current(text);
        onListeningChange(false);
        requestAnimationFrame(() => {
          const input = inputRef.current;
          if (!input) return;
          input.focus();
          input.setSelectionRange(caret, caret);
        });
      },
    });
    session.current = {
      stop: handle.stop,
      abort: () => {
        unmounted = true;
        handle.abort();
      },
    };
  };

  const onMic = () => {
    if (listening) {
      session.current?.stop();
      return;
    }
    if (!noticeAcknowledged()) {
      setNoticeOpen(true);
      return;
    }
    beginDictation();
  };

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    // Never send while an input method is composing (Bengali/IME keyboards).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!generating && !blocked) onSend();
  };

  const counter =
    length >= COUNTER_FROM
      ? t('chat.counter', { count: formatNumber(length), max: formatNumber(LIMITS.promptMaxChars) })
      : '';
  // While generating, the Stop button already says what is happening; the busy reason stays hidden.
  const visibleReason = listening
    ? ''
    : !generating && disabledReason && disabledReason !== blankReason
      ? disabledReason
      : '';

  return (
    <>
      <form
        className={styles.composer}
        onSubmit={(event) => {
          event.preventDefault();
          if (!generating && !blocked) onSend();
        }}
      >
        {aboveSlot ? <div className={styles.composerAbove}>{aboveSlot}</div> : null}
        <div className={`${styles.composerCard} ${tooLong ? styles.composerInvalid : ''}`}>
          {topSlot}
          <label htmlFor={inputId} className="visually-hidden">
            {t('chat.composerLabel')}
          </label>
          <textarea
            ref={inputRef}
            id={inputId}
            data-composer-input=""
            className={styles.composerInput}
            value={value}
            rows={1}
            placeholder={t('chat.composerPlaceholder')}
            aria-invalid={tooLong || undefined}
            aria-describedby={dictationError ? `${statusId} ${dictationErrorId}` : statusId}
            readOnly={listening}
            onChange={(e) => onChange(e.target.value)}
            onKeyDown={onKeyDown}
          />
          <div className={styles.composerBar}>
            <div className={styles.composerLeft}>
              {attachSlot}
              {modelSlot}
            </div>
            <div className={styles.composerRight}>
              {Recognition ? (
                <Button
                  iconOnly
                  variant={listening ? 'primary' : 'secondary'}
                  className={styles.micButton}
                  aria-label={listening ? t('dictation.stop') : t('dictation.start')}
                  aria-pressed={listening}
                  onClick={onMic}
                >
                  <Icon name={listening ? 'stop' : 'mic'} />
                </Button>
              ) : null}
              {generating ? (
                <Button
                  iconOnly
                  variant="danger"
                  className={styles.sendButton}
                  aria-label={t('action.stop')}
                  onClick={onStop}
                >
                  <Icon name="stop" />
                </Button>
              ) : (
                <Button
                  iconOnly
                  type="submit"
                  variant="primary"
                  className={styles.sendButton}
                  aria-label={t('action.send')}
                  aria-describedby={statusId}
                  disabled={blocked}
                >
                  <Icon name="up" />
                </Button>
              )}
            </div>
          </div>
        </div>
        <span id={statusId} className={styles.composerStatus} aria-live="polite">
          {listening ? <span>{t('dictation.listening')}</span> : null}
          {tooLong ? (
            <span className={styles.composerError}>
              {t('chat.tooLong', { max: formatNumber(LIMITS.promptMaxChars) })}
            </span>
          ) : null}
          {visibleReason ? <span>{visibleReason}</span> : null}
          {counter ? <span>{counter}</span> : null}
          {!generating && !listening && !tooLong && !visibleReason && !counter ? (
            <span className={styles.composerHint}>{t('chat.composerHint')}</span>
          ) : null}
          {disabledReason === blankReason && !listening ? (
            <span className="visually-hidden">{blankReason}</span>
          ) : null}
          {listening ? <span className="visually-hidden">{t('dictation.sendBlocked')}</span> : null}
        </span>
        {dictationError ? (
          <p id={dictationErrorId} className={styles.dictationError} role="alert">
            <Icon name="warning" size={16} /> {t(`dictation.error.${dictationError}`)}
          </p>
        ) : null}
      </form>
      {showStarters && !listening && !generating ? (
        <div className={styles.starters} hidden={value !== ''} role="group" aria-label={t('starter.title')}>
          {(['excel', 'data', 'email', 'summary'] as const).map((key) => (
            <button
              type="button"
              key={key}
              onClick={() => {
                onChange(key === 'excel' && starterDraft ? starterDraft : t(`starter.${key}Text`));
                inputRef.current?.focus();
              }}
            >
              <Icon name={key === 'excel' && starterDraft ? 'edit' : key} size={18} />
              {key === 'excel' && starterDraft ? t('launch.prepare') : t(`starter.${key}`)}
            </button>
          ))}
        </div>
      ) : null}
      <ConfirmDialog
        open={noticeOpen}
        heading={t('dictation.noticeTitle')}
        description={t('dictation.noticeBody')}
        confirmLabel={t('dictation.noticeAccept')}
        onCancel={() => setNoticeOpen(false)}
        onConfirm={() => {
          acknowledgeNotice();
          setNoticeOpen(false);
          beginDictation();
        }}
      />
    </>
  );
}
