import type {
  BriefRoutineGroupId,
  BriefSourceId,
  BriefSourceStatus,
  BriefWaitingKind,
} from '../../../../shared/jarvis/dailyBrief';
import { useI18n } from '../../lib/i18n';

export const JARVIS_EN = {
  title: 'Personal Jarvis Daily Brief',
  description:
    'On-demand Asia/Dhaka daily summary separating decisions waiting for you from grouped routine activity.',
  standingNote:
    'Private in-app brief · auto_send=false · Zero AI calls · Zero D1 writes · Unconnected sources withhold dependent totals.',
  dateLabel: 'Asia/Dhaka date',
  refresh: 'Refresh brief',
  refreshing: 'Loading…',
  copyMd: 'Copy Markdown',
  copiedMd: 'Copied',
  downloadMd: 'Download .md',
  readAloud: 'Read aloud (local)',
  stopReading: 'Stop reading',
  voiceUnavailable: 'No local device voice is available for this language.',
  retry: 'Try again',
  metaTimezone: 'Timezone',
  metaBanglaDate: 'Bangla date',
  metaDedupKey: 'Dedup SHA-256',
  waitingSection: 'Decisions & attention waiting',
  waitingDescription: 'Items that require explicit owner review or approval before anything proceeds.',
  waitingEmpty: 'All clear — no blocking decisions, approvals, or local stops waiting right now.',
  openLink: 'Review',
  routineSection: 'Grouped routine activity',
  routineDescription: 'Owner-scoped counts inside the selected Asia/Dhaka business day (00:00–24:00 UTC+6).',
  coverageSection: 'Honest source coverage',
  coverageDescription:
    'Unconnected external systems are marked Not connected and their dependent totals are withheld rather than guessed.',
  withheldBadge: 'Dependent totals withheld',
  markdownSection: 'Private Markdown draft',
  markdownDescription: 'Safe to copy or download locally; contains zero secrets or raw conversation bodies.',
  priorities: {
    critical: 'Critical',
    high: 'High',
    medium: 'Medium',
  },
  waitingKinds: {
    decision_review_required: 'Decisions requiring owner review',
    task_waiting_approval: 'Agent steps waiting for approval',
    task_reconciliation_required: 'Tasks needing outcome reconciliation',
    device_local_stop: 'Devices with local emergency stop active',
    device_pending_manifest: 'Devices with pending manifest review',
  } satisfies Record<BriefWaitingKind, string>,
  routineGroups: {
    tasks_completed: 'Agent tasks completed',
    decisions_logged: 'Decisions recorded',
    conversations_active: 'Active chats',
    memories_updated: 'Memories updated',
    children_bot_answers: 'Connected bot answers',
  } satisfies Record<BriefRoutineGroupId, string>,
  sourceNames: {
    decisions: 'Decision Memory (D1)',
    agent_tasks: 'Agent Tasks & Approvals (D1)',
    devices: 'Paired Devices (D1)',
    children_bots: 'Connected Site Bots (D1)',
    office_tally_connector: 'Live Tally / Accounting Connector',
    calendar_email_connector: 'Calendar & Email Connector',
  } satisfies Record<BriefSourceId, string>,
  sourceStatus: {
    available: 'Available',
    partial: 'Partial',
    not_connected: 'Not connected',
  } satisfies Record<BriefSourceStatus, string>,
} as const;

export type JarvisText = {
  [K in keyof typeof JARVIS_EN]: (typeof JARVIS_EN)[K] extends Record<string, string>
    ? { [P in keyof (typeof JARVIS_EN)[K]]: string }
    : string;
};

export const JARVIS_BN: JarvisText = {
  title: 'পার্সোনাল জার্ভিস দৈনিক ব্রিফ',
  description:
    'Asia/Dhaka সময় অনুযায়ী দৈনিক সারসংক্ষেপ — আপনার সিদ্ধান্তের অপেক্ষমাণ বিষয় ও দৈনন্দিন সম্পন্ন কাজ আলাদাভাবে।',
  standingNote:
    'ব্যক্তিগত ইন-অ্যাপ ব্রিফ · স্বয়ংক্রিয় পাঠানো বন্ধ · শূন্য AI কল · শূন্য D1 লেখা · অসংযুক্ত সোর্সের মোট হিসাব স্থগিত।',
  dateLabel: 'Asia/Dhaka তারিখ',
  refresh: 'ব্রিফ হালনাগাদ',
  refreshing: 'লোড হচ্ছে…',
  copyMd: 'Markdown কপি',
  copiedMd: 'কপি হয়েছে',
  downloadMd: '.md ডাউনলোড',
  readAloud: 'শুনুন (লোকাল ভয়েস)',
  stopReading: 'থামান',
  voiceUnavailable: 'এই ভাষার জন্য ডিভাইসে কোনো লোকাল ভয়েস পাওয়া যায়নি।',
  retry: 'আবার চেষ্টা করুন',
  metaTimezone: 'সময় অঞ্চল',
  metaBanglaDate: 'বাংলা তারিখ',
  metaDedupKey: 'ডিডাপ SHA-256',
  waitingSection: 'সিদ্ধান্ত ও অনুমোদন অপেক্ষমাণ',
  waitingDescription: 'এগোনোর আগে যেসব বিষয়ে মালিকের স্পষ্ট পর্যালোচনা বা অনুমোদন প্রয়োজন।',
  waitingEmpty: 'সব পরিষ্কার — এই মুহূর্তে কোনো জরুরি সিদ্ধান্ত, অনুমোদন বা লোকাল স্টপ আটকে নেই।',
  openLink: 'পর্যালোচনা',
  routineSection: 'দৈনন্দিন সম্পন্ন কাজ',
  routineDescription: 'নির্বাচিত Asia/Dhaka কর্মদিবসের (০০:০০–২৪:০০ UTC+6) মালিক-নির্দিষ্ট সংখ্যা।',
  coverageSection: 'ডেটা সোর্স কভারেজ (সৎ অবস্থা)',
  coverageDescription:
    'অসংযুক্ত বাহ্যিক সিস্টেমগুলোকে "যুক্ত নয়" দেখানো হয়েছে এবং অনুমান না করে নির্ভরশীল মোট হিসাব স্থগিত রাখা হয়েছে।',
  withheldBadge: 'নির্ভরশীল মোট স্থগিত',
  markdownSection: 'ব্যক্তিগত Markdown খসড়া',
  markdownDescription: 'লোকালি কপি বা ডাউনলোডের জন্য নিরাপদ; কোনো গোপন তথ্য বা কাঁচা চ্যাট নেই।',
  priorities: {
    critical: 'জরুরি',
    high: 'উচ্চ',
    medium: 'মাঝারি',
  },
  waitingKinds: {
    decision_review_required: 'মালিকের পর্যালোচনার অপেক্ষায় সিদ্ধান্ত',
    task_waiting_approval: 'অনুমোদনের অপেক্ষায় এজেন্ট ধাপ',
    task_reconciliation_required: 'ফলাফল মিলানোর অপেক্ষায় কাজ',
    device_local_stop: 'লোকাল স্টপ চালু থাকা ডিভাইস',
    device_pending_manifest: 'ম্যানিফেস্ট পর্যালোচনার অপেক্ষায় ডিভাইস',
  },
  routineGroups: {
    tasks_completed: 'সম্পন্ন এজেন্ট কাজ',
    decisions_logged: 'নথিভুক্ত সিদ্ধান্ত',
    conversations_active: 'সক্রিয় চ্যাট',
    memories_updated: 'হালনাগাদ স্মৃতি',
    children_bot_answers: 'যুক্ত বটের উত্তর',
  },
  sourceNames: {
    decisions: 'ডিসিশন মেমরি (D1)',
    agent_tasks: 'এজেন্ট কাজ ও অনুমোদন (D1)',
    devices: 'পেয়ার্ড ডিভাইস (D1)',
    children_bots: 'যুক্ত সাইট বট (D1)',
    office_tally_connector: 'লাইভ ট্যালি / অ্যাকাউন্টিং কানেক্টর',
    calendar_email_connector: 'ক্যালেন্ডার ও ইমেইল কানেক্টর',
  },
  sourceStatus: {
    available: 'উপলব্ধ',
    partial: 'আংশিক',
    not_connected: 'যুক্ত নয়',
  },
};

export function useJarvisText(): JarvisText {
  const { locale } = useI18n();
  return locale === 'bn' ? JARVIS_BN : JARVIS_EN;
}
