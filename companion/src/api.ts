/**
 * Device HTTP client for the task loop (T38; docs/04_TRD.md machine protocol). Plain JSON
 * POSTs with the device token to the fixed cloud origin; a redirect is never followed (an
 * edge answer instead of the Worker), and an error is surfaced only as its code. No Node
 * import, so the loop and this client also run inside the Worker test runtime.
 */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>;

export class DeviceApiError extends Error {
  readonly code: string;
  readonly status: number;
  constructor(code: string, status: number) {
    super(code);
    this.name = 'DeviceApiError';
    this.code = code;
    this.status = status;
  }
}

export interface ClaimedTaskView {
  task: {
    id: string;
    command: string;
    workspace_id: string;
    provider_id: string;
    model_id: string;
    scope: { web_origins: string[]; tools: string[]; workspace_id: string };
    plan_revision: number;
    policy_revision: number;
    revision: number;
    status: string;
    /** T41b: the owner's added instruction (null when none). */
    owner_input?: string | null;
  };
  fence: number;
  lease_expires_at: number;
}

export interface RenewView {
  lease_expires_at: number;
  revision: number;
  cancel_requested: boolean;
  active_ms: number;
}

export interface ModelView {
  call_id: string;
  state: 'completed';
  proposal: unknown;
}

export interface PlanStepView {
  id: string;
  ordinal: number;
  tool_id: string;
  args: unknown;
  checks: unknown[];
  content?: string;
  action_hash: string;
  decision: 'allowed' | 'approval_required';
}

export interface PlanView {
  plan_revision: number;
  revision: number;
  policy_revision: number;
  steps: PlanStepView[];
}

export interface PermitView {
  attempt_id: string;
  permit_expires_at: number;
}

export interface ResultView {
  attempt_id: string;
  state: string;
  checks: { type: string; result: 'passed' | 'failed' }[];
  reconciliation_required: boolean;
  /** An identical resend of a receipt the server already holds. */
  replayed?: boolean;
  /** Recorded as reconciliation evidence after the task stopped (T39). */
  reconciled?: boolean;
}

export interface FinalizeView {
  status: string;
  outcome: string;
  revision: number;
  replayed?: boolean;
}

export interface DeviceApi {
  claim(claimId: string): Promise<ClaimedTaskView | null>;
  renew(taskId: string, body: { fence: number; expected_revision: number }): Promise<RenewView>;
  model(taskId: string, body: Record<string, unknown>): Promise<ModelView>;
  plan(
    taskId: string,
    body: { fence: number; expected_revision: number; call_id: string },
  ): Promise<PlanView>;
  authorize(
    taskId: string,
    stepId: string,
    body: { fence: number; attempt_id: string; action_hash: string; policy_revision: number },
  ): Promise<PermitView>;
  result(
    taskId: string,
    stepId: string,
    body: { fence: number; attempt_id: string; state: string; receipt: Record<string, unknown> },
  ): Promise<ResultView>;
  finalize(
    taskId: string,
    body: { fence: number; expected_revision: number; report: { ended: string; summary: string | null } },
  ): Promise<FinalizeView>;
}

export function deviceApi(fetch: FetchLike, origin: string, token: () => Promise<string | null>): DeviceApi {
  async function call<T>(path: string, body: unknown): Promise<T | null> {
    const t = await token();
    if (!t) throw new DeviceApiError('DEVICE_REVOKED', 401);
    const res = await fetch(`${origin}/api/v1/device/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` },
      body: JSON.stringify(body),
      redirect: 'manual',
    });
    if (res.status >= 300 && res.status < 400) throw new DeviceApiError('BLOCKED_BY_EDGE', res.status);
    if (res.status === 204) return null;
    let parsed: { data?: T; error?: { code?: string } } | undefined;
    try {
      parsed = (await res.json()) as { data?: T; error?: { code?: string } };
    } catch {
      parsed = undefined;
    }
    if (res.ok && parsed?.data !== undefined) return parsed.data;
    throw new DeviceApiError(parsed?.error?.code ?? 'UNEXPECTED_RESPONSE', res.status);
  }
  const must = async <T>(p: Promise<T | null>): Promise<T> => {
    const v = await p;
    if (v === null) throw new DeviceApiError('UNEXPECTED_RESPONSE', 204);
    return v;
  };
  const enc = encodeURIComponent;
  return {
    claim: (claimId) => call<ClaimedTaskView>('claim', { claim_id: claimId }),
    renew: (id, body) => must(call<RenewView>(`tasks/${enc(id)}/renew`, body)),
    model: (id, body) => must(call<ModelView>(`tasks/${enc(id)}/model`, body)),
    plan: (id, body) => must(call<PlanView>(`tasks/${enc(id)}/plan`, body)),
    authorize: (id, step, body) =>
      must(call<PermitView>(`tasks/${enc(id)}/steps/${enc(step)}/authorize`, body)),
    result: (id, step, body) => must(call<ResultView>(`tasks/${enc(id)}/steps/${enc(step)}/result`, body)),
    finalize: (id, body) => must(call<FinalizeView>(`tasks/${enc(id)}/finalize`, body)),
  };
}
