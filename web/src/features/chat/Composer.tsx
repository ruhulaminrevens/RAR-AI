import type { KeyboardEvent } from 'react';
import { LIMITS } from '../../../../shared/limits';
import { Button } from '../../components/Button';
import { TextArea } from '../../components/Field';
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
}

const COUNTER_FROM = Math.floor(LIMITS.promptMaxChars * 0.8);

/** IME-aware composer: Enter sends outside composition, Shift+Enter adds a line; Stop replaces Send. */
export function Composer({ value, onChange, onSend, onStop, generating, disabledReason }: Props) {
  const { t, formatNumber } = useI18n();
  const length = Array.from(value).length;
  const tooLong = length > LIMITS.promptMaxChars;

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== 'Enter' || event.shiftKey) return;
    // Never send while an input method is composing (Bengali/IME keyboards).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    event.preventDefault();
    if (!generating && !disabledReason && !tooLong) onSend();
  };

  return (
    <form
      className={styles.composer}
      onSubmit={(event) => {
        event.preventDefault();
        if (!generating && !disabledReason && !tooLong) onSend();
      }}
    >
      <TextArea
        label={t('chat.composerLabel')}
        hint={t('chat.composerHint')}
        {...(tooLong ? { error: t('chat.tooLong', { max: formatNumber(LIMITS.promptMaxChars) }) } : {})}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onKeyDown}
        rows={3}
      />
      <div className={styles.composerBar}>
        <span className={styles.counter} aria-live="polite">
          {length >= COUNTER_FROM
            ? t('chat.counter', { count: formatNumber(length), max: formatNumber(LIMITS.promptMaxChars) })
            : ''}
        </span>
        {generating ? (
          <Button variant="danger" onClick={onStop}>
            <Icon name="stop" /> {t('action.stop')}
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            disabled={Boolean(disabledReason) || tooLong}
            {...(disabledReason ? { disabledReason } : {})}
          >
            <Icon name="send" /> {t('action.send')}
          </Button>
        )}
      </div>
    </form>
  );
}
