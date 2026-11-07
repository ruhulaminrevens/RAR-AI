/**
 * Agent task API client (T41; docs/04_TRD.md Agent API contracts, owner routes only).
 * The browser only reads tasks and devices and sends the owner's explicit decisions
 * (create, cancel, resume, approve/reject, delete) with the revision it saw; nothing here
 * can run a tool — that is only the paired computer, through the Worker's checks.
 */
import type { TaskReportV1 } from '../../../../shared/agent/report';
import type { DeviceView } from '../../../../shared/contracts/devices';
import type { ModelList } from '../../../../shared/contracts/models';
import { apiJson, apiSend } from '../../lib/api';

export type TaskStatus =
  | 'queued'
  | 'waiting_device'
  | 'running'
  | 'needs_input'
  | 'paused_budget'
  | 'cancelling'
  | 'completed'
  | 'failed'
  | 'cancelled';

export const TERMINAL: readonly TaskStatus[] = ['completed', 'failed', 'cancelled'];

export interface TaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  phase: string | null;
  revision: number;
  device_id: string;
  workspace_id: string;
  provider_id: string;
  model_id: string;
  reconciliation_required: boolean;
  error_code: string | null;
  created_at: number;
  updated_at: number;
  started_at: number | null;
  finished_at: number | null;
}

export interface StepCheck {
  type: string;
  value?: number | string;
}

export interface TaskStep {
  id: string;
  ordinal: number;
  tool_id: string;
  args: Record<string, unknown> | null;
  checks: StepCheck[];
  status: string;
  error_code: string | null;
  updated_at: number;
  attempt: { state: string; finished_at: number | null } | null;
  content?: string;
  approval: null | {
    state: 'needed' | 'approved' | 'rejected' | 'stale';
    action_hash: string;
    plan_revision: number;
    policy_revision: number;
    expires_at: number | null;
  };
}

export interface TaskDetail extends TaskSummary {
  command: string;
  owner_input: string | null;
  owner_input_at: number | null;
  plan_revision: number;
  policy_revision: number;
  device_policy_revision: number | null;
  event_seq: number;
  scope: { tools?: string[]; web_origins?: string[]; data_categories?: string[] } | null;
  budget: {
    model_calls: number;
    model_calls_max: number;
    tool_attempts: number;
    tool_attempts_max: number;
    active_ms: number;
    active_ms_max: number;
  };
  device: {
    id: string;
    name: string;
    status: string;
    connectivity: 'online' | 'stale' | 'offline';
    last_seen_at: number | null;
  };
  steps: TaskStep[];
  report: { outcome: string; summary_source: string; created_at: number } | null;
}

export interface TaskEvent {
  seq: number;
  kind: string;
  payload: Record<string, unknown>;
  created_at: number;
}

export interface DevicePolicy {
  revision: number;
  rules: { workspaces?: { id: string }[]; web_origins?: string[]; data_categories?: string[] } | null;
  manifest: { workspaces: { id: string; label: string }[]; tools: string[] } | null;
}

export const listDevices = () => apiJson<{ items: DeviceView[] }>('/api/v1/devices');
export const devicePolicy = (id: string) =>
  apiJson<DevicePolicy>(`/api/v1/devices/${encodeURIComponent(id)}/policy`);
export const listModels = () => apiJson<ModelList>('/api/v1/models');
export const listTasks = () =>
  apiJson<{ items: TaskSummary[]; next_cursor: string | null }>('/api/v1/tasks?limit=30');
export const getTask = (id: string) => apiJson<TaskDetail>(`/api/v1/tasks/${encodeURIComponent(id)}`);
export const getEvents = (id: string, after: number) =>
  apiJson<{ items: TaskEvent[]; next_seq: number; event_seq: number }>(
    `/api/v1/tasks/${encodeURIComponent(id)}/events?after_seq=${after}&limit=100`,
  );
export const getReport = (id: string) =>
  apiJson<{ report: TaskReportV1; created_at: number }>(`/api/v1/tasks/${encodeURIComponent(id)}/report`);
export const reportDownloadPath = (id: string) => `/api/v1/tasks/${encodeURIComponent(id)}/export-report`;

export const createTask = (body: {
  request_id: string;
  command: string;
  device_id: string;
  workspace_id: string;
  provider_id: string;
  model_id: string;
  expected_policy_revision: number;
}) => apiSend<TaskSummary>('/api/v1/tasks', 'POST', body);

export const cancelTask = (id: string, revision: number) =>
  apiSend<{ status: TaskStatus; revision: number }>(
    `/api/v1/tasks/${encodeURIComponent(id)}/cancel`,
    'POST',
    {
      expected_revision: revision,
    },
  );

export const resumeTask = (id: string, revision: number, reconciliationAck: boolean) =>
  apiSend<{ status: TaskStatus; revision: number }>(
    `/api/v1/tasks/${encodeURIComponent(id)}/resume`,
    'POST',
    {
      expected_revision: revision,
      ...(reconciliationAck ? { reconciliation_ack: true } : {}),
    },
  );

/** T41b: the owner's added instruction; reaches the model on the next run, never a tool. */
export const sendInput = (id: string, revision: number, text: string) =>
  apiSend<{ status: TaskStatus; revision: number }>(`/api/v1/tasks/${encodeURIComponent(id)}/input`, 'POST', {
    expected_revision: revision,
    text,
  });

export const deleteTask = (id: string, revision: number) =>
  apiSend<{ deleted: true }>(`/api/v1/tasks/${encodeURIComponent(id)}`, 'DELETE', {
    expected_revision: revision,
  });

export const decideStep = (
  taskId: string,
  step: TaskStep,
  decision: 'approved' | 'rejected',
): Promise<unknown> => {
  if (!step.approval) return Promise.reject(new Error('no approval'));
  return apiSend(`/api/v1/tasks/${encodeURIComponent(taskId)}/approvals`, 'POST', {
    step_id: step.id,
    action_hash: step.approval.action_hash,
    plan_revision: step.approval.plan_revision,
    policy_revision: step.approval.policy_revision,
    decision,
  });
};
