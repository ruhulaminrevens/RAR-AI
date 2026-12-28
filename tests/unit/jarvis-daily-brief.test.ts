import { describe, expect, it } from 'vitest';
import {
  dailyBriefDedupPayload,
  DHAKA_OFFSET_MS,
  JARVIS_SAFETY_BOUNDARY,
  parseDhakaDateParam,
  synthesizeDailyBrief,
  type DailyBriefTelemetry,
} from '../../shared/jarvis/dailyBrief';

const SAMPLE_TELEMETRY: DailyBriefTelemetry = {
  date: '2026-12-28',
  bangla_date_bn: '১৩ পৌষ ১৪৩৩',
  bangla_date_en: '13 Poush 1433',
  weekday_bn: 'সোমবার',
  weekday_en: 'Monday',
  generated_at: 1_798_430_400_000,
  day_start_ms: Date.UTC(2026, 11, 28) - DHAKA_OFFSET_MS,
  day_end_ms: Date.UTC(2026, 11, 29) - DHAKA_OFFSET_MS,
  decisions_review_required: 2,
  decisions_pending_outcome: 1,
  decisions_logged_today: 3,
  tasks_waiting_approvals: 1,
  tasks_reconciliation_required: 0,
  tasks_completed_today: 4,
  devices_active: 1,
  devices_local_stop: 1,
  devices_pending_manifest: 0,
  conversations_active_today: 5,
  memories_updated_today: 2,
  children_enabled: 2,
  children_used_today: 9,
};

describe('Personal Jarvis Daily Brief pure L0 synthesizer (T171)', () => {
  it('computes exact Asia/Dhaka business-day UTC boundaries and rejects invalid dates', () => {
    const day = parseDhakaDateParam('2026-12-28', 0);
    expect(day).toEqual({
      date: '2026-12-28',
      year: 2026,
      month: 12,
      day: 28,
      start_ms: Date.UTC(2026, 11, 27, 18, 0, 0),
      end_ms: Date.UTC(2026, 11, 28, 18, 0, 0),
    });
    // Fallback at 2026-12-27 19:00 UTC is already 2026-12-28 01:00 Asia/Dhaka!
    const shifted = parseDhakaDateParam(null, Date.UTC(2026, 11, 27, 19, 0, 0));
    expect(shifted?.date).toBe('2026-12-28');

    expect(parseDhakaDateParam('2026-02-30', 0)).toBeNull();
    expect(parseDhakaDateParam('2026-13-01', 0)).toBeNull();
    expect(parseDhakaDateParam('not-a-date', 0)).toBeNull();
  });

  it('separates waiting decisions from routine completions and withholds unconnected totals honestly', () => {
    const brief = synthesizeDailyBrief(SAMPLE_TELEMETRY);
    expect(Object.isFrozen(JARVIS_SAFETY_BOUNDARY)).toBe(true);
    expect(brief.auto_send).toBe(false);
    expect(brief.authorization).toBe(false);
    expect(brief.execution).toBe('NOT_RUN');
    expect(brief.timezone).toBe('Asia/Dhaka');

    expect(brief.decisions_waiting.map((w) => w.kind)).toEqual([
      'device_local_stop',
      'task_waiting_approval',
      'decision_review_required',
    ]);
    expect(brief.routine_completions).toEqual([
      { id: 'tasks_completed', count: 4, route: '/agent' },
      { id: 'decisions_logged', count: 3, route: '/settings/decisions' },
      { id: 'conversations_active', count: 5, route: '/history' },
      { id: 'memories_updated', count: 2, route: '/settings/memory' },
      { id: 'children_bot_answers', count: 9, route: '/settings/providers' },
    ]);

    expect(brief.withheld_totals_notice).toBe(true);
    const unconnected = brief.source_coverage.filter((s) => s.status === 'not_connected');
    expect(unconnected.length).toBeGreaterThanOrEqual(2);
    expect(unconnected.every((s) => s.dependent_totals_withheld)).toBe(true);

    expect(brief.markdown_bn).toContain('১৩ পৌষ ১৪৩৩');
    expect(brief.markdown_en).toContain('13 Poush 1433');
    expect(brief.markdown_en).toContain('dependent totals withheld');
  });

  it('produces identical dedup payloads independent of generated_at timestamp', () => {
    const a = synthesizeDailyBrief({ ...SAMPLE_TELEMETRY, generated_at: 1000 });
    const b = synthesizeDailyBrief({ ...SAMPLE_TELEMETRY, generated_at: 9999 });
    expect(dailyBriefDedupPayload(a)).toBe(dailyBriefDedupPayload(b));
  });
});
