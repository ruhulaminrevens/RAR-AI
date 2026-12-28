/**
 * Pure L0 Personal Jarvis Daily Brief synthesizer (T171).
 *
 * Hard invariants:
 * - Asia/Dhaka business-day boundaries (UTC+6, no DST).
 * - Strictly owner-scoped read-only telemetry: zero D1 writes, zero AI calls, auto_send=false,
 *   authorization=false, execution='NOT_RUN'.
 * - Separates decisions waiting for owner attention from grouped routine completions.
 * - Honest source coverage: unconnected external connectors report 'not_connected' and suppress
 *   dependent totals rather than fabricating zeros or estimates.
 * - Never includes raw chat bodies, secrets, memory text, or credential hashes.
 */

export const JARVIS_BRIEF_SCHEMA = 1 as const;
export const JARVIS_BRIEF_POLICY = 'rar-jarvis-brief-v1' as const;
export const DHAKA_TIMEZONE = 'Asia/Dhaka' as const;
export const DHAKA_OFFSET_MS = 6 * 60 * 60 * 1000;
export const DAY_MS = 86_400_000;

export const JARVIS_SAFETY_BOUNDARY = Object.freeze({
  authorization: false,
  execution: 'NOT_RUN',
  auto_send: false,
  zero_ai_calls: true,
  read_only: true,
  p3_egress_blocked: true,
  owner_only: true,
} as const);

export type JarvisSafetyBoundary = typeof JARVIS_SAFETY_BOUNDARY;

export interface DhakaBusinessDay {
  date: string;
  year: number;
  month: number;
  day: number;
  start_ms: number;
  end_ms: number;
}

/** Parses optional YYYY-MM-DD in Asia/Dhaka, returning exact UTC epoch bounds or null if invalid. */
export function parseDhakaDateParam(raw: string | null, fallbackNowMs: number): DhakaBusinessDay | null {
  let year: number;
  let month: number;
  let day: number;

  if (raw === null || raw.trim() === '') {
    const shifted = new Date(fallbackNowMs + DHAKA_OFFSET_MS);
    year = shifted.getUTCFullYear();
    month = shifted.getUTCMonth() + 1;
    day = shifted.getUTCDate();
  } else {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
    if (!match) return null;
    year = Number(match[1]);
    month = Number(match[2]);
    day = Number(match[3]);
    if (year < 2000 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return null;
    const probe = new Date(Date.UTC(year, month - 1, day));
    if (probe.getUTCFullYear() !== year || probe.getUTCMonth() + 1 !== month || probe.getUTCDate() !== day) {
      return null;
    }
  }

  const startMs = Date.UTC(year, month - 1, day) - DHAKA_OFFSET_MS;
  const date = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
  return {
    date,
    year,
    month,
    day,
    start_ms: startMs,
    end_ms: startMs + DAY_MS,
  };
}

export type BriefSourceId =
  | 'decisions'
  | 'agent_tasks'
  | 'devices'
  | 'children_bots'
  | 'office_tally_connector'
  | 'calendar_email_connector';

export type BriefSourceStatus = 'available' | 'partial' | 'not_connected';

export interface BriefSourceCoverage {
  id: BriefSourceId;
  status: BriefSourceStatus;
  dependent_totals_withheld: boolean;
  route: string | null;
}

export type BriefWaitingKind =
  | 'decision_review_required'
  | 'task_waiting_approval'
  | 'task_reconciliation_required'
  | 'device_local_stop'
  | 'device_pending_manifest';

export interface BriefWaitingItem {
  id: string;
  kind: BriefWaitingKind;
  priority: 'critical' | 'high' | 'medium';
  count: number;
  domain?: string;
  route: string;
}

export type BriefRoutineGroupId =
  | 'tasks_completed'
  | 'decisions_logged'
  | 'conversations_active'
  | 'memories_updated'
  | 'children_bot_answers';

export interface BriefRoutineGroup {
  id: BriefRoutineGroupId;
  count: number;
  route: string;
}

export interface DailyBriefTelemetry {
  date: string;
  bangla_date_bn: string;
  bangla_date_en: string;
  weekday_bn: string;
  weekday_en: string;
  generated_at: number;
  day_start_ms: number;
  day_end_ms: number;
  decisions_review_required: number;
  decisions_pending_outcome: number;
  decisions_logged_today: number;
  tasks_waiting_approvals: number;
  tasks_reconciliation_required: number;
  tasks_completed_today: number;
  devices_active: number;
  devices_local_stop: number;
  devices_pending_manifest: number;
  conversations_active_today: number;
  memories_updated_today: number;
  children_enabled: number;
  children_used_today: number;
}

export interface DailyBriefCore {
  schema: typeof JARVIS_BRIEF_SCHEMA;
  policy: typeof JARVIS_BRIEF_POLICY;
  date: string;
  timezone: typeof DHAKA_TIMEZONE;
  bangla_date_bn: string;
  bangla_date_en: string;
  weekday_bn: string;
  weekday_en: string;
  generated_at: number;
  day_start_ms: number;
  day_end_ms: number;
  auto_send: false;
  authorization: false;
  execution: 'NOT_RUN';
  safety_boundary: JarvisSafetyBoundary;
  decisions_waiting: BriefWaitingItem[];
  routine_completions: BriefRoutineGroup[];
  source_coverage: BriefSourceCoverage[];
  withheld_totals_notice: boolean;
  markdown_bn: string;
  markdown_en: string;
}

export interface DailyBriefResponse extends DailyBriefCore {
  dedup_key: string;
}

/** Produces a canonical payload string for deterministic SHA-256 deduplication key hashing. */
export function dailyBriefDedupPayload(core: DailyBriefCore): string {
  return JSON.stringify({
    schema: core.schema,
    policy: core.policy,
    date: core.date,
    timezone: core.timezone,
    decisions_waiting: core.decisions_waiting,
    routine_completions: core.routine_completions,
    source_coverage: core.source_coverage,
  });
}

function buildMarkdownEn(
  t: DailyBriefTelemetry,
  waiting: readonly BriefWaitingItem[],
  routine: readonly BriefRoutineGroup[],
  sources: readonly BriefSourceCoverage[],
): string {
  const lines: string[] = [
    `# RAR-AI Daily Brief — ${t.date} (${t.weekday_en})`,
    `Bangla date: ${t.bangla_date_en} · Timezone: Asia/Dhaka`,
    'Boundary: Private in-app draft · auto_send=false · zero AI calls · read-only',
    '',
    '## Decisions & attention waiting',
  ];
  if (waiting.length === 0) {
    lines.push('- No blocking decisions or approvals waiting right now.');
  } else {
    for (const item of waiting) {
      lines.push(`- [${item.priority.toUpperCase()}] ${item.kind}: ${item.count} (${item.route})`);
    }
  }
  lines.push('', '## Routine activity (Asia/Dhaka business day)');
  for (const grp of routine) {
    lines.push(`- ${grp.id}: ${grp.count}`);
  }
  lines.push('', '## Source coverage (honest status)');
  for (const src of sources) {
    const suffix = src.dependent_totals_withheld ? ' — dependent totals withheld' : '';
    lines.push(`- ${src.id}: ${src.status}${suffix}`);
  }
  return lines.join('\n');
}

function buildMarkdownBn(
  t: DailyBriefTelemetry,
  waiting: readonly BriefWaitingItem[],
  routine: readonly BriefRoutineGroup[],
  sources: readonly BriefSourceCoverage[],
): string {
  const lines: string[] = [
    `# RAR-AI দৈনিক ব্রিফ — ${t.date} (${t.weekday_bn})`,
    `বাংলা তারিখ: ${t.bangla_date_bn} · সময় অঞ্চল: Asia/Dhaka`,
    'নিরাপত্তা সীমা: ব্যক্তিগত ইন-অ্যাপ খসড়া · স্বয়ংক্রিয় পাঠানো বন্ধ · শূন্য AI কল · রিড-অনলি',
    '',
    '## সিদ্ধান্ত ও অনুমোদন অপেক্ষমাণ',
  ];
  if (waiting.length === 0) {
    lines.push('- এই মুহূর্তে কোনো জরুরি সিদ্ধান্ত বা অনুমোদন আটকে নেই।');
  } else {
    for (const item of waiting) {
      lines.push(`- [${item.priority}] ${item.kind}: ${item.count} (${item.route})`);
    }
  }
  lines.push('', '## দৈনন্দিন সম্পন্ন কাজ (Asia/Dhaka)');
  for (const grp of routine) {
    lines.push(`- ${grp.id}: ${grp.count}`);
  }
  lines.push('', '## ডেটা সোর্স কভারেজ (সৎ অবস্থা)');
  for (const src of sources) {
    const suffix = src.dependent_totals_withheld ? ' — নির্ভরশীল মোট হিসাব স্থগিত' : '';
    lines.push(`- ${src.id}: ${src.status}${suffix}`);
  }
  return lines.join('\n');
}

/** Pure L0 synthesizer for the owner's Asia/Dhaka daily brief. */
export function synthesizeDailyBrief(telemetry: DailyBriefTelemetry): DailyBriefCore {
  const waiting: BriefWaitingItem[] = [];

  if (telemetry.devices_local_stop > 0) {
    waiting.push({
      id: 'wait:device_local_stop',
      kind: 'device_local_stop',
      priority: 'critical',
      count: telemetry.devices_local_stop,
      route: '/agent',
    });
  }
  if (telemetry.tasks_reconciliation_required > 0) {
    waiting.push({
      id: 'wait:task_reconciliation',
      kind: 'task_reconciliation_required',
      priority: 'critical',
      count: telemetry.tasks_reconciliation_required,
      route: '/agent',
    });
  }
  if (telemetry.tasks_waiting_approvals > 0) {
    waiting.push({
      id: 'wait:task_approvals',
      kind: 'task_waiting_approval',
      priority: 'high',
      count: telemetry.tasks_waiting_approvals,
      route: '/agent',
    });
  }
  if (telemetry.decisions_review_required > 0) {
    waiting.push({
      id: 'wait:decision_review',
      kind: 'decision_review_required',
      priority: 'high',
      count: telemetry.decisions_review_required,
      route: '/settings/decisions',
    });
  }
  if (telemetry.devices_pending_manifest > 0) {
    waiting.push({
      id: 'wait:device_manifest',
      kind: 'device_pending_manifest',
      priority: 'medium',
      count: telemetry.devices_pending_manifest,
      route: '/agent',
    });
  }

  const routine: BriefRoutineGroup[] = [
    { id: 'tasks_completed', count: telemetry.tasks_completed_today, route: '/agent' },
    { id: 'decisions_logged', count: telemetry.decisions_logged_today, route: '/settings/decisions' },
    { id: 'conversations_active', count: telemetry.conversations_active_today, route: '/history' },
    { id: 'memories_updated', count: telemetry.memories_updated_today, route: '/settings/memory' },
    { id: 'children_bot_answers', count: telemetry.children_used_today, route: '/settings/providers' },
  ];

  const sources: BriefSourceCoverage[] = [
    { id: 'decisions', status: 'available', dependent_totals_withheld: false, route: '/settings/decisions' },
    { id: 'agent_tasks', status: 'available', dependent_totals_withheld: false, route: '/agent' },
    {
      id: 'devices',
      status: telemetry.devices_active > 0 ? 'available' : 'partial',
      dependent_totals_withheld: false,
      route: '/agent',
    },
    {
      id: 'children_bots',
      status: telemetry.children_enabled > 0 ? 'available' : 'partial',
      dependent_totals_withheld: false,
      route: '/settings/providers',
    },
    {
      id: 'office_tally_connector',
      status: 'not_connected',
      dependent_totals_withheld: true,
      route: '/settings/office-os',
    },
    {
      id: 'calendar_email_connector',
      status: 'not_connected',
      dependent_totals_withheld: true,
      route: null,
    },
  ];

  return {
    schema: JARVIS_BRIEF_SCHEMA,
    policy: JARVIS_BRIEF_POLICY,
    date: telemetry.date,
    timezone: DHAKA_TIMEZONE,
    bangla_date_bn: telemetry.bangla_date_bn,
    bangla_date_en: telemetry.bangla_date_en,
    weekday_bn: telemetry.weekday_bn,
    weekday_en: telemetry.weekday_en,
    generated_at: telemetry.generated_at,
    day_start_ms: telemetry.day_start_ms,
    day_end_ms: telemetry.day_end_ms,
    auto_send: false,
    authorization: false,
    execution: 'NOT_RUN',
    safety_boundary: JARVIS_SAFETY_BOUNDARY,
    decisions_waiting: waiting,
    routine_completions: routine,
    source_coverage: sources,
    withheld_totals_notice: sources.some((s) => s.dependent_totals_withheld),
    markdown_bn: buildMarkdownBn(telemetry, waiting, routine, sources),
    markdown_en: buildMarkdownEn(telemetry, waiting, routine, sources),
  };
}
