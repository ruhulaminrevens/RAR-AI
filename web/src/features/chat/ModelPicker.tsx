import type { ModelEntry } from '../../../../shared/contracts/models';
import { Button } from '../../components/Button';
import { Select } from '../../components/Field';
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

/** One selected verified-free model (native select), visible provider and Free badge. */
export function ModelPicker({ models, failed, value, onChange, onRetry, disabled }: Props) {
  const { t } = useI18n();
  if (failed || (models && models.length === 0)) {
    return (
      <div className={styles.modelRow}>
        <p className={styles.muted}>{t('model.unavailable')}</p>
        <Button onClick={onRetry}>{t('model.retry')}</Button>
      </div>
    );
  }
  const selected = models?.find((m) => m.id === value);
  return (
    <div className={styles.modelRow}>
      <div className={styles.modelSelect}>
        <Select
          label={t('model.label')}
          value={value}
          disabled={disabled || !models}
          onChange={(e) => onChange(e.target.value)}
        >
          {(models ?? []).map((m) => (
            <option key={m.id} value={m.id}>
              {m.label}
            </option>
          ))}
        </Select>
      </div>
      {selected ? (
        <p className={styles.modelMeta}>
          <span className={styles.badge}>{t('model.free')}</span>
          <span>{t('model.provider', { provider: 'OpenRouter' })}</span>
          <code>{selected.id}</code>
        </p>
      ) : null}
    </div>
  );
}
