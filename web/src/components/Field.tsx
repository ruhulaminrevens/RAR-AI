import {
  useId,
  type InputHTMLAttributes,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react';
import styles from './controls.module.css';

interface FieldShellProps {
  label: string;
  hint?: string;
  error?: string;
  /** Label on the left, control on the right (settings rows). */
  inline?: boolean;
  children: (ids: { inputId: string; describedBy: string | undefined; invalid: boolean }) => ReactNode;
}

/** Visible label, hint and inline error linked with aria-describedby (placeholder never replaces the label). */
function FieldShell({ label, hint, error, inline, children }: FieldShellProps) {
  const inputId = useId();
  const hintId = useId();
  const errorId = useId();
  const describedBy = [hint ? hintId : '', error ? errorId : ''].filter(Boolean).join(' ') || undefined;
  return (
    <div className={`${styles.field} ${inline ? styles.fieldInline : ''}`}>
      <label htmlFor={inputId} className={styles.label}>
        {label}
      </label>
      {children({ inputId, describedBy, invalid: Boolean(error) })}
      {hint ? (
        <span id={hintId} className={styles.hint}>
          {hint}
        </span>
      ) : null}
      {error ? (
        <span id={errorId} className={styles.error}>
          {error}
        </span>
      ) : null}
    </div>
  );
}

type Common = { label: string; hint?: string; error?: string };

export function TextInput({ label, hint, error, ...rest }: Common & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <FieldShell label={label} {...(hint ? { hint } : {})} {...(error ? { error } : {})}>
      {({ inputId, describedBy, invalid }) => (
        <input
          {...rest}
          id={inputId}
          className={`${styles.input} ${invalid ? styles.invalid : ''}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
      )}
    </FieldShell>
  );
}

export function TextArea({
  label,
  hint,
  error,
  ...rest
}: Common & TextareaHTMLAttributes<HTMLTextAreaElement> & { ref?: Ref<HTMLTextAreaElement> }) {
  return (
    <FieldShell label={label} {...(hint ? { hint } : {})} {...(error ? { error } : {})}>
      {({ inputId, describedBy, invalid }) => (
        <textarea
          {...rest}
          id={inputId}
          className={`${styles.input} ${styles.textarea} ${invalid ? styles.invalid : ''}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        />
      )}
    </FieldShell>
  );
}

export function Select({
  label,
  hint,
  error,
  inline = false,
  children,
  ...rest
}: Common & { inline?: boolean } & SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <FieldShell label={label} inline={inline} {...(hint ? { hint } : {})} {...(error ? { error } : {})}>
      {({ inputId, describedBy, invalid }) => (
        <select
          {...rest}
          id={inputId}
          className={`${styles.input} ${invalid ? styles.invalid : ''}`}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
        >
          {children}
        </select>
      )}
    </FieldShell>
  );
}
