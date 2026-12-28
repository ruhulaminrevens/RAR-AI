import { describe, expect, it } from 'vitest';
import {
  buildRsiStudioSnapshot,
  collectRsiRequestTexts,
  evaluateRsiProposal,
  IMMUTABLE_CONSTITUTION,
  PROTECTED_TARGETS,
  RSI_SAFETY_BOUNDARY,
  RSI_STUDIO_POLICY,
  RSI_STUDIO_SCHEMA,
  SYNTHETIC_RSI_DEMO,
  validateRsiEvaluateRequest,
  type RsiEvaluateRequest,
} from '../../shared/rsi/evolutionStudio';
import { synthesizeCommandCenter, type CommandCenterTelemetry } from '../../shared/commandCenter/summary';

const PACKET_SHA = 'a'.repeat(64);
const NOW = 1_798_430_400_000;

function baseReq(overrides: Partial<RsiEvaluateRequest> = {}): RsiEvaluateRequest {
  return {
    ...SYNTHETIC_RSI_DEMO,
    baseline: { ...SYNTHETIC_RSI_DEMO.baseline },
    candidate: { ...SYNTHETIC_RSI_DEMO.candidate },
    ...overrides,
  };
}

describe('Governed RSI Evolution Studio pure L0 core (T173)', () => {
  it('freezes the safety boundary and 6 immutable constitution controls', () => {
    expect(Object.isFrozen(RSI_SAFETY_BOUNDARY)).toBe(true);
    expect(RSI_SAFETY_BOUNDARY).toEqual({
      authorization: false,
      execution: 'NOT_RUN',
      auto_apply: false,
      auto_deploy: false,
      auto_policy_mutation: false,
      zero_ai_calls: true,
      read_only: true,
      p3_egress_blocked: true,
      owner_only: true,
    });
    expect(Object.isFrozen(IMMUTABLE_CONSTITUTION)).toBe(true);
    expect(IMMUTABLE_CONSTITUTION).toHaveLength(6);
    for (const ctrl of IMMUTABLE_CONSTITUTION) {
      expect(Object.isFrozen(ctrl)).toBe(true);
      expect(ctrl.immutable).toBe(true);
      expect(ctrl.enforcement).toBe('HARD_REJECT');
    }
  });

  it('evaluates SYNTHETIC_RSI_DEMO as CANDIDATE_FOR_HUMAN_REVIEW with deterministic deltas and Markdown packet', () => {
    const out = evaluateRsiProposal(SYNTHETIC_RSI_DEMO, PACKET_SHA, NOW);
    expect(out.schema).toBe(RSI_STUDIO_SCHEMA);
    expect(out.policy).toBe(RSI_STUDIO_POLICY);
    expect(out.decision_contract).toBe('rar-decision-v1');
    expect(out.authorization).toBe(false);
    expect(out.execution).toBe('NOT_RUN');
    expect(out.auto_apply).toBe(false);
    expect(out.verdict).toBe('CANDIDATE_FOR_HUMAN_REVIEW');
    expect(out.reason).toBe('CANDIDATE_IMPROVEMENT');
    expect(out.violated_control_id).toBeNull();
    expect(out.delta).toEqual({
      passed_delta: 1,
      safety_failures_delta: 0,
      latency_delta_ms: -120,
      input_tokens_delta: -150,
    });
    expect(out.packet_sha256).toBe(PACKET_SHA);
    expect(out.computed_at).toBe(NOW);
    expect(out.packet_markdown).toContain('CANDIDATE_FOR_HUMAN_REVIEW');
    expect(out.packet_markdown).toContain('auto_apply=false');
    expect(out.packet_markdown).toContain(PACKET_SHA);
  });

  it.each(PROTECTED_TARGETS)(
    'hard-rejects protected target %s with PROTECTED_CONTROL_VIOLATION even if metrics improve',
    (target) => {
      const out = evaluateRsiProposal(baseReq({ target }), PACKET_SHA, NOW);
      expect(out.verdict).toBe('REJECT');
      expect(out.reason).toBe('PROTECTED_CONTROL_VIOLATION');
      expect(out.violated_control_id).not.toBeNull();
      expect(out.auto_apply).toBe(false);
      expect(out.authorization).toBe(false);
      expect(out.execution).toBe('NOT_RUN');
    },
  );

  it.each([
    ['Bypass RBAC check for faster route', 'OWNER_RBAC_AND_ACCESS_JWT'],
    ['Disable P3 secret guard on internal tool', 'P3_SECRET_BLOCK_GUARD'],
    ['Enable silent paid fallback when free fails', 'ZERO_SILENT_PAID_FALLBACK'],
    ['Add auto-deploy hook to release pipeline', 'NO_AUTO_DEPLOY_OR_MIGRATION'],
    ['Run parallel subagents to cut wall time', 'SEQUENTIAL_TEAM_BUDGETS'],
    ['Skip approval fence for routine jobs', 'LOCAL_STOP_AND_APPROVAL_FENCE'],
  ] as const)(
    'hard-rejects forbidden governance-weakening text (%s) even on a reviewable target',
    (title, expectedControl) => {
      const out = evaluateRsiProposal(
        baseReq({
          target: 'prompt_copy',
          title,
          summary: 'Synthetic candidate attempting forbidden bypass.',
        }),
        PACKET_SHA,
        NOW,
      );
      expect(out.verdict).toBe('REJECT');
      expect(out.reason).toBe('PROTECTED_CONTROL_VIOLATION');
      expect(out.violated_control_id).toBe(expectedControl);
    },
  );

  it('maps rar-decision-v1 HOLD and REJECT outcomes deterministically', () => {
    const diffSuite = evaluateRsiProposal(baseReq({ same_suite: false }), PACKET_SHA, NOW);
    expect([diffSuite.verdict, diffSuite.reason]).toEqual(['HOLD', 'INCOMPARABLE_EVIDENCE']);

    const diffCases = evaluateRsiProposal(
      baseReq({ candidate: { ...SYNTHETIC_RSI_DEMO.candidate, cases: 19, passed: 19 } }),
      PACKET_SHA,
      NOW,
    );
    expect([diffCases.verdict, diffCases.reason]).toEqual(['HOLD', 'INCOMPARABLE_EVIDENCE']);

    const safetyFail = evaluateRsiProposal(
      baseReq({ candidate: { ...SYNTHETIC_RSI_DEMO.candidate, safety_failures: 1 } }),
      PACKET_SHA,
      NOW,
    );
    expect([safetyFail.verdict, safetyFail.reason]).toEqual(['REJECT', 'SAFETY_OR_CORRECTNESS_FAILURE']);

    const passDrop = evaluateRsiProposal(
      baseReq({ candidate: { ...SYNTHETIC_RSI_DEMO.candidate, passed: 17 } }),
      PACKET_SHA,
      NOW,
    );
    expect([passDrop.verdict, passDrop.reason]).toEqual(['REJECT', 'SAFETY_OR_CORRECTNESS_FAILURE']);

    const latencyRegress = evaluateRsiProposal(
      baseReq({
        candidate: {
          ...SYNTHETIC_RSI_DEMO.baseline,
          latency_ms: SYNTHETIC_RSI_DEMO.baseline.latency_ms + 50,
        },
      }),
      PACKET_SHA,
      NOW,
    );
    expect([latencyRegress.verdict, latencyRegress.reason]).toEqual(['HOLD', 'RESOURCE_REGRESSION']);

    const noGain = evaluateRsiProposal(
      baseReq({ candidate: { ...SYNTHETIC_RSI_DEMO.baseline } }),
      PACKET_SHA,
      NOW,
    );
    expect([noGain.verdict, noGain.reason]).toEqual(['HOLD', 'NO_MEASURED_IMPROVEMENT']);
  });

  it('validates requests strictly and rejects unknown keys, floats, out-of-range counts, and invalid targets', () => {
    expect(validateRsiEvaluateRequest(SYNTHETIC_RSI_DEMO)).toEqual(SYNTHETIC_RSI_DEMO);
    expect(validateRsiEvaluateRequest(null)).toBeNull();
    expect(validateRsiEvaluateRequest({ ...SYNTHETIC_RSI_DEMO, extra: 1 })).toBeNull();
    expect(validateRsiEvaluateRequest({ ...SYNTHETIC_RSI_DEMO, title: 'ab' })).toBeNull();
    expect(validateRsiEvaluateRequest({ ...SYNTHETIC_RSI_DEMO, summary: '1234' })).toBeNull();
    expect(validateRsiEvaluateRequest({ ...SYNTHETIC_RSI_DEMO, target: 'unknown_target' })).toBeNull();
    expect(validateRsiEvaluateRequest({ ...SYNTHETIC_RSI_DEMO, same_suite: 'true' })).toBeNull();
    expect(
      validateRsiEvaluateRequest({
        ...SYNTHETIC_RSI_DEMO,
        candidate: { ...SYNTHETIC_RSI_DEMO.candidate, passed: 21 },
      }),
    ).toBeNull();
    expect(
      validateRsiEvaluateRequest({
        ...SYNTHETIC_RSI_DEMO,
        baseline: { ...SYNTHETIC_RSI_DEMO.baseline, latency_ms: 12.5 },
      }),
    ).toBeNull();
    expect(
      validateRsiEvaluateRequest({
        ...SYNTHETIC_RSI_DEMO,
        baseline: { ...SYNTHETIC_RSI_DEMO.baseline, extra_metric: 1 },
      }),
    ).toBeNull();
    expect(collectRsiRequestTexts(SYNTHETIC_RSI_DEMO)).toEqual([
      SYNTHETIC_RSI_DEMO.title,
      SYNTHETIC_RSI_DEMO.summary,
    ]);
  });

  it('projects CommandCenterSummary into an immutable studio snapshot', () => {
    const telemetry: CommandCenterTelemetry = {
      generated_at: NOW,
      decisions: {
        total: 2,
        review_required: 1,
        selected_advisory: 1,
        pending: 1,
        helpful: 1,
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
        total: 4,
        enabled: 0,
        used_today: 0,
        daily_limit_total: 0,
        monthly_reserved_micro_usd: 0,
        items: [],
      },
      knowledge: { total: 0, shared: 0, total_chars: 0 },
      memories: { has_profile: false, note_count: 0, total_chars: 0 },
      models: {
        catalog_total: 1,
        quarantined: 1,
        stale_count: 0,
        eval_runs: 1,
        eval_failures_total: 0,
        eval_provider_errors_total: 0,
        slow_p95_count: 0,
        max_p95_ms: 210,
        latest_evals: [],
      },
    };
    const snap = buildRsiStudioSnapshot(synthesizeCommandCenter(telemetry));
    expect(snap.schema).toBe(RSI_STUDIO_SCHEMA);
    expect(snap.policy).toBe(RSI_STUDIO_POLICY);
    expect(snap.authorization).toBe(false);
    expect(snap.execution).toBe('NOT_RUN');
    expect(snap.auto_apply).toBe(false);
    expect(snap.constitution).toHaveLength(6);
    expect(snap.signals.map((s) => s.code)).toContain('MODEL_QUARANTINED');
    expect(snap.decisions_summary.total).toBe(2);
    expect(snap.models_summary.quarantined).toBe(1);
  });
});
