import { useId, type KeyboardEvent, type ReactNode } from 'react';
import { LIMITS } from '../../../../shared/limits';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { useI18n } from '../../lib/i18n';
import styles from './chat.module.css';

interface Props {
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
}

const COUNTER_FROM = Math.floor(LIMITS.promptMaxChars * 0.8);

/**
 * Docked composer card: auto-growing text area, then model chip, one status
 * line (error, reason, counter or hint) and the icon-only Send/Stop button.
 * Enter sends outside IME composition; Shift+Enter adds a line.
 */
export function Composer({
  value,
  onChange,
  onSend,
  onStop,
  generating,
  disabledReason,
  blankReason,
  modelSlot,
}: Props) {
  const { t, formatNumber } = useI18n();
  const inputId = useId();
  const statusId = useId();
  const length = Array.from(value).length;
  const tooLong = length > LIMITS.promptMaxChars;
  const blocked = Boolean(disabledReason) || tooLong;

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
  const visibleReason = !generating && disabledReason && disabledReason !== blankReason ? disabledReason : '';

  return (
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault();
        if (!generating && !blocked) onSend();
      }}
    >
      <div className={`${styles.composerCard} ${tooLong ? styles.composerInvalid : ''}`}>
        <label htmlFor={inputId} className="visually-hidden">
          {t('chat.composerLabel')}
        </label>
        <textarea
          id={inputId}
          className={styles.composerInput}
          value={value}
          rows={1}
          placeholder={t('chat.composerPlaceholder')}
          aria-invalid={tooLong || undefined}
          aria-describedby={statusId}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={onKeyDown}
        />
        <div className={styles.composerBar}>
          {modelSlot}
          <span id={statusId} className={styles.composerStatus} aria-live="polite">
            {tooLong ? (
              <span className={styles.composerError}>
                {t('chat.tooLong', { max: formatNumber(LIMITS.promptMaxChars) })}
              </span>
            ) : null}
            {visibleReason ? <span>{visibleReason}</span> : null}
            {counter ? <span>{counter}</span> : null}
            {!generating && !tooLong && !visibleReason && !counter ? (
              <span className={styles.composerHint}>{t('chat.composerHint')}</span>
            ) : null}
            {disabledReason === blankReason ? <span className="visually-hidden">{blankReason}</span> : null}
          </span>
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
              <Icon name="send" />
            </Button>
          )}
        </div>
      </div>
    </form>
  );
}
