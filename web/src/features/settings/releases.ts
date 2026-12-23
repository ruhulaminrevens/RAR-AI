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
    version: '1.151',
    date: '2026-12-23',
    notes: {
      bn: [
        'স্মৃতি page-এ কাজের knowledge: project, website আর নিয়মের note।',
        '.md বা .txt file থেকে একবারে অনেক note যোগ হয়।',
        'প্রশ্নের সঙ্গে যে note মেলে, উত্তর সেটা দেখে আসে।',
      ],
      en: [
        'Knowledge on the Memory page: notes about projects, websites and rules.',
        'Add many notes at once from a .md or .txt file.',
        'Answers use the notes that match the question.',
      ],
    },
  },
  {
    version: '1.150',
    date: '2026-12-23',
    notes: {
      bn: [
        'Auto: প্রশ্ন বুঝে নিজে AI বাছে, কঠিন প্রশ্নে বড় AI।',
        'আগের উত্তর চললে নতুন message অপেক্ষা করে নিজে যায়।',
        'Model বাছার নতুন ছোট তালিকা।',
      ],
      en: [
        'Auto picks the AI for each question, a stronger one for hard questions.',
        'A message waits and goes by itself while another answer finishes.',
        'New compact model list.',
      ],
    },
  },
  {
    version: '1.149',
    date: '2026-12-23',
    notes: {
      bn: [
        'Profile-এ নিজের ছবি আর নাম বদলানো যায়।',
        'সেটিংস থেকেই app install, link copy আর app-এর তথ্য।',
        'Update এলে নিচে ছোট popup।',
      ],
      en: [
        'Change your own photo and name in Profile.',
        'Install the app, copy its link and see app information in Settings.',
        'Updates show as a small popup at the bottom.',
      ],
    },
  },
];
