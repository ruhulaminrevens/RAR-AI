import { useEffect } from 'react';
import styles from './controls.module.css';

/** Success notices only: polite live region, auto-hides after 4 seconds. Failures stay inline. */
export const TOAST_MS = 4000;

export function StatusToast({ message, onDone }: { message: string | null; onDone: () => void }) {
  useEffect(() => {
    if (!message) return undefined;
    const timer = setTimeout(onDone, TOAST_MS);
    return () => clearTimeout(timer);
  }, [message, onDone]);
  return (
    <div className={styles.toastRegion} role="status" aria-live="polite">
      {message ? <div className={styles.toast}>{message}</div> : null}
    </div>
  );
}
