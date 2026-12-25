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
  {
    version: '1.153',
    date: '2026-12-24',
    notes: {
      bn: ['Auto এইমাত্র ব্যস্ত AI বাদ দিয়ে পরেরটা নেয়।'],
      en: ['Auto skips an AI that was just busy and takes the next one.'],
    },
  },
];
