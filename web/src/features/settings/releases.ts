import type { Locale } from '../../../../shared/contracts/settings';

export interface Release {
  /** 1.<number of the T-task in docs/06_Plan.md that the release finishes>. */
  version: string;
  /** YYYY-MM-DD, Asia/Dhaka. */
  date: string;
  notes: Record<Locale, readonly string[]>;
}

/** Newest first, at most three. Add one with every change people can see (docs/03_UI_Spec.md "T149"). */
export const RELEASES: readonly [Release, ...Release[]] = [
  {
    version: '1.160',
    date: '2026-12-25',
    notes: {
      bn: ['নিচে নামের পাশে রঙিন গোল চিহ্ন: আজকের free উত্তর কত বাকি।'],
      en: ['A coloured ring beside your name shows how many free answers are left today.'],
    },
  },
  {
    version: '1.158',
    date: '2026-12-25',
    notes: {
      bn: ['এখন ২৫ জন সদস্য, আরও free AI, আর ছোট paid list।'],
      en: ['Up to 25 members, more free AI and a short paid list.'],
    },
  },
  {
    version: '1.154',
    date: '2026-12-24',
    notes: {
      bn: ['প্রথম message-এর আগের notice এখন ছোট।'],
      en: ['The notice before the first message is now short.'],
    },
  },
];
