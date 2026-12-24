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
  {
    version: '1.152',
    date: '2026-12-24',
    notes: {
      bn: [
        'সেটিংসে “যুক্ত bot”: নিজের site-এর bot RAR-AI-কে প্রশ্ন করতে পারে।',
        'কোন note bot দেখবে, স্মৃতি page-এ আপনি ঠিক করেন।',
        'প্রতিটি bot-এর আলাদা switch আর দিনের সীমা।',
      ],
      en: [
        'Connected bots in Settings: the bots of your own sites can ask RAR-AI.',
        'You choose on the Memory page which notes the bots may use.',
        'Each bot has its own switch and daily limit.',
      ],
    },
  },
];
