import { actionHash, evaluateAction, parsePolicyRules, parseTaskScope } from '../../../shared/agent/policy';
import { parseStoredChecks, type Check } from '../../../shared/agent/plan';
import { parseModelProposal } from '../../../shared/agent/proposal';
import { parseToolAction } from '../../../shared/agent/tools';
import { sha256Hex } from '../../../shared/crypto';
import { parseManifest } from '../../../shared/validation/devices';
import { readPolicyBundle } from '../repositories/agent/policies';

/**
 * Owner view of the current plan's steps for the task page (T41; docs/03_UI_Spec.md
 * ApprovalCard, StepTimeline). For each step: its checks, the latest attempt's state and
 * time, the exact text of a file write (from the stored model result, kept only while its
 * hash still equals the approved action), and — for a step still waiting — whether it needs
 * the owner, already has a decision, or is stale (the policy changed since the plan, so it
 * cannot be released and the card asks for a refresh). The action hash offered for
 * approval is recomputed under the current policy revision, exactly as POST approvals
 * checks it.
 */
export interface StepRow {
  id: string;
  ordinal: number;
  tool_id: string;
  args_json: string;
  checks_json: string;
  action_hash: string;
  status: string;
  error_code: string | null;
  updated_at: number;
}

export interface StepView {
  id: string;
  ordinal: number;
  tool_id: string;
  args: unknown;
  checks: Check[];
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

const parse = (text: string | null): unknown => {
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export async function currentStepViews(
  db: D1Database,
  ownerId: string,
  task: { id: string; device_id: string; plan_revision: number; scope_json: string },
  steps: StepRow[],
  now: number,
): Promise<{ steps: StepView[]; policy_revision: number | null }> {
  if (steps.length === 0) return { steps: [], policy_revision: null };
  const [attemptsRes, approvalsRes, callRes] = await db.batch([
    db
      .prepare(
        `SELECT step_id, state, finished_at FROM step_attempts
          WHERE task_id = ?1 ORDER BY created_at, rowid`,
      )
      .bind(task.id),
    db
      .prepare(
        `SELECT step_id, action_hash, policy_revision, decision, expires_at, consumed_at FROM approvals
          WHERE task_id = ?1 AND plan_revision = ?2 ORDER BY created_at`,
      )
      .bind(task.id, task.plan_revision),
    db
      .prepare(
        `SELECT c.result_json FROM task_events e
           JOIN task_model_calls c ON c.id = json_extract(e.payload_json, '$.call_id') AND c.task_id = e.task_id
          WHERE e.task_id = ?1 AND e.kind = 'plan.committed'
            AND json_extract(e.payload_json, '$.plan_revision') = ?2`,
      )
      .bind(task.id, task.plan_revision),
  ]);
  const attempts = new Map<string, { state: string; finished_at: number | null }>();
  for (const a of (attemptsRes?.results ?? []) as {
    step_id: string;
    state: string;
    finished_at: number | null;
  }[])
    attempts.set(a.step_id, { state: a.state, finished_at: a.finished_at });
  const approvals = (approvalsRes?.results ?? []) as {
    step_id: string;
    action_hash: string;
    policy_revision: number;
    decision: string;
    expires_at: number;
    consumed_at: number | null;
  }[];
  const resultJson = (callRes?.results[0] as { result_json: string | null } | undefined)?.result_json ?? null;
  const proposal = resultJson ? await parseModelProposal(resultJson) : null;
  const proposed = proposal?.ok && proposal.value.kind === 'plan' ? proposal.value.steps : [];

  const bundle = await readPolicyBundle(db, ownerId, task.device_id);
  const manifest = bundle ? parseManifest(parse(bundle.manifest_json)) : null;
  const policy = bundle ? parsePolicyRules(parse(bundle.rules_json)) : null;
  const scope = parseTaskScope(parse(task.scope_json));

  const out: StepView[] = [];
  for (const s of steps) {
    const action = parseToolAction(s.tool_id, parse(s.args_json));
    const checks = action.ok ? (parseStoredChecks(parse(s.checks_json), action.value.tool_id) ?? []) : [];
    const view: StepView = {
      id: s.id,
      ordinal: s.ordinal,
      tool_id: s.tool_id,
      args: parse(s.args_json),
      checks,
      status: s.status,
      error_code: s.error_code,
      updated_at: s.updated_at,
      attempt: attempts.get(s.id) ?? null,
      approval: null,
    };
    // The exact text a write will put on disk, only while it still matches the action.
    const p = proposed[s.ordinal - 1];
    if (
      action.ok &&
      action.value.tool_id === 'files.write_new' &&
      p?.content !== undefined &&
      (await sha256Hex(p.content)) === action.value.args.content_sha256
    )
      view.content = p.content;
    if (s.status === 'proposed' && action.ok && bundle && manifest?.ok && policy?.ok && scope.ok) {
      const decision = evaluateAction(action.value, {
        manifest: manifest.value,
        scope: scope.value,
        policy: policy.value,
      }).decision;
      const current = await actionHash({
        taskId: task.id,
        planRevision: task.plan_revision,
        deviceId: task.device_id,
        policyRevision: bundle.policy_revision,
        action: action.value,
      });
      const mine = approvals.filter((a) => a.step_id === s.id && a.action_hash === current);
      const valid = mine.find(
        (a) => a.decision === 'approved' && a.consumed_at === null && a.expires_at > now,
      );
      const rejected = mine.find((a) => a.decision === 'rejected');
      const base = {
        action_hash: current,
        plan_revision: task.plan_revision,
        policy_revision: bundle.policy_revision,
      };
      if (current !== s.action_hash) view.approval = { ...base, state: 'stale', expires_at: null };
      else if (rejected) view.approval = { ...base, state: 'rejected', expires_at: null };
      else if (valid) view.approval = { ...base, state: 'approved', expires_at: valid.expires_at };
      else if (decision === 'approval_required')
        view.approval = { ...base, state: 'needed', expires_at: null };
    }
    out.push(view);
  }
  return { steps: out, policy_revision: bundle?.policy_revision ?? null };
}
