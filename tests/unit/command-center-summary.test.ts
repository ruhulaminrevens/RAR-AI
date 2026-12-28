import { describe, expect, it } from 'vitest';
import {
  classifyDeviceConnectivity,
  COMMAND_CENTER_POLICY,
  COMMAND_CENTER_SCHEMA,
  EVAL_P95_THRESHOLD_MS,
  IMMUTABLE_SAFETY_BOUNDARY,
  synthesizeCommandCenter,
  type CommandCenterTelemetry,
} from '../../shared/commandCenter/summary';

function emptyTelemetry(overrides?: Partial<CommandCenterTelemetry>): CommandCenterTelemetry {
  return {
    generated_at: 1_770_000_000_000,
    decisions: {
      total: 0,
      review_required: 0,
      selected_advisory: 0,
      pending: 0,
      helpful: 0,
      not_helpful: 0,
      uncertain: 0,
      hotspots: [],
    },
    tasks: {
      total: 0,
      active: 0,
      queued: 0,
      waiting_device: 0,
      running: 0,
      needs_input: 0,
      paused_budget: 0,
      cancelling: 0,
      completed: 0,
      failed: 0,
      cancelled: 0,
      reconciliation_required: 0,
      waiting_approvals: 0,
    },
    devices: {
      total: 0,
      active: 0,
      revoked: 0,
      online: 0,
      stale: 0,
      offline: 0,
      local_stop_active: 0,
      pending_manifest: 0,
    },
    children: {
      total: 0,
      enabled: 0,
      used_today: 0,
      daily_limit_total: 0,
      monthly_reserved_micro_usd: 0,
      items: [],
    },
    knowledge: {
      total: 0,
      shared: 0,
      total_chars: 0,
    },
    memories: {
      has_profile: false,
      note_count: 0,
      total_chars: 0,
    },
    models: {
      catalog_total: 0,
      quarantined: 0,
      stale_count: 0,
      eval_runs: 0,
      eval_failures_total: 0,
      eval_provider_errors_total: 0,
      slow_p95_count: 0,
      max_p95_ms: null,
      latest_evals: [],
    },
    ...overrides,
  };
}

describe('shared/commandCenter/summary (T168 pure L0 synthesizer)', () => {
  it('freezes IMMUTABLE_SAFETY_BOUNDARY with all hard governance invariants', () => {
    expect(Object.isFrozen(IMMUTABLE_SAFETY_BOUNDARY)).toBe(true);
    expect(IMMUTABLE_SAFETY_BOUNDARY).toEqual({
      authorization: false,
      execution: 'NOT_RUN',
      zero_ai_calls: true,
      read_only: true,
      p3_egress_blocked: true,
      owner_only: true,
      max_sequential_roles: 4,
      auto_policy_mutation: false,
      auto_deploy: false,
    });
    expect(() => {
      (IMMUTABLE_SAFETY_BOUNDARY as { authorization: boolean }).authorization = true;
    }).toThrow(TypeError);
  });

  it('reports honest idle / not_configured statuses on empty telemetry (never fake ready)', () => {
    const summary = synthesizeCommandCenter(emptyTelemetry());
    expect(summary.schema).toBe(COMMAND_CENTER_SCHEMA);
    expect(summary.policy).toBe(COMMAND_CENTER_POLICY);
    expect(summary.safety_boundary).toBe(IMMUTABLE_SAFETY_BOUNDARY);
    expect(summary.signals).toEqual([]);

    const statuses = Object.fromEntries(summary.workspaces.map((w) => [w.id, w.status]));
    expect(statuses).toEqual({
      decisions: 'idle',
      agent: 'not_configured',
      children: 'not_configured',
      memory_knowledge: 'idle',
      model_governance: 'not_configured',
    });
    expect(Object.values(statuses)).not.toContain('ready');
  });

  it('reports ready statuses only when workspaces have healthy live activity/config', () => {
    const t = emptyTelemetry({
      decisions: {
        total: 3,
        review_required: 1,
        selected_advisory: 2,
        pending: 0,
        helpful: 3,
        not_helpful: 0,
        uncertain: 0,
        hotspots: [
          {
            domain: 'planning',
            count: 3,
            review_required: 1,
            not_helpful: 0,
            uncertain: 0,
            helpful: 3,
            pending: 0,
          },
        ],
      },
      tasks: {
        ...emptyTelemetry().tasks,
        total: 1,
        active: 1,
        running: 1,
      },
      devices: {
        ...emptyTelemetry().devices,
        total: 1,
        active: 1,
        online: 1,
      },
      children: {
        total: 4,
        enabled: 1,
        used_today: 5,
        daily_limit_total: 30,
        monthly_reserved_micro_usd: 0,
        items: [
          { id: 'finance', name: 'NABIAD Finance Suite', enabled: true, daily_limit: 30, used_today: 5 },
        ],
      },
      knowledge: { total: 2, shared: 1, total_chars: 250 },
      memories: { has_profile: true, note_count: 1, total_chars: 120 },
      models: {
        catalog_total: 2,
        quarantined: 0,
        stale_count: 0,
        eval_runs: 1,
        eval_failures_total: 0,
        eval_provider_errors_total: 0,
        slow_p95_count: 0,
        max_p95_ms: 400,
        latest_evals: [],
      },
    });
    const summary = synthesizeCommandCenter(t);
    expect(summary.signals).toEqual([]);
    const statuses = Object.fromEntries(summary.workspaces.map((w) => [w.id, w.status]));
    expect(statuses).toEqual({
      decisions: 'ready',
      agent: 'ready',
      children: 'ready',
      memory_knowledge: 'ready',
      model_governance: 'ready',
    });
  });

  it('distinguishes idle vs attention vs blocked workspaces accurately', () => {
    // Agent idle when device online and 0 active tasks
    const idleAgent = synthesizeCommandCenter(
      emptyTelemetry({
        devices: { ...emptyTelemetry().devices, total: 1, active: 1, online: 1 },
        children: {
          total: 4,
          enabled: 0,
          used_today: 0,
          daily_limit_total: 0,
          monthly_reserved_micro_usd: 0,
          items: [
            { id: 'finance', name: 'NABIAD Finance Suite', enabled: false, daily_limit: 30, used_today: 0 },
          ],
        },
      }),
    );
    expect(idleAgent.workspaces.find((w) => w.id === 'agent')?.status).toBe('idle');
    expect(idleAgent.workspaces.find((w) => w.id === 'children')?.status).toBe('idle');

    // Agent attention when active device is offline, and children attention when at daily_limit
    const attentionState = synthesizeCommandCenter(
      emptyTelemetry({
        devices: { ...emptyTelemetry().devices, total: 1, active: 1, offline: 1 },
        children: {
          total: 1,
          enabled: 1,
          used_today: 30,
          daily_limit_total: 30,
          monthly_reserved_micro_usd: 0,
          items: [
            { id: 'finance', name: 'NABIAD Finance Suite', enabled: true, daily_limit: 30, used_today: 30 },
          ],
        },
      }),
    );
    expect(attentionState.workspaces.find((w) => w.id === 'agent')?.status).toBe('attention');
    expect(attentionState.workspaces.find((w) => w.id === 'children')?.status).toBe('attention');

    // Agent blocked when local_stop active
    const blockedState = synthesizeCommandCenter(
      emptyTelemetry({
        devices: { ...emptyTelemetry().devices, total: 1, active: 1, online: 1, local_stop_active: 1 },
      }),
    );
    expect(blockedState.workspaces.find((w) => w.id === 'agent')?.status).toBe('blocked');
  });

  it('triggers EVAL_LATENCY_P95_HIGH strictly at > 400ms (not at 400ms)', () => {
    const atThreshold = synthesizeCommandCenter(
      emptyTelemetry({
        models: {
          ...emptyTelemetry().models,
          catalog_total: 1,
          eval_runs: 1,
          slow_p95_count: 0,
          max_p95_ms: EVAL_P95_THRESHOLD_MS,
        },
      }),
    );
    expect(atThreshold.signals.map((s) => s.code)).not.toContain('EVAL_LATENCY_P95_HIGH');
    expect(atThreshold.workspaces.find((w) => w.id === 'model_governance')?.status).toBe('ready');

    const aboveThreshold = synthesizeCommandCenter(
      emptyTelemetry({
        models: {
          ...emptyTelemetry().models,
          catalog_total: 1,
          eval_runs: 1,
          slow_p95_count: 1,
          max_p95_ms: EVAL_P95_THRESHOLD_MS + 1,
        },
      }),
    );
    const sig = aboveThreshold.signals.find((s) => s.code === 'EVAL_LATENCY_P95_HIGH');
    expect(sig).toEqual({
      id: 'sig:eval_latency_p95_high',
      code: 'EVAL_LATENCY_P95_HIGH',
      severity: 'medium',
      workspace: 'model_governance',
      metric: 401,
      threshold: 400,
      action_hint_key: 'EVAL_LATENCY_P95_HIGH',
      requires_owner_review: true,
      auto_applied: false,
    });
    expect(aboveThreshold.workspaces.find((w) => w.id === 'model_governance')?.status).toBe('attention');
  });

  it('emits all 9 L0 RSI signals sorted deterministically by severity then code', () => {
    const summary = synthesizeCommandCenter(
      emptyTelemetry({
        decisions: {
          total: 4,
          review_required: 2,
          selected_advisory: 2,
          pending: 1,
          helpful: 1,
          not_helpful: 1,
          uncertain: 1,
          hotspots: [
            {
              domain: 'security',
              count: 2,
              review_required: 2,
              not_helpful: 0,
              uncertain: 0,
              helpful: 0,
              pending: 2,
            },
            {
              domain: 'finance',
              count: 2,
              review_required: 0,
              not_helpful: 1,
              uncertain: 0,
              helpful: 1,
              pending: 0,
            },
          ],
        },
        tasks: {
          ...emptyTelemetry().tasks,
          total: 3,
          active: 2,
          running: 1,
          needs_input: 1,
          reconciliation_required: 1,
          waiting_approvals: 2,
        },
        devices: {
          ...emptyTelemetry().devices,
          total: 2,
          active: 2,
          online: 1,
          offline: 1,
          local_stop_active: 1,
          pending_manifest: 1,
        },
        models: {
          catalog_total: 3,
          quarantined: 1,
          stale_count: 2,
          eval_runs: 3,
          eval_failures_total: 2,
          eval_provider_errors_total: 1,
          slow_p95_count: 1,
          max_p95_ms: 650,
          latest_evals: [],
        },
      }),
    );

    expect(summary.signals.map((s) => [s.code, s.severity, s.metric])).toEqual([
      ['DEVICE_LOCAL_STOP', 'critical', 1],
      ['TASK_RECONCILIATION_REQUIRED', 'critical', 1],
      ['WAITING_APPROVALS', 'high', 3],
      ['MODEL_QUARANTINED', 'high', 1],
      ['EVAL_LATENCY_P95_HIGH', 'medium', 650],
      ['EVAL_FAILURES_PRESENT', 'medium', 3],
      ['DECISION_HOTSPOT', 'medium', 2],
      ['DEVICE_PENDING_MANIFEST', 'medium', 1],
      ['MODEL_CATALOG_STALE', 'info', 2],
    ]);

    for (const sig of summary.signals) {
      expect(sig.requires_owner_review).toBe(true);
      expect(sig.auto_applied).toBe(false);
      expect(sig.action_hint_key).toBe(sig.code);
    }
  });

  it('classifies device connectivity boundaries identically to agent tasks', () => {
    const now = 1_000_000;
    expect(classifyDeviceConnectivity(null, now)).toBe('offline');
    expect(classifyDeviceConnectivity(now - 60_000, now)).toBe('online');
    expect(classifyDeviceConnectivity(now - 60_001, now)).toBe('stale');
    expect(classifyDeviceConnectivity(now - 120_000, now)).toBe('stale');
    expect(classifyDeviceConnectivity(now - 120_001, now)).toBe('offline');
  });
});
