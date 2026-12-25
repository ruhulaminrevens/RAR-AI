/**
 * Today's date in Asia/Dhaka, Gregorian and Bangla (T159). Free models guess
 * the Bangla date and are often a day off, so the app works it out in code
 * and gives it to the model with every Chat request.
 *
 * Bangla date follows Bangladesh's national calendar as revised by Bangla
 * Academy in 2019 (used from 1426 বঙ্গাব্দ): 1 Boishakh is 14 April; Boishakh
 * to Ashwin have 31 days; Kartik, Ogrohayon, Poush, Magh and Chaitra 30;
 * Falgun 29, or 30 when its February is in a Gregorian leap year. So 16
 * December is always 1 Poush, 21 February 8 Falgun and 26 March 12 Chaitra.
 */

export const BANGLA_MONTHS = [
  'বৈশাখ',
  'জ্যৈষ্ঠ',
  'আষাঢ়',
  'শ্রাবণ',
  'ভাদ্র',
  'আশ্বিন',
  'কার্তিক',
  'অগ্রহায়ণ',
  'পৌষ',
  'মাঘ',
  'ফাল্গুন',
  'চৈত্র',
] as const;

export const BANGLA_MONTHS_LATIN = [
  'Boishakh',
  'Joishtho',
  'Asharh',
  'Srabon',
  'Bhadro',
  'Ashwin',
  'Kartik',
  'Ogrohayon',
  'Poush',
  'Magh',
  'Falgun',
  'Chaitra',
] as const;

/** Sunday first, as Date.getUTCDay() counts. */
export const BANGLA_WEEKDAYS = [
  'রবিবার',
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
] as const;

const ENGLISH_WEEKDAYS = [
  'Sunday',
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
] as const;

const BANGLA_DIGITS = '০১২৩৪৫৬৭৮৯';
const DAY_MS = 86_400_000;

export function banglaNumber(n: number): string {
  return String(n).replace(/[0-9]/g, (d) => BANGLA_DIGITS[Number(d)] ?? d);
}

function isLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

export interface BanglaDate {
  /** 1 to 31. */
  day: number;
  /** 1 (Boishakh) to 12 (Chaitra). */
  month: number;
  /** বঙ্গাব্দ year. */
  year: number;
}

/** The Bangla date of a Gregorian calendar day (month 1 to 12). */
export function banglaDateOf(gYear: number, gMonth: number, gDay: number): BanglaDate {
  const afterNewYear = gMonth > 4 || (gMonth === 4 && gDay >= 14);
  const startYear = afterNewYear ? gYear : gYear - 1;
  const index = (Date.UTC(gYear, gMonth - 1, gDay) - Date.UTC(startYear, 3, 14)) / DAY_MS;
  // Falgun is in February of the Gregorian year after the one that holds 1 Boishakh.
  const lengths = [31, 31, 31, 31, 31, 31, 30, 30, 30, 30, isLeapYear(startYear + 1) ? 30 : 29, 30];
  let rest = index;
  let month = 0;
  while (month < 11 && rest >= (lengths[month] ?? 30)) {
    rest -= lengths[month] ?? 30;
    month += 1;
  }
  return { day: rest + 1, month: month + 1, year: startYear - 593 };
}

export interface DhakaToday {
  /** YYYY-MM-DD in Asia/Dhaka. */
  iso: string;
  /** English weekday name, e.g. Friday. */
  weekday: string;
  /** Bangla weekday name, e.g. শুক্রবার. */
  banglaWeekday: string;
  bangla: BanglaDate;
  /** e.g. ১০ পৌষ ১৪৩৩ বঙ্গাব্দ */
  banglaText: string;
  /** e.g. 10 Poush 1433 */
  banglaLatin: string;
}

/** Today in Asia/Dhaka (UTC+6, no daylight saving) at the instant `now`. */
export function dhakaToday(now: Date): DhakaToday {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const part = (type: string): number => Number(parts.find((p) => p.type === type)?.value);
  const y = part('year');
  const m = part('month');
  const d = part('day');
  const weekdayIndex = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  const bangla = banglaDateOf(y, m, d);
  const iso = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return {
    iso,
    weekday: ENGLISH_WEEKDAYS[weekdayIndex] ?? '',
    banglaWeekday: BANGLA_WEEKDAYS[weekdayIndex] ?? '',
    bangla,
    banglaText: `${banglaNumber(bangla.day)} ${BANGLA_MONTHS[bangla.month - 1] ?? ''} ${banglaNumber(bangla.year)} বঙ্গাব্দ`,
    banglaLatin: `${bangla.day} ${BANGLA_MONTHS_LATIN[bangla.month - 1] ?? ''} ${bangla.year}`,
  };
}
