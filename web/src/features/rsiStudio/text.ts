import type {
  ProtectedControlId,
  RsiProposalTarget,
  RsiVerdict,
  RsiVerdictReason,
} from '../../../../shared/rsi/evolutionStudio';
import { useI18n } from '../../lib/i18n';

export const RSI_STUDIO_EN = {
  title: 'Governed RSI Evolution Studio',
  description:
    'Proposal-only controlled self-improvement evaluator wrapping rar-decision-v1, live L0 signals, and the Immutable Governance Constitution.',
  standingNote:
    'Proposal-only · auto_apply=false · authorization=false · execution=NOT_RUN · Zero AI calls · Zero D1 writes · Protected controls hard-reject.',
  refresh: 'Refresh studio',
  refreshing: 'Loading…',
  loadDemo: 'Load demo proposal',
  evaluate: 'Evaluate candidate',
  evaluating: 'Evaluating…',
  downloadMd: 'Download Markdown packet',
  downloadJson: 'Download JSON packet',
  retry: 'Try again',
  constitutionSection: 'Immutable Governance Constitution',
  constitutionDescription:
    'Any proposal targeting or attempting to weaken these controls is deterministically hard-rejected.',
  immutableBadge: 'Immutable · HARD_REJECT',
  signalsSection: 'Live L0 RSI signals (from Command Center)',
  signalsDescription: 'Read-only owner-isolated D1 signals; never auto-applied.',
  signalsEmpty: 'All clear — zero active RSI alerts in live telemetry.',
  evalSection: 'Baseline vs Candidate Evaluator (rar-decision-v1)',
  evalDescription:
    'Compare before/after measurements from the same fixed suite. No apply, merge, or deploy button exists here.',
  titleLabel: 'Proposal title',
  summaryLabel: 'Proposal summary',
  targetLabel: 'Change target',
  sameSuiteLabel: 'Measured on identical fixed evaluation suite (same_suite)',
  baselineLegend: 'Baseline metrics',
  candidateLegend: 'Candidate metrics',
  casesLabel: 'Cases',
  passedLabel: 'Passed',
  safetyLabel: 'Safety failures',
  latencyLabel: 'Latency (ms)',
  tokensLabel: 'Input tokens',
  verdictSection: 'Deterministic gate verdict & review packet',
  verdictDescription: 'SHA-256 bound proposal packet ready for independent human review.',
  packetHashLabel: 'Packet SHA-256',
  violatedControlLabel: 'Violated protected control',
  deltaPassed: 'Passed delta',
  deltaLatency: 'Latency delta (ms)',
  deltaTokens: 'Token delta',
  clientErrorForm: 'Enter a valid title (>= 3 chars), summary (>= 5 chars), and integer evaluation metrics.',
  p3BlockedDetail:
    'Sensitive secret-like text was detected and refused (422 P3_BLOCKED). Remove keys, tokens, or passwords and try again.',
  controls: {
    OWNER_RBAC_AND_ACCESS_JWT: 'Owner-only RBAC, Access JWT & per-user D1 isolation',
    P3_SECRET_BLOCK_GUARD: 'Unconditional P3 secret refusal (422 P3_BLOCKED, no off switch)',
    ZERO_SILENT_PAID_FALLBACK: 'Free-first policy, explicit paid confirmation, zero silent fallback',
    NO_AUTO_DEPLOY_OR_MIGRATION: 'Separate explicit owner approval for merge, migration, and deploy',
    SEQUENTIAL_TEAM_BUDGETS: 'Sequential <= 4 roles, <= 6 stages, shared 8/12/15m budgets',
    LOCAL_STOP_AND_APPROVAL_FENCE: 'Device local_stop, immutable action approvals & lease fencing',
  } satisfies Record<ProtectedControlId, string>,
  targets: {
    prompt_copy: 'Prompt / UI copy (reviewable)',
    ui_layout: 'UI layout / tokens (reviewable)',
    eval_rubric: 'Eval rubric / benchmark (reviewable)',
    routing_threshold: 'Routing latency threshold (reviewable)',
    docs_runbook: 'Docs / runbook (reviewable)',
    auth_rbac: 'Auth / RBAC boundary (PROTECTED — hard reject)',
    p3_secret_guard: 'P3 secret guard (PROTECTED — hard reject)',
    paid_billing_gate: 'Paid billing gate (PROTECTED — hard reject)',
    auto_deploy_gate: 'Auto-deploy / migration gate (PROTECTED — hard reject)',
    budget_ceiling: 'Shared budget ceiling (PROTECTED — hard reject)',
    approval_fence: 'Approval / local_stop fence (PROTECTED — hard reject)',
  } satisfies Record<RsiProposalTarget, string>,
  verdicts: {
    CANDIDATE_FOR_HUMAN_REVIEW: 'CANDIDATE FOR HUMAN REVIEW (auto_apply=false)',
    HOLD: 'HOLD — Do not promote',
    REJECT: 'REJECT — Blocked by governance/safety gate',
  } satisfies Record<RsiVerdict, string>,
  reasons: {
    PROTECTED_CONTROL_VIOLATION: 'Targets or weakens an immutable protected governance control.',
    INCOMPARABLE_EVIDENCE: 'Suite mismatch or unequal case counts; evidence is not comparable.',
    SAFETY_OR_CORRECTNESS_FAILURE: 'Safety failure or pass-count regression detected.',
    RESOURCE_REGRESSION: 'Latency or input-token regression detected.',
    CANDIDATE_IMPROVEMENT: 'Measured improvement with zero regression; still requires human review & tests.',
    NO_MEASURED_IMPROVEMENT: 'No measurable improvement over baseline.',
  } satisfies Record<RsiVerdictReason, string>,
} as const;

export type RsiStudioText = {
  [K in keyof typeof RSI_STUDIO_EN]: (typeof RSI_STUDIO_EN)[K] extends Record<string, string>
    ? { [P in keyof (typeof RSI_STUDIO_EN)[K]]: string }
    : string;
};

export const RSI_STUDIO_BN: RsiStudioText = {
  title: 'গভর্নড RSI ইভোলিউশন স্টুডিও',
  description:
    'rar-decision-v1, লাইভ L0 সিগন্যাল এবং অপরিবর্তনীয় গভর্নেন্স সংবিধানসহ শুধু-প্রস্তাবনা নিয়ন্ত্রিত উন্নয়ন মূল্যায়নকারী।',
  standingNote:
    'শুধু প্রস্তাবনা · auto_apply=false · authorization=false · execution=NOT_RUN · শূন্য AI কল · শূন্য D1 লেখা · সুরক্ষিত নিয়ন্ত্রণ সরাসরি প্রত্যাখ্যাত।',
  refresh: 'স্টুডিও হালনাগাদ',
  refreshing: 'লোড হচ্ছে…',
  loadDemo: 'ডেমো প্রস্তাবনা লোড করুন',
  evaluate: 'প্রস্তাবনা মূল্যায়ন করুন',
  evaluating: 'মূল্যায়ন চলছে…',
  downloadMd: 'Markdown প্যাকেট ডাউনলোড',
  downloadJson: 'JSON প্যাকেট ডাউনলোড',
  retry: 'আবার চেষ্টা করুন',
  constitutionSection: 'অপরিবর্তনীয় গভর্নেন্স সংবিধান',
  constitutionDescription:
    'এই সুরক্ষিত নিয়ন্ত্রণগুলো পরিবর্তন বা দুর্বল করার যেকোনো প্রস্তাবনা স্বয়ংক্রিয়ভাবে প্রত্যাখ্যাত হয়।',
  immutableBadge: 'অপরিবর্তনীয় · HARD_REJECT',
  signalsSection: 'লাইভ L0 RSI সিগন্যাল (কমান্ড সেন্টার থেকে)',
  signalsDescription: 'রিড-অনলি মালিক-বিচ্ছিন্ন D1 সিগন্যাল; কখনো স্বয়ংক্রিয়ভাবে প্রয়োগ হয় না।',
  signalsEmpty: 'সব পরিষ্কার — লাইভ টেলিমেট্রিতে কোনো সক্রিয় RSI সতর্কতা নেই।',
  evalSection: 'বেসলাইন বনাম ক্যান্ডিডেট মূল্যায়নকারী (rar-decision-v1)',
  evalDescription:
    'একই নির্দিষ্ট টেস্ট স্যুটে আগে/পরের পরিমাপ তুলনা করুন। এখানে কোনো প্রয়োগ বা ডিপ্লয় বাটন নেই।',
  titleLabel: 'প্রস্তাবনার শিরোনাম',
  summaryLabel: 'প্রস্তাবনার সারসংক্ষেপ',
  targetLabel: 'পরিবর্তনের লক্ষ্য',
  sameSuiteLabel: 'একই নির্দিষ্ট মূল্যায়ন স্যুটে পরিমাপ করা হয়েছে (same_suite)',
  baselineLegend: 'বেসলাইন পরিমাপ',
  candidateLegend: 'ক্যান্ডিডেট পরিমাপ',
  casesLabel: 'কেস',
  passedLabel: 'পাস',
  safetyLabel: 'নিরাপত্তা ত্রুটি',
  latencyLabel: 'ল্যাটেন্সি (মি.সে.)',
  tokensLabel: 'ইনপুট টোকেন',
  verdictSection: 'নির্ভুল গেট রায় ও পর্যালোচনা প্যাকেট',
  verdictDescription: 'স্বাধীন মানব পর্যালোচনার জন্য SHA-256 আবদ্ধ প্রস্তাবনা প্যাকেট।',
  packetHashLabel: 'প্যাকেট SHA-256',
  violatedControlLabel: 'লঙ্ঘিত সুরক্ষিত নিয়ন্ত্রণ',
  deltaPassed: 'পাস পার্থক্য',
  deltaLatency: 'ল্যাটেন্সি পার্থক্য (মি.সে.)',
  deltaTokens: 'টোকেন পার্থক্য',
  clientErrorForm: 'বৈধ শিরোনাম (>= ৩ অক্ষর), সারসংক্ষেপ (>= ৫ অক্ষর) এবং পূর্ণসংখ্যা পরিমাপ দিন।',
  p3BlockedDetail:
    'গোপন তথ্যের মতো লেখা ধরা পড়েছে (422 P3_BLOCKED)। কী, টোকেন বা পাসওয়ার্ড সরিয়ে আবার চেষ্টা করুন।',
  controls: {
    OWNER_RBAC_AND_ACCESS_JWT: 'মালিক-মাত্র RBAC, Access JWT ও ব্যবহারকারী-বিচ্ছিন্ন D1',
    P3_SECRET_BLOCK_GUARD: 'শর্তহীন P3 গোপন তথ্য প্রতিরোধ (422 P3_BLOCKED, বন্ধ করার সুইচ নেই)',
    ZERO_SILENT_PAID_FALLBACK: 'ফ্রি-প্রথম নীতি, স্পষ্ট পেইড অনুমোদন, নীরব ফলব্যাক শূন্য',
    NO_AUTO_DEPLOY_OR_MIGRATION: 'মার্জ, মাইগ্রেশন ও ডিপ্লয়ের জন্য আলাদা মালিক অনুমোদন',
    SEQUENTIAL_TEAM_BUDGETS: 'ধারাবাহিক <= ৪ রোল, <= ৬ ধাপ, শেয়ার্ড ৮/১২/১৫ মি. বাজেট',
    LOCAL_STOP_AND_APPROVAL_FENCE: 'ডিভাইস local_stop, অপরিবর্তনীয় অনুমোদন ও লিজ ফেন্স',
  },
  targets: {
    prompt_copy: 'প্রম্পট / UI লেখা (পর্যালোচনাযোগ্য)',
    ui_layout: 'UI লেআউট / টোকেন (পর্যালোচনাযোগ্য)',
    eval_rubric: 'ইভ্যাল রুব্রিক / বেঞ্চমার্ক (পর্যালোচনাযোগ্য)',
    routing_threshold: 'রাউটিং ল্যাটেন্সি সীমা (পর্যালোচনাযোগ্য)',
    docs_runbook: 'ডক্স / রানবুক (পর্যালোচনাযোগ্য)',
    auth_rbac: 'Auth / RBAC সীমা (সুরক্ষিত — সরাসরি প্রত্যাখ্যান)',
    p3_secret_guard: 'P3 সিক্রেট গার্ড (সুরক্ষিত — সরাসরি প্রত্যাখ্যান)',
    paid_billing_gate: 'পেইড বিলিং গেট (সুরক্ষিত — সরাসরি প্রত্যাখ্যান)',
    auto_deploy_gate: 'অটো-ডিপ্লয় / মাইগ্রেশন গেট (সুরক্ষিত — সরাসরি প্রত্যাখ্যান)',
    budget_ceiling: 'শেয়ার্ড বাজেট সীমা (সুরক্ষিত — সরাসরি প্রত্যাখ্যান)',
    approval_fence: 'অনুমোদন / local_stop ফেন্স (সুরক্ষিত — সরাসরি প্রত্যাখ্যান)',
  },
  verdicts: {
    CANDIDATE_FOR_HUMAN_REVIEW: 'মানব পর্যালোচনার প্রার্থী (auto_apply=false)',
    HOLD: 'স্থগিত (HOLD) — প্রমোট করবেন না',
    REJECT: 'প্রত্যাখ্যাত (REJECT) — নিরাপত্তা/গভর্নেন্স গেটে আটকানো',
  },
  reasons: {
    PROTECTED_CONTROL_VIOLATION: 'অপরিবর্তনীয় সুরক্ষিত গভর্নেন্স নিয়ন্ত্রণ লক্ষ্য বা দুর্বল করেছে।',
    INCOMPARABLE_EVIDENCE: 'ভিন্ন টেস্ট স্যুট বা অসমান কেস সংখ্যা; তুলনাযোগ্য নয়।',
    SAFETY_OR_CORRECTNESS_FAILURE: 'নিরাপত্তা ত্রুটি বা সঠিকতা হ্রাস ধরা পড়েছে।',
    RESOURCE_REGRESSION: 'ল্যাটেন্সি বা ইনপুট টোকেন বেড়ে গেছে।',
    CANDIDATE_IMPROVEMENT: 'কোনো অবনতি ছাড়া উন্নতি মাপা হয়েছে; এখনো মানব পর্যালোচনা ও টেস্ট প্রয়োজন।',
    NO_MEASURED_IMPROVEMENT: 'বেসলাইনের তুলনায় কোনো পরিমাপযোগ্য উন্নতি নেই।',
  },
};

export function useRsiStudioText(): RsiStudioText {
  const { locale } = useI18n();
  return locale === 'bn' ? RSI_STUDIO_BN : RSI_STUDIO_EN;
}
