import { useEffect, useId, useRef, type ReactNode } from 'react';
import { useI18n } from '../lib/i18n';
import { Button } from './Button';
import styles from './controls.module.css';

interface ConfirmDialogProps {
  open: boolean;
  heading: string;
  description: ReactNode;
  confirmLabel: string;
  destructive?: boolean;
  /** While submitting, Escape and Cancel cannot dismiss the dialog. */
  busy?: boolean;
  /** Which button gets focus on open; defaults to Cancel for destructive dialogs, else the confirm button. */
  initialFocus?: 'cancel' | 'confirm';
  onConfirm: () => void;
  onCancel: () => void;
  children?: ReactNode;
}

/**
 * Native modal <dialog>: the browser provides the focus trap and inert
 * background; background taps never dismiss it. Focus starts on Cancel for
 * destructive dialogs and returns to the opener on close (docs/03_UI_Spec.md).
 */
export function ConfirmDialog({
  open,
  heading,
  description,
  confirmLabel,
  destructive = false,
  busy = false,
  initialFocus,
  onConfirm,
  onCancel,
  children,
}: ConfirmDialogProps) {
  const { t } = useI18n();
  const ref = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const opener = useRef<Element | null>(null);
  const headingId = useId();
  const descriptionId = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      opener.current = document.activeElement;
      dialog.showModal();
      const focusCancel = initialFocus ? initialFocus === 'cancel' : destructive;
      (focusCancel ? cancelRef.current : confirmRef.current)?.focus();
    } else if (!open && dialog.open) {
      dialog.close();
      if (opener.current instanceof HTMLElement) opener.current.focus();
    }
  }, [open, destructive, initialFocus]);

  return (
    <dialog
      ref={ref}
      className={styles.dialog}
      aria-labelledby={headingId}
      aria-describedby={descriptionId}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <h2 id={headingId}>{heading}</h2>
      <div id={descriptionId} className={styles.dialogDescription}>
        {description}
      </div>
      {children}
      <div className={styles.actions}>
        <Button onClick={onCancel} disabled={busy} ref={cancelRef}>
          {t('action.cancel')}
        </Button>
        <Button
          variant={destructive ? 'danger' : 'primary'}
          onClick={onConfirm}
          loading={busy}
          disabled={busy}
          ref={confirmRef}
        >
          {confirmLabel}
        </Button>
      </div>
    </dialog>
  );
}
