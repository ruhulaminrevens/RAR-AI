import { useId } from 'react';
import type { ModelEntry } from '../../../../shared/contracts/models';
import { Button } from '../../components/Button';
import { useI18n } from '../../lib/i18n';
import styles from './chat.module.css';

interface Props {
  models: ModelEntry[] | null;
  failed: boolean;
  value: string;
  onChange: (id: string) => void;
  onRetry: () => void;
  disabled: boolean;
}

/**
 * Compact model chip inside the composer: one selected verified-free model
 * (native select with an accessible label) plus the Free badge; the full model
 * ID stays in the option text and the select's title.
 */
export function ModelPicker({ models, failed, value, onChange, onRetry, disabled }: Props) {
  const { t } = useI18n();
  const id = useId();
  if (failed || (models && models.length === 0)) {
    return (
      <div className={styles.modelChip}>
        <span className={styles.muted}>{t('model.unavailable')}</span>
        <Button onClick={onRetry}>{t('model.retry')}</Button>
      </div>
    );
  }
  const selected = models?.find((m) => m.id === value);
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
            ? `${selected.label} · ${t('model.provider', { provider: selected.provider_id === 'gemini' ? 'Google Gemini' : 'OpenRouter' })}`
            : undefined
        }
        onChange={(e) => onChange(e.target.value)}
      >
        {(models ?? []).map((m) => (
          <option key={m.id} value={m.id}>
            {m.provider_id === 'gemini' ? `${m.label} · Google` : m.label}
          </option>
        ))}
      </select>
      {selected ? <span className={styles.badge}>{t('model.free')}</span> : null}
    </div>
  );
}
