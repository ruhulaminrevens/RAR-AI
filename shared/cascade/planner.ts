/**
 * Pure L0–L4 Cascade Plan Preview engine (T170; R36–R42, ADR12, D-AAB-02).
 *
 * Hard invariants:
 * - Runtime-agnostic pure TypeScript (zero Node/DOM/Cloudflare imports).
 * - Strictly dry-run preview only: authorization=false, execution='NOT_RUN', zero AI calls.
 * - Sequential Team / Router workflow: <= 4 distinct roles (planner, worker, reviewer, reporter),
 *   <= 6 stages, shared 8 model calls / 12 tool attempts / 15 min active time budget ceiling.
 * - R42 ladder: L0 (deterministic code) -> L1 (local PC) -> L2 (free cloud) -> L3 (manual handoff)
 *   -> L4 (owner-approved paid API with explicit per-step confirmation; never a silent fallback).
 * - Data-class gates: P3 is rejected at schema AND API secret guard (422 P3_BLOCKED).
 *   P2 blocks external cloud rungs unless a fresh, non-quarantined model has a recorded retention policy.
 *   Private mode blocks all cloud/external rungs (L2, L3, L4).
 */

export const CASCADE_SCHEMA = 1 as const;
export const CASCADE_POLICY = 'rar-cascade-v1' as const;
export const CASCADE_MAX_ROLES = 4 as const;
export const CASCADE_MAX_STAGES = 6 as const;
export const CASCADE_MAX_STEP_MICRO_USD = 5_000_000;

export const CASCADE_ROLES = ['planner', 'worker', 'reviewer', 'reporter'] as const;
export type CascadeRole = (typeof CASCADE_ROLES)[number];

export const CASCADE_DATA_CLASSES = ['P0', 'P1', 'P2'] as const;
export type CascadeDataClass = (typeof CASCADE_DATA_CLASSES)[number];

export const CASCADE_MODES = ['online', 'hybrid', 'private'] as const;
export type CascadeMode = (typeof CASCADE_MODES)[number];

export type CascadeRung = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';

export type CascadeSkipReason =
  | 'L0_NOT_DETERMINISTIC'
  | 'L1_NO_ONLINE_DEVICE'
  | 'L1_DEVICE_LOCAL_STOP'
  | 'L2_PRIVATE_MODE_BLOCKED'
  | 'L2_P2_NO_RETENTION_POLICY'
  | 'L2_NO_VERIFIED_FREE_MODEL'
  | 'L2_CATALOG_QUARANTINED_OR_STALE'
  | 'L2_LOCAL_DEVICE_REQUIRED'
  | 'L3_PRIVATE_MODE_BLOCKED'
  | 'L3_P2_EXTERNAL_HANDOFF_BLOCKED'
  | 'L3_LOCAL_DEVICE_REQUIRED'
  | 'L4_PRIVATE_MODE_BLOCKED'
  | 'L4_P2_NO_RETENTION_POLICY'
  | 'L4_PAID_MODE_OFF'
  | 'L4_BUDGET_INSUFFICIENT'
  | 'L4_NO_PAID_ESTIMATE'
  | 'L4_LOCAL_DEVICE_REQUIRED';

export const CASCADE_BUDGET_CEILING = Object.freeze({
  max_model_calls: 8,
  max_tool_attempts: 12,
  max_active_minutes: 15,
  max_roles: CASCADE_MAX_ROLES,
  max_stages: CASCADE_MAX_STAGES,
} as const);

export type CascadeBudgetCeiling = typeof CASCADE_BUDGET_CEILING;

export const CASCADE_SAFETY_BOUNDARY = Object.freeze({
  authorization: false,
  execution: 'NOT_RUN',
  zero_ai_calls: true,
  read_only: true,
  no_silent_fallback: true,
  sequential_only: true,
  p3_egress_blocked: true,
  owner_only: true,
} as const);

export type CascadeSafetyBoundary = typeof CASCADE_SAFETY_BOUNDARY;

export interface CascadeStepInput {
  title: string;
  role: CascadeRole;
  deterministic_possible: boolean;
  requires_local_device?: boolean;
  allow_manual_handoff?: boolean;
  estimated_micro_usd?: number;
}

export interface CascadePreviewRequest {
  goal: string;
  requested_class: CascadeDataClass;
  mode: CascadeMode;
  steps: CascadeStepInput[];
}

export interface CascadeEnvironment {
  online_devices: number;
  local_stop_devices: number;
  free_models_ready: number;
  quarantined_models: number;
  stale_models: number;
  p2_approved_models: number;
  eval_failures_total: number;
  slow_p95_count: number;
  paid_mode: 'off' | 'ask' | 'auto';
  paid_monthly_cap_micro_usd: number;
  paid_monthly_used_micro_usd: number;
}

export interface SkippedRung {
  rung: CascadeRung;
  reason_code: CascadeSkipReason;
}

export interface CascadeStepPlan {
  step_index: number;
  title: string;
  role: CascadeRole;
  selected_rung: CascadeRung | 'BLOCKED';
  estimated_micro_usd: number;
  requires_owner_confirmation: boolean;
  skipped_rungs: SkippedRung[];
}

export interface CascadePlanPreview {
  schema: typeof CASCADE_SCHEMA;
  policy: typeof CASCADE_POLICY;
  computed_at: number;
  input_sha256: string;
  authorization: false;
  execution: 'NOT_RUN';
  no_silent_fallback: true;
  sequential_only: true;
  safety_boundary: CascadeSafetyBoundary;
  budget_ceiling: CascadeBudgetCeiling;
  goal: string;
  requested_class: CascadeDataClass;
  mode: CascadeMode;
  distinct_roles_count: number;
  stage_count: number;
  worst_case_micro_usd: number;
  requires_owner_paid_confirmation: boolean;
  blocked_steps_count: number;
  steps: CascadeStepPlan[];
  environment: CascadeEnvironment;
}

const ROLE_SET = new Set<string>(CASCADE_ROLES);
const CLASS_SET = new Set<string>(CASCADE_DATA_CLASSES);
const MODE_SET = new Set<string>(CASCADE_MODES);
const ALLOWED_TOP_KEYS = new Set(['goal', 'requested_class', 'mode', 'steps']);
const ALLOWED_STEP_KEYS = new Set([
  'title',
  'role',
  'deterministic_possible',
  'requires_local_device',
  'allow_manual_handoff',
  'estimated_micro_usd',
]);

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

/** Strict request validator enforcing <= 6 stages, <= 4 roles, and P0/P1/P2 only (never P3). */
export function validateCascadePreviewRequest(raw: unknown): CascadePreviewRequest | null {
  if (!isPlainObject(raw)) return null;
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_TOP_KEYS.has(key)) return null;
  }
  const goal = raw['goal'];
  const requestedClass = raw['requested_class'];
  const mode = raw['mode'];
  const rawSteps = raw['steps'];
  if (typeof goal !== 'string') return null;
  const cleanGoal = goal.trim();
  if (cleanGoal.length < 3 || cleanGoal.length > 500) return null;
  if (typeof requestedClass !== 'string' || !CLASS_SET.has(requestedClass)) return null;
  if (typeof mode !== 'string' || !MODE_SET.has(mode)) return null;
  if (!Array.isArray(rawSteps) || rawSteps.length < 1 || rawSteps.length > CASCADE_MAX_STAGES) {
    return null;
  }

  const steps: CascadeStepInput[] = [];
  const distinctRoles = new Set<CascadeRole>();
  for (const item of rawSteps) {
    if (!isPlainObject(item)) return null;
    for (const k of Object.keys(item)) {
      if (!ALLOWED_STEP_KEYS.has(k)) return null;
    }
    const title = item['title'];
    const role = item['role'];
    const deterministic = item['deterministic_possible'];
    const reqLocal = item['requires_local_device'];
    const allowHandoff = item['allow_manual_handoff'];
    const estMicro = item['estimated_micro_usd'];

    if (typeof title !== 'string') return null;
    const cleanTitle = title.trim();
    if (cleanTitle.length < 2 || cleanTitle.length > 120) return null;
    if (typeof role !== 'string' || !ROLE_SET.has(role)) return null;
    if (typeof deterministic !== 'boolean') return null;
    if (reqLocal !== undefined && typeof reqLocal !== 'boolean') return null;
    if (allowHandoff !== undefined && typeof allowHandoff !== 'boolean') return null;
    if (
      estMicro !== undefined &&
      (typeof estMicro !== 'number' ||
        !Number.isSafeInteger(estMicro) ||
        estMicro < 0 ||
        estMicro > CASCADE_MAX_STEP_MICRO_USD)
    ) {
      return null;
    }

    distinctRoles.add(role as CascadeRole);
    steps.push({
      title: cleanTitle,
      role: role as CascadeRole,
      deterministic_possible: deterministic,
      ...(reqLocal !== undefined ? { requires_local_device: reqLocal } : {}),
      ...(allowHandoff !== undefined ? { allow_manual_handoff: allowHandoff } : {}),
      ...(estMicro !== undefined ? { estimated_micro_usd: estMicro } : {}),
    });
  }

  if (distinctRoles.size > CASCADE_MAX_ROLES) return null;

  return {
    goal: cleanGoal,
    requested_class: requestedClass as CascadeDataClass,
    mode: mode as CascadeMode,
    steps,
  };
}

/** Collects all user-entered strings for P3 secret scanning before planning. */
export function collectCascadeRequestTexts(req: CascadePreviewRequest): string[] {
  return [req.goal, ...req.steps.map((s) => s.title)];
}

/** Pure L0–L4 deterministic cascade dry-run planner. Never invokes AI or mutates state. */
export function buildCascadePlanPreview(
  req: CascadePreviewRequest,
  env: CascadeEnvironment,
  computedAt: number,
  inputSha256: string,
): CascadePlanPreview {
  const remainingPaidBudget = Math.max(0, env.paid_monthly_cap_micro_usd - env.paid_monthly_used_micro_usd);
  let reservedInPlan = 0;
  let worstCaseMicroUsd = 0;
  let blockedStepsCount = 0;
  const distinctRoles = new Set<CascadeRole>();

  const plannedSteps: CascadeStepPlan[] = req.steps.map((step, idx) => {
    distinctRoles.add(step.role);
    const skipped: SkippedRung[] = [];
    const reqLocal = step.requires_local_device === true;
    const allowHandoff = step.allow_manual_handoff !== false;
    const stepEst = step.estimated_micro_usd ?? 0;

    // L0: Deterministic code / pure rules (always preferred when possible and not needing local device).
    if (step.deterministic_possible && !reqLocal) {
      return {
        step_index: idx + 1,
        title: step.title,
        role: step.role,
        selected_rung: 'L0',
        estimated_micro_usd: 0,
        requires_owner_confirmation: false,
        skipped_rungs: skipped,
      };
    }
    skipped.push({ rung: 'L0', reason_code: 'L0_NOT_DETERMINISTIC' });

    // L1: Local PC companion / local runtime (D-AAB-02).
    if (env.local_stop_devices > 0) {
      skipped.push({ rung: 'L1', reason_code: 'L1_DEVICE_LOCAL_STOP' });
    } else if (env.online_devices > 0 && (req.mode !== 'online' || reqLocal)) {
      return {
        step_index: idx + 1,
        title: step.title,
        role: step.role,
        selected_rung: 'L1',
        estimated_micro_usd: 0,
        requires_owner_confirmation: false,
        skipped_rungs: skipped,
      };
    } else if (env.online_devices === 0) {
      skipped.push({ rung: 'L1', reason_code: 'L1_NO_ONLINE_DEVICE' });
    } else {
      // Online mode when device doesn't need local execution still checks L1 if hybrid/private;
      // in online mode with online device we can still prefer L1 if deterministic isn't possible:
      return {
        step_index: idx + 1,
        title: step.title,
        role: step.role,
        selected_rung: 'L1',
        estimated_micro_usd: 0,
        requires_owner_confirmation: false,
        skipped_rungs: skipped,
      };
    }

    // L2: Free cloud models (model_catalog verified-free, non-quarantined, fresh, P2 retention gate).
    if (reqLocal) {
      skipped.push({ rung: 'L2', reason_code: 'L2_LOCAL_DEVICE_REQUIRED' });
    } else if (req.mode === 'private') {
      skipped.push({ rung: 'L2', reason_code: 'L2_PRIVATE_MODE_BLOCKED' });
    } else if (req.requested_class === 'P2' && env.p2_approved_models === 0) {
      skipped.push({ rung: 'L2', reason_code: 'L2_P2_NO_RETENTION_POLICY' });
    } else if (env.free_models_ready > 0) {
      return {
        step_index: idx + 1,
        title: step.title,
        role: step.role,
        selected_rung: 'L2',
        estimated_micro_usd: 0,
        requires_owner_confirmation: false,
        skipped_rungs: skipped,
      };
    } else if (env.quarantined_models > 0 || env.stale_models > 0) {
      skipped.push({ rung: 'L2', reason_code: 'L2_CATALOG_QUARANTINED_OR_STALE' });
    } else {
      skipped.push({ rung: 'L2', reason_code: 'L2_NO_VERIFIED_FREE_MODEL' });
    }

    // L3: Manual owner handoff (R42 copy-only prompt + fixed official link; never automates).
    if (reqLocal) {
      skipped.push({ rung: 'L3', reason_code: 'L3_LOCAL_DEVICE_REQUIRED' });
    } else if (req.mode === 'private') {
      skipped.push({ rung: 'L3', reason_code: 'L3_PRIVATE_MODE_BLOCKED' });
    } else if (req.requested_class === 'P2' && env.p2_approved_models === 0) {
      skipped.push({ rung: 'L3', reason_code: 'L3_P2_EXTERNAL_HANDOFF_BLOCKED' });
    } else if (allowHandoff) {
      return {
        step_index: idx + 1,
        title: step.title,
        role: step.role,
        selected_rung: 'L3',
        estimated_micro_usd: 0,
        requires_owner_confirmation: true,
        skipped_rungs: skipped,
      };
    }

    // L4: Owner-approved paid API (ADR12; explicit owner confirmation every time; never silent fallback).
    if (reqLocal) {
      skipped.push({ rung: 'L4', reason_code: 'L4_LOCAL_DEVICE_REQUIRED' });
    } else if (req.mode === 'private') {
      skipped.push({ rung: 'L4', reason_code: 'L4_PRIVATE_MODE_BLOCKED' });
    } else if (req.requested_class === 'P2' && env.p2_approved_models === 0) {
      skipped.push({ rung: 'L4', reason_code: 'L4_P2_NO_RETENTION_POLICY' });
    } else if (env.paid_mode === 'off') {
      skipped.push({ rung: 'L4', reason_code: 'L4_PAID_MODE_OFF' });
    } else if (stepEst <= 0) {
      skipped.push({ rung: 'L4', reason_code: 'L4_NO_PAID_ESTIMATE' });
    } else if (reservedInPlan + stepEst > remainingPaidBudget) {
      skipped.push({ rung: 'L4', reason_code: 'L4_BUDGET_INSUFFICIENT' });
    } else {
      reservedInPlan += stepEst;
      worstCaseMicroUsd += stepEst;
      return {
        step_index: idx + 1,
        title: step.title,
        role: step.role,
        selected_rung: 'L4',
        estimated_micro_usd: stepEst,
        requires_owner_confirmation: true,
        skipped_rungs: skipped,
      };
    }

    blockedStepsCount += 1;
    return {
      step_index: idx + 1,
      title: step.title,
      role: step.role,
      selected_rung: 'BLOCKED',
      estimated_micro_usd: 0,
      requires_owner_confirmation: true,
      skipped_rungs: skipped,
    };
  });

  return {
    schema: CASCADE_SCHEMA,
    policy: CASCADE_POLICY,
    computed_at: computedAt,
    input_sha256: inputSha256,
    authorization: false,
    execution: 'NOT_RUN',
    no_silent_fallback: true,
    sequential_only: true,
    safety_boundary: CASCADE_SAFETY_BOUNDARY,
    budget_ceiling: CASCADE_BUDGET_CEILING,
    goal: req.goal,
    requested_class: req.requested_class,
    mode: req.mode,
    distinct_roles_count: distinctRoles.size,
    stage_count: plannedSteps.length,
    worst_case_micro_usd: worstCaseMicroUsd,
    requires_owner_paid_confirmation: plannedSteps.some((s) => s.selected_rung === 'L4'),
    blocked_steps_count: blockedStepsCount,
    steps: plannedSteps,
    environment: env,
  };
}

export const SYNTHETIC_CASCADE_DEMO: Readonly<CascadePreviewRequest> = Object.freeze<CascadePreviewRequest>({
  goal: 'Prepare a monthly factory wastage & cashbook review pack without external writes',
  requested_class: 'P1',
  mode: 'hybrid',
  steps: [
    {
      title: 'Validate XML/CSV totals and BOM wastage in deterministic L0 code',
      role: 'planner',
      deterministic_possible: true,
      requires_local_device: false,
      allow_manual_handoff: true,
      estimated_micro_usd: 0,
    },
    {
      title: 'Inspect local working folder receipts on paired Windows PC',
      role: 'worker',
      deterministic_possible: false,
      requires_local_device: true,
      allow_manual_handoff: false,
      estimated_micro_usd: 0,
    },
    {
      title: 'Draft bilingual management summary from verified numbers',
      role: 'reviewer',
      deterministic_possible: false,
      requires_local_device: false,
      allow_manual_handoff: true,
      estimated_micro_usd: 25_000,
    },
    {
      title: 'Assemble final owner-review Markdown checklist',
      role: 'reporter',
      deterministic_possible: true,
      requires_local_device: false,
      allow_manual_handoff: true,
      estimated_micro_usd: 0,
    },
  ],
});
