import { createContext, useCallback, useContext, useMemo, type ReactNode } from 'react';
import type { Locale } from '../../../shared/contracts/settings';
import { formatDateTime, formatNumber, translate, type MessageKey } from '../locales';

interface I18n {
  locale: Locale;
  t: (key: MessageKey, values?: Record<string, string | number>) => string;
  formatNumber: (value: number) => string;
  formatDateTime: (utcMs: number) => string;
}

const I18nContext = createContext<I18n | null>(null);

export function I18nProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  const t = useCallback(
    (key: MessageKey, values?: Record<string, string | number>) => translate(locale, key, values),
    [locale],
  );
  const value = useMemo<I18n>(
    () => ({
      locale,
      t,
      formatNumber: (n) => formatNumber(locale, n),
      formatDateTime: (ms) => formatDateTime(locale, ms),
    }),
    [locale, t],
  );
  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18n {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used inside I18nProvider');
  return ctx;
}
