import { useRef, useState } from 'react';
import { maskSecrets } from '../../../../shared/router/dataClass';
import { useI18n } from '../../lib/i18n';
import { SecretWarning } from '../chat/SecretWarningPanel';
import { checkOutgoing, type SecretWarningState } from '../chat/secretWarning';

/** Check on Save, never while typing. A mask is an edit and needs a fresh Save. */
export function useMemoryGuard(text: string, change: (value: string) => void) {
  const { t } = useI18n();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [warning, setWarning] = useState<SecretWarningState | null>(null);
  const clear = () => setWarning(null);
  const edit = () => {
    clear();
    ref.current?.focus();
  };
  const update = (value: string) => {
    clear();
    change(value);
  };
  return {
    ref,
    update,
    clear,
    allowed() {
      const hit = checkOutgoing(text.trim(), []);
      setWarning(hit);
      return hit === null;
    },
    panel: warning ? (
      <SecretWarning
        state={warning}
        onEdit={edit}
        onCancel={edit}
        onMask={() => {
          update(maskSecrets(text, t('secret.maskLabel')).text);
          edit();
        }}
      />
    ) : null,
  };
}
