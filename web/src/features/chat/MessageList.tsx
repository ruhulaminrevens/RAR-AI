import type { useReadAloud } from './useReadAloud';
import { useState } from 'react';
import { RememberDialog } from '../memory/RememberDialog';
import { MemoryReceipt } from '../memory/MemoryReceipt';
import type { SaveReceipt } from '../memory/memoryApi';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { Markdown } from '../../components/Markdown';
import { useI18n } from '../../lib/i18n';
import { errorKey } from '../../locales';
import type { AttachmentMeta } from '../../../../shared/contracts/conversations';
import { typeLabel, useFormatBytes } from '../attachments/AttachControls';
import attachStyles from '../attachments/attachments.module.css';
import { splitAmounts } from '../../lib/amounts';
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
  /** The model that was asked, which a router model answers through another one. */
  requested?: string;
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
  playback: ReturnType<typeof useReadAloud>;
  listening: boolean;
  turns: DisplayTurn[];
  onCopied: (ok: boolean) => void;
  onRetry: (turn: DisplayTurn) => void;
  retryDisabledReason: string | null;
}

/** User prompts as plain text; assistant output through safe Markdown only. */
export function MessageList({ playback, listening, turns, onCopied, onRetry, retryDisabledReason }: Props) {
  const [remembering, setRemembering] = useState<DisplayTurn | null>(null);
  const [saved, setSaved] = useState<{ turnId: string; receipt: SaveReceipt } | null>(null);
  const { t, locale } = useI18n();
  const lastRetryable = turns.at(-1);
  // T127: scrolling (latest, restore, follow) is handled by useChatScroll in ChatPage.
  return (
    <>
      <ol className={styles.messages} aria-label={t('chat.messages')}>
        {turns.map((turn) => {
          const reading = playback.speaking === turn.id;
          const streaming =
            turn.status === 'streaming' || turn.status === 'accepted' || turn.status === 'dispatching';
          const failed = turn.status === 'failed' || turn.status === 'interrupted';
          return (
            <li key={turn.id} className={styles.turn}>
              <article className={styles.user}>
                <h2 className="visually-hidden">{t('chat.you')}</h2>
                <p className={styles.userText}>
                  {splitAmounts(turn.input).map((part, i) =>
                    part.amount ? <strong key={i}>{part.text}</strong> : part.text,
                  )}
                </p>
                {turn.attachments && turn.attachments.length > 0 ? (
                  <SentAttachments list={turn.attachments} />
                ) : null}
              </article>
              <article className={styles.assistant} aria-busy={streaming || undefined}>
                <h2 className="visually-hidden">{t('chat.assistant')}</h2>
                {turn.output || streaming || failed || turn.unsaved ? (
                  <div className={styles.answer}>
                    {turn.output ? (
                      <div data-answer>
                        <Markdown text={turn.output} />
                      </div>
                    ) : null}
                    {turn.notice && streaming ? (
                      <p className={styles.turnStatus}>
                        <Icon name="info" /> {turn.notice}
                      </p>
                    ) : null}
                    {streaming && !turn.output && !(turn.notice && turn.status === 'accepted') ? (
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
                  </div>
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
                    {turn.status === 'completed' && turn.output && !listening ? (
                      <Button
                        iconOnly
                        className={styles.metaButton}
                        aria-label={t(reading ? 'voice.stop' : 'voice.read')}
                        aria-pressed={reading}
                        onClick={(e) =>
                          playback.toggle(
                            turn.id,
                            e.currentTarget.closest('article')?.querySelector<HTMLElement>('[data-answer]')
                              ?.innerText ?? '',
                          )
                        }
                      >
                        <Icon name={reading ? 'stop' : 'speaker'} size={18} />
                      </Button>
                    ) : null}
                    {turn.status === 'completed' ? (
                      <Button
                        iconOnly
                        className={styles.metaButton}
                        aria-label={t('memory.remember')}
                        onClick={() => setRemembering(turn)}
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
                {playback.unavailable === turn.id && (
                  <p className={styles.turnStatus} role="status">
                    {t('voice.unavailable')}
                  </p>
                )}
                {saved?.turnId === turn.id && (
                  <MemoryReceipt key={saved.receipt.id} receipt={saved.receipt} />
                )}
              </article>
            </li>
          );
        })}
      </ol>
      <RememberDialog
        source={remembering?.input ?? null}
        onClose={() => setRemembering(null)}
        onSaved={(receipt) => {
          if (remembering) setSaved({ turnId: remembering.id, receipt });
          setRemembering(null);
        }}
      />
    </>
  );
}
