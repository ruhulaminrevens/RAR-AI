import { useEffect, useRef } from 'react';

/**
 * Durable updates without push (docs/02_AppFlow.md "Updates, notification limits"): a phone
 * tab that was hidden or offline misses the 5-second poll, so the moment the page becomes
 * visible, gets focus or the network returns it asks once for the latest snapshot. Nothing
 * runs while the tab is hidden, and two signals in the same second count as one.
 */
export function useCatchUp(refresh: () => void | Promise<void>, active: boolean): void {
  const last = useRef(0);
  useEffect(() => {
    if (!active) return undefined;
    const catchUp = () => {
      if (document.visibilityState !== 'visible') return;
      const now = Date.now();
      if (now - last.current < 1000) return;
      last.current = now;
      void refresh();
    };
    document.addEventListener('visibilitychange', catchUp);
    window.addEventListener('focus', catchUp);
    window.addEventListener('online', catchUp);
    return () => {
      document.removeEventListener('visibilitychange', catchUp);
      window.removeEventListener('focus', catchUp);
      window.removeEventListener('online', catchUp);
    };
  }, [refresh, active]);
}
