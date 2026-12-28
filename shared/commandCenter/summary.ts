import type { ChildId } from '../contracts/children';
import type { DecisionDomain } from '../decision/workspace';
import type { TaskClass } from '../router/evals';

export const COMMAND_CENTER_SCHEMA = 1 as const;
export const COMMAND_CENTER_POLICY = 'rar-command-center-v1' as const;
export const EVAL_P95_THRESHOLD_MS = 400;

/**
 * Immutable L0 safety boundary reported by every Command Center snapshot.
 * The Command Center is strictly read-only, owner-only, and never invokes AI models or mutations.
 */
export const IMMUTABLE_SAFETY_BOUNDARY = Object.freeze({
  authorization: false,
  execution: 'NOT_RUN',
  zero_ai_calls: true,
  read_only: true,
  p3_egress_blocked: true,
  owner_only: true,
  max_sequential_roles: 4,
  auto_policy_mutation: false,
  auto_deploy: false,
} as const);

export type ImmutableSafetyBoundary = typeof IMMUTABLE_SAFETY_BOUNDARY;

export type CommandCenterCatalogProvider =
  'openai' | 'anthropic' | 'gemini' | 'deepseek' | 'openrouter' | 'groq';

export type WorkspaceId = 'decisions' | 'agent' | 'children' | 'memory_knowledge' | 'model_governance';

export type WorkspaceStatusLevel = 'ready' | 'attention' | 'blocked' | 'idle' | 'not_configured';

export interface WorkspaceStatus {
  id: WorkspaceId;
  status: WorkspaceStatusLevel;
  summary_metric: string;
  route: string;
}

export type RsiSignalSeverity = 'critical' | 'high' | 'medium' | 'info';

export type RsiSignalCode =
  | 'DEVICE_LOCAL_STOP'
  | 'TASK_RECONCILIATION_REQUIRED'
  | 'WAITING_APPROVALS'
  | 'MODEL_QUARANTINED'
  | 'EVAL_LATENCY_P95_HIGH'
  | 'EVAL_FAILURES_PRESENT'
  | 'DECISION_HOTSPOT'
  | 'DEVICE_PENDING_MANIFEST'
  | 'MODEL_CATALOG_STALE';

export interface RsiSignal {
  id: string;
  code: RsiSignalCode;
  severity: RsiSignalSeverity;
  workspace: WorkspaceId;
  metric: number;
  threshold: number;
  action_hint_key: RsiSignalCode;
  requires_owner_review: true;
  auto_applied: false;
}

export interface DecisionHotspot {
  domain: DecisionDomain;
  count: number;
  review_required: number;
  not_helpful: number;
  uncertain: number;
  helpful: number;
  pending: number;
}

export interface ChildTelemetryItem {
  id: ChildId;
  name: string;
  enabled: boolean;
  daily_limit: number;
  used_today: number;
}

export interface LatestEvalSummary {
  provider_id: CommandCenterCatalogProvider;
  model_id: string;
  task_class: TaskClass;
  score: number;
  failures: number;
  provider_errors: number;
  p95_ms: number | null;
  run_at: number;
}

export interface CommandCenterTelemetry {
  generated_at: number;
  decisions: {
    total: number;
    review_required: number;
    selected_advisory: number;
    pending: number;
    helpful: number;
    not_helpful: number;
    uncertain: number;
    hotspots: DecisionHotspot[];
  };
  tasks: {
    total: number;
    active: number;
    queued: number;
    waiting_device: number;
    running: number;
    needs_input: number;
    paused_budget: number;
    cancelling: number;
    completed: number;
    failed: number;
    cancelled: number;
    reconciliation_required: number;
    waiting_approvals: number;
  };
  devices: {
    total: number;
    active: number;
    revoked: number;
    online: number;
    stale: number;
    offline: number;
    local_stop_active: number;
    pending_manifest: number;
  };
  children: {
    total: number;
    enabled: number;
    used_today: number;
    daily_limit_total: number;
    monthly_reserved_micro_usd: number;
    items: ChildTelemetryItem[];
  };
  knowledge: {
    total: number;
    shared: number;
    total_chars: number;
  };
  memories: {
    has_profile: boolean;
    note_count: number;
    total_chars: number;
  };
  models: {
    catalog_total: number;
    quarantined: number;
    stale_count: number;
    eval_runs: number;
    eval_failures_total: number;
    eval_provider_errors_total: number;
    slow_p95_count: number;
    max_p95_ms: number | null;
    latest_evals: LatestEvalSummary[];
  };
}

export interface CommandCenterSummary {
  schema: typeof COMMAND_CENTER_SCHEMA;
  policy: typeof COMMAND_CENTER_POLICY;
  generated_at: number;
  safety_boundary: ImmutableSafetyBoundary;
  workspaces: WorkspaceStatus[];
  signals: RsiSignal[];
  telemetry: CommandCenterTelemetry;
}

/** Matches worker/src/api/tasks.ts connectivity thresholds without repo->api coupling. */
export function classifyDeviceConnectivity(
  lastSeenAt: number | null,
  now: number,
): 'online' | 'stale' | 'offline' {
  if (lastSeenAt === null) return 'offline';
  const age = now - lastSeenAt;
  if (age <= 60_000) return 'online';
  if (age <= 120_000) return 'stale';
  return 'offline';
}

const SEVERITY_RANK: Readonly<Record<RsiSignalSeverity, number>> = {
  critical: 0,
  high: 1,
  medium: 2,
  info: 3,
};

const CODE_RANK: Readonly<Record<RsiSignalCode, number>> = {
  DEVICE_LOCAL_STOP: 0,
  TASK_RECONCILIATION_REQUIRED: 1,
  WAITING_APPROVALS: 2,
  MODEL_QUARANTINED: 3,
  EVAL_LATENCY_P95_HIGH: 4,
  EVAL_FAILURES_PRESENT: 5,
  DECISION_HOTSPOT: 6,
  DEVICE_PENDING_MANIFEST: 7,
  MODEL_CATALOG_STALE: 8,
};

function isDecisionHotspot(hotspot: DecisionHotspot): boolean {
  return hotspot.not_helpful > 0 || hotspot.review_required >= 2;
}

function makeSignal(
  code: RsiSignalCode,
  severity: RsiSignalSeverity,
  workspace: WorkspaceId,
  metric: number,
  threshold: number,
): RsiSignal {
  return {
    id: `sig:${code.toLowerCase()}`,
    code,
    severity,
    workspace,
    metric,
    threshold,
    action_hint_key: code,
    requires_owner_review: true,
    auto_applied: false,
  };
}

function buildWorkspaces(telemetry: CommandCenterTelemetry, hotspotCount: number): WorkspaceStatus[] {
  const { decisions, tasks, devices, children, knowledge, memories, models } = telemetry;

  const decisionsStatus: WorkspaceStatusLevel =
    hotspotCount > 0 ? 'attention' : decisions.total === 0 ? 'idle' : 'ready';

  let agentStatus: WorkspaceStatusLevel;
  if (devices.local_stop_active > 0 || tasks.reconciliation_required > 0) {
    agentStatus = 'blocked';
  } else if (
    tasks.waiting_approvals > 0 ||
    tasks.needs_input > 0 ||
    tasks.paused_budget > 0 ||
    devices.pending_manifest > 0 ||
    (devices.active > 0 && devices.online === 0)
  ) {
    agentStatus = 'attention';
  } else if (devices.active === 0 && tasks.total === 0) {
    agentStatus = 'not_configured';
  } else if (tasks.active === 0) {
    agentStatus = 'idle';
  } else {
    agentStatus = 'ready';
  }

  const anyChildAtLimit = children.items.some(
    (c) => c.enabled && c.daily_limit > 0 && c.used_today >= c.daily_limit,
  );
  let childrenStatus: WorkspaceStatusLevel;
  if (children.total === 0) {
    childrenStatus = 'not_configured';
  } else if (children.enabled === 0) {
    childrenStatus = 'idle';
  } else if (anyChildAtLimit) {
    childrenStatus = 'attention';
  } else {
    childrenStatus = 'ready';
  }

  const memoryStatus: WorkspaceStatusLevel =
    !memories.has_profile && memories.note_count === 0 && knowledge.total === 0 ? 'idle' : 'ready';

  const hasModelIssue =
    models.quarantined > 0 ||
    models.slow_p95_count > 0 ||
    (models.max_p95_ms !== null && models.max_p95_ms > EVAL_P95_THRESHOLD_MS) ||
    models.eval_failures_total > 0 ||
    models.eval_provider_errors_total > 0 ||
    models.stale_count > 0;
  let modelStatus: WorkspaceStatusLevel;
  if (models.catalog_total === 0 && models.eval_runs === 0) {
    modelStatus = 'not_configured';
  } else if (hasModelIssue) {
    modelStatus = 'attention';
  } else {
    modelStatus = 'ready';
  }

  return [
    {
      id: 'decisions',
      status: decisionsStatus,
      summary_metric: `${decisions.total}/${decisions.review_required}`,
      route: '/settings/decisions',
    },
    {
      id: 'agent',
      status: agentStatus,
      summary_metric: `${tasks.active}/${devices.online}`,
      route: '/agent',
    },
    {
      id: 'children',
      status: childrenStatus,
      summary_metric: `${children.enabled}/${children.total}`,
      route: '/settings/providers',
    },
    {
      id: 'memory_knowledge',
      status: memoryStatus,
      summary_metric: `${memories.note_count + (memories.has_profile ? 1 : 0)}/${knowledge.total}`,
      route: '/settings/memory',
    },
    {
      id: 'model_governance',
      status: modelStatus,
      summary_metric: `${models.catalog_total}/${models.eval_runs}`,
      route: '/settings/providers',
    },
  ];
}

function buildSignals(telemetry: CommandCenterTelemetry, hotspotCount: number): RsiSignal[] {
  const { tasks, devices, models } = telemetry;
  const signals: RsiSignal[] = [];

  if (devices.local_stop_active > 0) {
    signals.push(makeSignal('DEVICE_LOCAL_STOP', 'critical', 'agent', devices.local_stop_active, 0));
  }
  if (tasks.reconciliation_required > 0) {
    signals.push(
      makeSignal('TASK_RECONCILIATION_REQUIRED', 'critical', 'agent', tasks.reconciliation_required, 0),
    );
  }
  if (tasks.waiting_approvals > 0 || tasks.needs_input > 0) {
    signals.push(
      makeSignal('WAITING_APPROVALS', 'high', 'agent', tasks.waiting_approvals + tasks.needs_input, 0),
    );
  }
  if (models.quarantined > 0) {
    signals.push(makeSignal('MODEL_QUARANTINED', 'high', 'model_governance', models.quarantined, 0));
  }
  if (
    models.slow_p95_count > 0 ||
    (models.max_p95_ms !== null && models.max_p95_ms > EVAL_P95_THRESHOLD_MS)
  ) {
    const metric =
      models.max_p95_ms !== null && models.max_p95_ms > EVAL_P95_THRESHOLD_MS
        ? models.max_p95_ms
        : models.slow_p95_count;
    signals.push(
      makeSignal('EVAL_LATENCY_P95_HIGH', 'medium', 'model_governance', metric, EVAL_P95_THRESHOLD_MS),
    );
  }
  if (models.eval_failures_total > 0 || models.eval_provider_errors_total > 0) {
    signals.push(
      makeSignal(
        'EVAL_FAILURES_PRESENT',
        'medium',
        'model_governance',
        models.eval_failures_total + models.eval_provider_errors_total,
        0,
      ),
    );
  }
  if (hotspotCount > 0) {
    signals.push(makeSignal('DECISION_HOTSPOT', 'medium', 'decisions', hotspotCount, 0));
  }
  if (devices.pending_manifest > 0) {
    signals.push(makeSignal('DEVICE_PENDING_MANIFEST', 'medium', 'agent', devices.pending_manifest, 0));
  }
  if (models.stale_count > 0) {
    signals.push(makeSignal('MODEL_CATALOG_STALE', 'info', 'model_governance', models.stale_count, 0));
  }

  return signals.sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;
    return CODE_RANK[a.code] - CODE_RANK[b.code];
  });
}

/**
 * Pure L0 synthesizer for the ASI Command Center.
 * Produces deterministic, honest workspace statuses and review-only RSI signals with zero AI calls.
 */
export function synthesizeCommandCenter(telemetry: CommandCenterTelemetry): CommandCenterSummary {
  const hotspotCount = telemetry.decisions.hotspots.filter(isDecisionHotspot).length;
  return {
    schema: COMMAND_CENTER_SCHEMA,
    policy: COMMAND_CENTER_POLICY,
    generated_at: telemetry.generated_at,
    safety_boundary: IMMUTABLE_SAFETY_BOUNDARY,
    workspaces: buildWorkspaces(telemetry, hotspotCount),
    signals: buildSignals(telemetry, hotspotCount),
    telemetry,
  };
}
