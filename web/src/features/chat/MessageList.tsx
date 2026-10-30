import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Markdown } from '../../components/Markdown';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import styles from './chat.module.css';

export interface DisplayTurn {
  id: string;
  input: string;
  output: string;
  /** Server status, or `streaming` while this tab is receiving deltas. */
  status: 'accepted' | 'dispatching' | 'completed' | 'failed' | 'interrupted' | 'streaming';
  errorCode: string | null;
  model: string | null;
  /** Visible text exists only in this tab's memory (not persisted). */
  unsaved: boolean;
}

function CopyButton({ text, onResult }: { text: string; onResult: (ok: boolean) => void }) {
  const { t } = useI18n();
  return (
    <Button
      iconOnly
      aria-label={t('action.copy')}
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => onResult(true),
          () => onResult(false),
        );
      }}
    >
      <Icon name="copy" />
    </Button>
  );
}

interface Props {
  turns: DisplayTurn[];
  onCopied: (ok: boolean) => void;
  onRetry: (turn: DisplayTurn) => void;
  retryDisabledReason: string | null;
}

/** User prompts as plain text; assistant output through safe Markdown only. */
export function MessageList({ turns, onCopied, onRetry, retryDisabledReason }: Props) {
  const { t } = useI18n();
  const lastRetryable = turns.at(-1);
  return (
    <ol className={styles.messages} aria-label={t('chat.messages')}>
      {turns.map((turn) => {
        const streaming =
          turn.status === 'streaming' || turn.status === 'accepted' || turn.status === 'dispatching';
        const failed = turn.status === 'failed' || turn.status === 'interrupted';
        return (
          <li key={turn.id} className={styles.turn}>
            <article className={`${styles.bubble} ${styles.user}`}>
              <header className={styles.bubbleHead}>
                <span className={styles.role}>{t('chat.you')}</span>
                <CopyButton text={turn.input} onResult={onCopied} />
              </header>
              <p className={styles.userText}>{turn.input}</p>
            </article>
            <article className={`${styles.bubble} ${styles.assistant}`} aria-busy={streaming || undefined}>
              <header className={styles.bubbleHead}>
                <span className={styles.role}>
                  {t('chat.assistant')}
                  {turn.model ? <span className={styles.modelName}> · {turn.model}</span> : null}
                </span>
                {turn.output ? <CopyButton text={turn.output} onResult={onCopied} /> : null}
              </header>
              {turn.output ? <Markdown text={turn.output} /> : null}
              {streaming && !turn.output ? <p className={styles.muted}>{t('chat.generating')}</p> : null}
              {failed ? (
                <p className={styles.turnStatus}>
                  <Icon name="warning" /> {t('chat.notCompleted')}: {t(errorKey(turn.errorCode))}
                </p>
              ) : null}
              {turn.unsaved ? (
                <p className={styles.turnStatus}>
                  <Icon name="warning" /> {t('chat.unsaved')}
                </p>
              ) : null}
              {failed && turn === lastRetryable ? (
                <div className={styles.retryRow}>
                  <Button
                    onClick={() => onRetry(turn)}
                    disabled={Boolean(retryDisabledReason)}
                    {...(retryDisabledReason ? { disabledReason: retryDisabledReason } : {})}
                  >
                    {t('action.retry')}
                  </Button>
                  <span className={styles.muted}>{t('chat.retryHint')}</span>
                </div>
              ) : null}
            </article>
          </li>
        );
      })}
    </ol>
  );
}
