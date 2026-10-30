import type { Locale } from '../../../shared/contracts/settings';
import { bn } from './bn';
import { en, type MessageKey } from './en';

export type { MessageKey };

export const DICTIONARIES: Record<Locale, Record<MessageKey, string>> = { bn, en };

/** Replaces `{name}` placeholders; unknown placeholders are left visible rather than guessed. */
export function translate(
  locale: Locale,
  key: MessageKey,
  values: Record<string, string | number> = {},
): string {
  const template = DICTIONARIES[locale][key];
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in values ? String(values[name]) : match,
  );
}

/** Locale-aware number formatting (Bengali digits for bn). */
export function formatNumber(locale: Locale, value: number): string {
  return new Intl.NumberFormat(locale === 'bn' ? 'bn-BD' : 'en-US').format(value);
}

/** Persisted timestamps are UTC ms; display defaults to Asia/Dhaka (docs/03_UI_Spec.md). */
export function formatDateTime(locale: Locale, utcMs: number, timeZone = 'Asia/Dhaka'): string {
  return new Intl.DateTimeFormat(locale === 'bn' ? 'bn-BD' : 'en-GB', {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(utcMs));
}

export function isMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(DICTIONARIES.en, key);
}

/** Localized message for an API/turn error code, falling back to a generic message. */
export function errorKey(code: string | null | undefined): MessageKey {
  const key = `error.${code ?? 'UNKNOWN'}`;
  return isMessageKey(key) ? key : 'error.UNKNOWN';
}
