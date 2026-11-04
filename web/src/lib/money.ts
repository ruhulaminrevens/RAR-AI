import type { Locale } from '../../../shared/contracts/settings';

/**
 * micro-USD (integers from the server) -> "$0.0012". Small amounts keep up to
 * four decimals so a one-cent answer never shows as $0.00. Digits follow the
 * app language (Bengali digits for bn). These are estimates, never invoices.
 */
export function formatUsd(locale: Locale, microUsd: number): string {
  const usd = microUsd / 1_000_000;
  const digits = usd !== 0 && Math.abs(usd) < 1 ? 4 : 2;
  const n = new Intl.NumberFormat(locale === 'bn' ? 'bn-BD' : 'en-US', {
    minimumFractionDigits: 2,
    maximumFractionDigits: digits,
  }).format(usd);
  return `$${n}`;
}

/**
 * An estimate for display: "~$0.0012", or "<$0.0001" when the amount is above
 * zero but would round to $0.00 (T87: a real paid answer can cost less than that).
 */
export function formatUsdApprox(locale: Locale, microUsd: number): string {
  if (microUsd > 0 && microUsd < 100) return `<${formatUsd(locale, 100)}`;
  return `~${formatUsd(locale, microUsd)}`;
}

/** USD typed by the owner -> micro-USD; null when not a finite non-negative amount with at most 6 decimals. */
export function usdToMicro(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,5}(\.\d{1,6})?$/.test(trimmed)) return null;
  const [whole = '0', frac = ''] = trimmed.split('.');
  return Number(whole) * 1_000_000 + Number(frac.padEnd(6, '0'));
}

/** micro-USD -> plain USD text for an editable input ("12.5"). */
export function microToUsdInput(microUsd: number): string {
  const whole = Math.floor(microUsd / 1_000_000);
  const frac = String(microUsd % 1_000_000)
    .padStart(6, '0')
    .replace(/0+$/, '');
  return frac ? `${whole}.${frac}` : String(whole);
}
