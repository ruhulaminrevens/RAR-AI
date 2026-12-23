import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent } from 'react';
import type { ModelEntry, PaidModelEntry } from '../../../../shared/contracts/models';
import { Button } from '../../components/Button';
import { useI18n } from '../../lib/i18n';
import { AUTO_MODEL, shortModelName } from './autoModel';
import styles from './chat.module.css';

const PROVIDERS = {
  openrouter: 'OpenRouter',
  gemini: 'Google',
  groq: 'Groq',
  cloudflare: 'Cloudflare',
} as const;

interface Props {
  models: ModelEntry[] | null;
  /** T87c: owner-approved paid models, listed after the free ones; empty for members. */
  paidModels?: PaidModelEntry[];
  loading: boolean;
  failed: boolean;
  /** A model ID, or AUTO_MODEL. */
  value: string;
  onChange: (id: string) => void;
  onRetry: () => void;
  disabled: boolean;
}

interface Choice {
  id: string;
  name: string;
  detail: string;
  paid: boolean;
}

/**
 * Model button under the text box (T146) with the app's own compact list (T150; the phone's native
 * list was a large grey dialog). Select-only combobox: arrows, Home/End, Enter, Escape.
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
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef<HTMLLIElement>(null);

  useEffect(() => {
    if (open) activeRef.current?.scrollIntoView({ block: 'nearest' });
  }, [open, active]);
  useEffect(() => {
    if (disabled) setOpen(false);
  }, [disabled]);
  useEffect(() => {
    if (!open) return undefined;
    const outside = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', outside);
    return () => document.removeEventListener('pointerdown', outside);
  }, [open]);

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

  const free = models ?? [];
  const choices: Choice[] = [
    ...(free.length > 1 || value === AUTO_MODEL
      ? [{ id: AUTO_MODEL, name: t('model.auto'), detail: t('model.autoHint'), paid: false }]
      : []),
    ...free.map((m) => ({
      id: m.id,
      name: shortModelName(m),
      detail: PROVIDERS[m.provider_id],
      paid: false,
    })),
    ...paidModels.map((m) => ({ id: m.id, name: m.label, detail: t('model.paid'), paid: true })),
  ];
  const at = choices.findIndex((c) => c.id === value);
  const selected = choices[at];
  const optionId = (i: number) => `${id}-${i}`;

  const show = () => {
    setActive(Math.max(at, 0));
    setOpen(true);
  };
  const pick = (choice: Choice | undefined) => {
    setOpen(false);
    if (choice && choice.id !== value) onChange(choice.id);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const { key } = event;
    if (key === 'Tab') return setOpen(false);
    if (!open) {
      if (key !== 'ArrowDown' && key !== 'ArrowUp') return; // Enter and Space click the button
      event.preventDefault();
      return show();
    }
    const last = choices.length - 1;
    const moves: Record<string, number> = {
      ArrowDown: Math.min(active + 1, last),
      ArrowUp: Math.max(active - 1, 0),
      Home: 0,
      End: last,
    };
    const next = moves[key];
    if (next !== undefined) setActive(next);
    else if (key === 'Enter' || key === ' ') pick(choices[active]);
    else if (key === 'Escape') setOpen(false);
    else return;
    event.preventDefault();
  };

  return (
    <div className={styles.modelChip} ref={rootRef}>
      <button
        type="button"
        role="combobox"
        className={styles.modelButton}
        aria-label={t('model.label')}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={`${id}-list`}
        aria-activedescendant={open ? optionId(active) : undefined}
        data-value={value}
        title={selected ? `${selected.name} · ${selected.detail}` : undefined}
        disabled={disabled || !models}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={onKeyDown}
        onBlur={() => setOpen(false)}
      >
        <span>{selected?.name}</span>
      </button>
      {selected ? (
        <span className={`${styles.badge} ${selected.paid ? styles.badgePaid : ''}`}>
          {t(selected.paid ? 'model.paid' : 'model.free')}
        </span>
      ) : null}
      <ul
        id={`${id}-list`}
        role="listbox"
        aria-label={t('model.label')}
        className={styles.modelList}
        hidden={!open}
        // Keeps the focus on the button, so a tap on the list is not a blur that closes it first.
        onPointerDown={(event) => event.preventDefault()}
        onMouseDown={(event) => event.preventDefault()}
      >
        {open
          ? choices.map((c, i) => (
              <Fragment key={c.id}>
                {c.paid && !choices[i - 1]?.paid ? (
                  <li role="presentation" className={styles.modelGroup}>
                    {t('model.paidGroup')}
                  </li>
                ) : null}
                <li
                  ref={i === active ? activeRef : undefined}
                  id={optionId(i)}
                  role="option"
                  aria-selected={c.id === value}
                  data-active={i === active || undefined}
                  className={styles.modelOption}
                  onClick={() => pick(c)}
                >
                  <span>{c.name}</span>
                  <small>{c.detail}</small>
                </li>
              </Fragment>
            ))
          : null}
      </ul>
    </div>
  );
}
