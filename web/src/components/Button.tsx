import { useId, type ButtonHTMLAttributes, type ReactNode, type Ref } from 'react';
import styles from './controls.module.css';

export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> {
  variant?: 'primary' | 'secondary' | 'danger';
  /** Icon-only buttons still need a visible tooltip and accessible name. */
  iconOnly?: boolean;
  loading?: boolean;
  /** Shown next to a disabled button: no disabled control without a reason. */
  disabledReason?: string;
  children: ReactNode;
  ref?: Ref<HTMLButtonElement>;
}

export function Button({
  variant = 'secondary',
  iconOnly = false,
  loading = false,
  disabledReason,
  disabled,
  children,
  className,
  type = 'button',
  ref,
  ...rest
}: ButtonProps) {
  const reasonId = useId();
  const isDisabled = disabled ?? false;
  const classes = [styles.button, styles[variant], iconOnly ? styles.iconOnly : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <>
      <button
        {...rest}
        ref={ref}
        type={type}
        className={classes}
        disabled={isDisabled}
        aria-busy={loading || undefined}
        aria-describedby={isDisabled && disabledReason ? reasonId : rest['aria-describedby']}
        title={iconOnly ? (rest['aria-label'] ?? rest.title) : rest.title}
      >
        {loading ? <span className={styles.spinner} aria-hidden="true" /> : null}
        {children}
      </button>
      {isDisabled && disabledReason ? (
        <span id={reasonId} className={styles.reason}>
          {disabledReason}
        </span>
      ) : null}
    </>
  );
}
