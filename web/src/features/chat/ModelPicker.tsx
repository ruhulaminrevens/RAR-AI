import { useId, useSyncExternalStore } from 'react';
import type { ModelEntry, PaidModelEntry } from '../../../../shared/contracts/models';
import { Button } from '../../components/Button';
import { useI18n } from '../../lib/i18n';
import styles from './chat.module.css';

const PROVIDER_NAMES = {
  openrouter: 'OpenRouter',
  gemini: 'Google Gemini',
  groq: 'Groq',
  cloudflare: 'Cloudflare Workers AI',
} as const;
const PROVIDER_SHORT = { gemini: 'Google', groq: 'Groq', cloudflare: 'Cloudflare' } as const;

const narrow = () => window.matchMedia('(max-width: 480px)');
function watchWidth(notify: () => void) {
  const media = narrow();
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

interface Props {
  models: ModelEntry[] | null;
  /** T87c: owner-approved paid models, listed after the free ones; empty for members. */
  paidModels?: PaidModelEntry[];
  loading: boolean;
  failed: boolean;
  value: string;
  onChange: (id: string) => void;
  onRetry: () => void;
  disabled: boolean;
}

/**
 * Compact model chip in the chat's top bar (T144): one selected verified-free model
 * (native select with an accessible label) plus the Free badge; the full model
 * ID stays in the option text and the select's title.
 */
export function ModelPicker({
  models,
  paidModels = [],
  loading,
  failed,
  value,
  onChange,
  onRetry,
  disabled,
}: Props) {
  const { t } = useI18n();
  const id = useId();
  const compact = useSyncExternalStore(
    watchWidth,
    () => narrow().matches,
    () => false,
  );
  if (loading) {
    // Plain text, not a live region: the composer's status line is the one place a screen
    // reader hears "loading", so it is announced once.
    return (
      <div className={styles.modelChip}>
        <span className={styles.muted}>{t('model.loading')}</span>
      </div>
    );
  }
  if (failed || (models && models.length === 0)) {
    return (
      <div className={`${styles.modelChip} ${styles.modelFailed}`}>
        <span className={styles.muted}>{t('model.unavailable')}</span>
        <Button onClick={onRetry}>{t('model.retry')}</Button>
      </div>
    );
  }
  const selected = models?.find((m) => m.id === value);
  const selectedPaid = selected ? undefined : paidModels.find((m) => m.id === value);
  return (
    <div className={styles.modelChip}>
      <label htmlFor={id} className="visually-hidden">
        {t('model.label')}
      </label>
      <select
        id={id}
        className={styles.modelSelect}
        value={value}
        disabled={disabled || !models}
        title={
          selected
            ? `${selected.label} · ${t('model.provider', { provider: PROVIDER_NAMES[selected.provider_id] })}`
            : selectedPaid
              ? `${selectedPaid.label} · ${t('model.paid')}`
              : undefined
        }
        onChange={(e) => onChange(e.target.value)}
      >
        {(models ?? []).map((m) => (
          <option key={m.id} value={m.id}>
            {compact && m.id === 'openrouter/free'
              ? 'Router'
              : m.provider_id === 'openrouter'
                ? m.label
                : `${m.label} · ${PROVIDER_SHORT[m.provider_id]}`}
          </option>
        ))}
        {paidModels.length > 0 ? (
          <optgroup label={t('model.paidGroup')}>
            {paidModels.map((m) => (
              <option key={m.id} value={m.id}>
                {`${m.label} · ${t('model.paid')}`}
              </option>
            ))}
          </optgroup>
        ) : null}
      </select>
      {selected ? <span className={styles.badge}>{t('model.free')}</span> : null}
      {selectedPaid ? <span className={`${styles.badge} ${styles.badgePaid}`}>{t('model.paid')}</span> : null}
    </div>
  );
}
