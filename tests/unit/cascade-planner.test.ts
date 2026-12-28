import { describe, expect, it } from 'vitest';
import {
  buildCascadePlanPreview,
  CASCADE_BUDGET_CEILING,
  CASCADE_SAFETY_BOUNDARY,
  SYNTHETIC_CASCADE_DEMO,
  validateCascadePreviewRequest,
  type CascadeEnvironment,
} from '../../shared/cascade/planner';

const BASE_ENV: CascadeEnvironment = {
  online_devices: 1,
  local_stop_devices: 0,
  free_models_ready: 2,
  quarantined_models: 0,
  stale_models: 0,
  p2_approved_models: 0,
  eval_failures_total: 0,
  slow_p95_count: 0,
  paid_mode: 'off',
  paid_monthly_cap_micro_usd: 0,
  paid_monthly_used_micro_usd: 0,
};

describe('L0–L4 Cascade Plan Preview pure planner (T170)', () => {
  it('routes deterministic steps to L0 and local-device steps to L1 when PC is online', () => {
    const plan = buildCascadePlanPreview(SYNTHETIC_CASCADE_DEMO, BASE_ENV, 1_770_000_000_000, 'a'.repeat(64));
    expect(Object.isFrozen(CASCADE_SAFETY_BOUNDARY)).toBe(true);
    expect(Object.isFrozen(CASCADE_BUDGET_CEILING)).toBe(true);
    expect(plan.authorization).toBe(false);
    expect(plan.execution).toBe('NOT_RUN');
    expect(plan.no_silent_fallback).toBe(true);
    expect(plan.sequential_only).toBe(true);
    expect(plan.budget_ceiling).toEqual({
      max_model_calls: 8,
      max_tool_attempts: 12,
      max_active_minutes: 15,
      max_roles: 4,
      max_stages: 6,
    });
    expect(plan.steps[0]?.selected_rung).toBe('L0');
    expect(plan.steps[1]?.selected_rung).toBe('L1');
    expect(plan.worst_case_micro_usd).toBe(0);
    expect(plan.requires_owner_paid_confirmation).toBe(false);
  });

  it('skips L1 when device has local_stop or offline and falls through to L2 free cloud', () => {
    const plan = buildCascadePlanPreview(
      {
        goal: 'Draft summary from verified numbers',
        requested_class: 'P1',
        mode: 'online',
        steps: [{ title: 'Summarize report', role: 'worker', deterministic_possible: false }],
      },
      { ...BASE_ENV, online_devices: 0, local_stop_devices: 1 },
      1_770_000_000_000,
      'b'.repeat(64),
    );
    expect(plan.steps[0]?.selected_rung).toBe('L2');
    expect(plan.steps[0]?.skipped_rungs.map((s) => s.reason_code)).toEqual([
      'L0_NOT_DETERMINISTIC',
      'L1_DEVICE_LOCAL_STOP',
    ]);
  });

  it('blocks L2–L4 in private mode and for P2 without recorded retention policy', () => {
    const privatePlan = buildCascadePlanPreview(
      {
        goal: 'Private offline review',
        requested_class: 'P1',
        mode: 'private',
        steps: [{ title: 'Analyze locally', role: 'worker', deterministic_possible: false }],
      },
      { ...BASE_ENV, online_devices: 0 },
      1_770_000_000_000,
      'c'.repeat(64),
    );
    expect(privatePlan.steps[0]?.selected_rung).toBe('BLOCKED');
    expect(privatePlan.blocked_steps_count).toBe(1);
    expect(privatePlan.steps[0]?.skipped_rungs.map((s) => s.reason_code)).toContain(
      'L2_PRIVATE_MODE_BLOCKED',
    );

    const p2Plan = buildCascadePlanPreview(
      {
        goal: 'Confidential business analysis',
        requested_class: 'P2',
        mode: 'online',
        steps: [{ title: 'Draft memo', role: 'worker', deterministic_possible: false }],
      },
      { ...BASE_ENV, online_devices: 0, p2_approved_models: 0 },
      1_770_000_000_000,
      'd'.repeat(64),
    );
    expect(p2Plan.steps[0]?.selected_rung).toBe('BLOCKED');
    expect(p2Plan.steps[0]?.skipped_rungs.map((s) => s.reason_code)).toContain('L2_P2_NO_RETENTION_POLICY');
  });

  it('selects L3 manual handoff when free models are quarantined and handoff is allowed', () => {
    const plan = buildCascadePlanPreview(
      {
        goal: 'Prepare bilingual announcement draft',
        requested_class: 'P0',
        mode: 'online',
        steps: [
          {
            title: 'Write draft',
            role: 'worker',
            deterministic_possible: false,
            allow_manual_handoff: true,
          },
        ],
      },
      { ...BASE_ENV, online_devices: 0, free_models_ready: 0, quarantined_models: 2 },
      1_770_000_000_000,
      'e'.repeat(64),
    );
    expect(plan.steps[0]?.selected_rung).toBe('L3');
    expect(plan.steps[0]?.requires_owner_confirmation).toBe(true);
    expect(plan.steps[0]?.skipped_rungs.map((s) => s.reason_code)).toContain(
      'L2_CATALOG_QUARANTINED_OR_STALE',
    );
  });

  it('selects L4 paid API only when paid_mode is enabled, handoff disallowed, and budget covers estimate', () => {
    const plan = buildCascadePlanPreview(
      {
        goal: 'Complex technical synthesis',
        requested_class: 'P1',
        mode: 'online',
        steps: [
          {
            title: 'Deep synthesis',
            role: 'worker',
            deterministic_possible: false,
            allow_manual_handoff: false,
            estimated_micro_usd: 150_000,
          },
        ],
      },
      {
        ...BASE_ENV,
        online_devices: 0,
        free_models_ready: 0,
        paid_mode: 'ask',
        paid_monthly_cap_micro_usd: 500_000,
        paid_monthly_used_micro_usd: 100_000,
      },
      1_770_000_000_000,
      'f'.repeat(64),
    );
    expect(plan.steps[0]?.selected_rung).toBe('L4');
    expect(plan.requires_owner_paid_confirmation).toBe(true);
    expect(plan.worst_case_micro_usd).toBe(150_000);
  });

  it('enforces strict request validation (rejects P3, >6 stages, unknown keys)', () => {
    expect(validateCascadePreviewRequest({ ...SYNTHETIC_CASCADE_DEMO, requested_class: 'P3' })).toBeNull();
    expect(
      validateCascadePreviewRequest({
        ...SYNTHETIC_CASCADE_DEMO,
        steps: Array.from({ length: 7 }, (_, i) => ({
          title: `Stage ${i + 1}`,
          role: 'worker',
          deterministic_possible: true,
        })),
      }),
    ).toBeNull();
    expect(validateCascadePreviewRequest({ ...SYNTHETIC_CASCADE_DEMO, extra: 1 })).toBeNull();
    expect(validateCascadePreviewRequest(SYNTHETIC_CASCADE_DEMO)).not.toBeNull();
  });
});
