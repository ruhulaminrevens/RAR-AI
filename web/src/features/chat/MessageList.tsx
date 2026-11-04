import { useEffect, useRef } from 'react';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Markdown } from '../../components/Markdown';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import type { AttachmentMeta } from '../../../../shared/contracts/conversations';
import { typeLabel, useFormatBytes } from '../attachments/AttachControls';
import attachStyles from '../attachments/attachments.module.css';
import { formatUsdApprox } from '../../lib/money';
import type { BillingInfo } from './chatApi';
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
  attachments?: AttachmentMeta[];
  /** Paid answer cost (R32); undefined while unknown, null for a free answer. */
  billing?: BillingInfo | null;
  /** Paid notice shown while this tab generates (ask confirmation accepted, or auto fallback). */
  notice?: string;
}

function SentAttachments({ list }: { list: AttachmentMeta[] }) {
  const { t, formatNumber } = useI18n();
  const formatBytes = useFormatBytes();
  return (
    <ul className={attachStyles.sentList} aria-label={t('attach.listLabel')}>
      {list.map((a) => (
        <li key={a.id} className={attachStyles.sentChip} title={a.name}>
          <Icon name={a.kind === 'image' ? 'image' : 'file'} size={14} />
          {a.kind === 'image' ? (
            // The photo itself is never kept: a placeholder with name and size (R30).
            <>
              <span>{t('attach.imageNotStored')}</span>
              <span>
                {a.name} · {formatBytes(a.bytes)}
              </span>
            </>
          ) : (
            <>
              <span>{a.name}</span>
              <span>
                {typeLabel(t, a.mime, a.name)} · {formatBytes(a.bytes)} ·{' '}
                {t('attach.chars', { chars: formatNumber(a.chars) })}
              </span>
            </>
          )}
        </li>
      ))}
    </ul>
  );
}

function CopyButton({ text, onResult }: { text: string; onResult: (ok: boolean) => void }) {
  const { t } = useI18n();
  return (
    <Button
      iconOnly
      className={styles.metaButton}
      aria-label={t('action.copy')}
      onClick={() => {
        navigator.clipboard.writeText(text).then(
          () => onResult(true),
          () => onResult(false),
        );
      }}
    >
      <Icon name="copy" size={18} />
    </Button>
  );
}

interface Props {
  turns: DisplayTurn[];
  onCopied: (ok: boolean) => void;
  onRetry: (turn: DisplayTurn) => void;
  retryDisabledReason: string | null;
  /** Opens the editable "Save to memory" dialog with the owner's prompt. */
  onRemember?: (text: string) => void;
}

/** User prompts as plain text; assistant output through safe Markdown only. */
export function MessageList({ turns, onCopied, onRetry, retryDisabledReason, onRemember }: Props) {
  const { t, locale } = useI18n();
  const lastRetryable = turns.at(-1);
  const endRef = useRef<HTMLLIElement>(null);
  // Show the latest exchange (not the top of a long thread) when turns load or a new turn starts.
  useEffect(() => {
    endRef.current?.scrollIntoView?.({ block: 'end' });
  }, [turns.length]);
  return (
    <ol className={styles.messages} aria-label={t('chat.messages')}>
      {turns.map((turn) => {
        const streaming =
          turn.status === 'streaming' || turn.status === 'accepted' || turn.status === 'dispatching';
        const failed = turn.status === 'failed' || turn.status === 'interrupted';
        return (
          <li key={turn.id} className={styles.turn} ref={turn === lastRetryable ? endRef : undefined}>
            <article className={styles.user}>
              <h2 className="visually-hidden">{t('chat.you')}</h2>
              <p className={styles.userText}>{turn.input}</p>
              {turn.attachments && turn.attachments.length > 0 ? (
                <SentAttachments list={turn.attachments} />
              ) : null}
            </article>
            <article className={styles.assistant} aria-busy={streaming || undefined}>
              <h2 className="visually-hidden">{t('chat.assistant')}</h2>
              {turn.output ? <Markdown text={turn.output} /> : null}
              {turn.notice && streaming ? (
                <p className={styles.turnStatus}>
                  <Icon name="info" /> {turn.notice}
                </p>
              ) : null}
              {streaming && !turn.output ? (
                <p className={styles.thinking}>
                  <span className={styles.pulse} aria-hidden="true" />
                  {t('chat.generating')}
                </p>
              ) : null}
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
                    className={styles.retryButton}
                    onClick={() => onRetry(turn)}
                    disabled={Boolean(retryDisabledReason)}
                    {...(retryDisabledReason ? { disabledReason: retryDisabledReason } : {})}
                  >
                    <Icon name="refresh" size={18} />
                    {t('action.retry')}
                  </Button>
                  <span className={styles.muted}>{t('chat.retryHint')}</span>
                </div>
              ) : null}
              {turn.model || turn.output ? (
                <div className={styles.meta}>
                  {turn.output ? <CopyButton text={turn.output} onResult={onCopied} /> : null}
                  {onRemember && turn.status === 'completed' ? (
                    <Button
                      iconOnly
                      className={styles.metaButton}
                      aria-label={t('memory.remember')}
                      onClick={() => onRemember(turn.input)}
                    >
                      <Icon name="bookmark" size={18} />
                    </Button>
                  ) : null}
                  {turn.model ? <span className={styles.modelName}>{turn.model}</span> : null}
                  {turn.status === 'completed' && turn.billing !== undefined ? (
                    <span className={turn.billing ? styles.paidLabel : styles.modelName}>
                      {turn.billing
                        ? t('paid.label', {
                            cost: formatUsdApprox(
                              locale,
                              turn.billing.actualMicroUsd ?? turn.billing.estimateMicroUsd,
                            ),
                          })
                        : t('paid.labelFree')}
                    </span>
                  ) : null}
                </div>
              ) : null}
            </article>
          </li>
        );
      })}
    </ol>
  );
}
