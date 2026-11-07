import {
  actionHash,
  evaluateAction,
  exceedsLocalCeiling,
  narrowPolicyToManifest,
  parsePolicyRules,
  parseTaskScope,
} from '../../../shared/agent/policy';
import { parseToolAction } from '../../../shared/agent/tools';
import { sha256Hex } from '../../../shared/crypto';
import { AGENT_LIMITS } from '../../../shared/limits';
import {
  canonicalJson,
  hasExactKeys,
  isHex64,
  isPlainRecord,
  parseManifest,
} from '../../../shared/validation/devices';
import type { DeviceAuth } from '../device-auth';
import { ApiError } from '../errors';
import { json } from '../http';
import {
  acceptPendingManifest,
  decideApproval,
  grantPermit,
  readPolicyBundle,
  updatePolicy,
} from '../repositories/agent/policies';
import { VALID_APPROVAL_CONDITION } from '../repositories/agent/tasks';
import { isUuid } from '../validation/text';
import { readJsonBody } from './guards';
import type { MachineContext } from './pairing';
import type { RouteHandler } from './router';

/**
 * Device policy, manifest review, owner approvals and step permits (T31; docs/04_TRD.md
 * ADR06). Owner routes are owner-only (router prefixes); the permit route is a device route.
 * Approvals exist only through the signed-in owner: no device, model or tool output can
 * create one.
 */

const isRevision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

function parseStored<T>(
  text: string | null,
  parse: (v: unknown) => { ok: true; value: T } | { ok: false },
): T | null {
  if (text === null) return null;
  try {
    const r = parse(JSON.parse(text));
    return r.ok ? r.value : null;
  } catch {
    return null;
  }
}

/** GET /api/v1/devices/:id/policy */
export const getDevicePolicy: RouteHandler = async ({ env, ownerId, params }) => {
  const b = await readPolicyBundle(env.DB, ownerId, params.id ?? '');
  if (!b) throw new ApiError('NOT_FOUND');
  const manifest = parseStored(b.manifest_json, parseManifest);
  const pending = parseStored(b.pending_manifest_json, parseManifest);
  return json({
    device_id: b.device_id,
    device_revision: b.device_revision,
    status: b.device_status,
    revision: b.policy_revision,
    local_revision: b.policy_local_revision,
    device_local_revision: b.local_policy_revision,
    rules: parseStored(b.rules_json, parsePolicyRules),
    manifest: manifest ? { workspaces: manifest.workspaces, tools: manifest.tools.map((t) => t.id) } : null,
    pending_manifest: pending
      ? {
          workspaces: pending.workspaces,
          tools: pending.tools.map((t) => t.id),
          manifest_hash: await sha256Hex(b.pending_manifest_json ?? ''),
        }
      : null,
    updated_at: b.policy_updated_at,
  });
};

/** PATCH /api/v1/devices/:id/policy {rules, expected_revision}: narrowing only. */
export const patchDevicePolicy: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const body = await readJsonBody(request);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['rules', 'expected_revision']) ||
    !isRevision(body.expected_revision)
  )
    throw new ApiError('VALIDATION');
  const rules = parsePolicyRules(body.rules);
  if (!rules.ok || (isPlainRecord(body.rules) && Object.keys(body.rules).length === 0))
    throw new ApiError('VALIDATION');
  const b = await readPolicyBundle(env.DB, ownerId, params.id ?? '');
  if (!b || b.device_status !== 'active') throw new ApiError('NOT_FOUND');
  const manifest = parseStored(b.manifest_json, parseManifest);
  // The server can never grant what the computer does not offer.
  if (!manifest || exceedsLocalCeiling(rules.value, manifest)) throw new ApiError('VALIDATION');
  if (
    !(await updatePolicy(
      env.DB,
      ownerId,
      b.device_id,
      body.expected_revision,
      canonicalJson(rules.value),
      now(),
    ))
  )
    throw new ApiError('REVISION_CONFLICT');
  return json({ revision: body.expected_revision + 1, rules: rules.value });
};

/** POST /api/v1/devices/:id/manifest/accept {expected_revision, manifest_hash} */
export const postAcceptManifest: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const body = await readJsonBody(request);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['expected_revision', 'manifest_hash']) ||
    !isRevision(body.expected_revision) ||
    !isHex64(body.manifest_hash)
  )
    throw new ApiError('VALIDATION');
  const b = await readPolicyBundle(env.DB, ownerId, params.id ?? '');
  if (!b || b.device_status !== 'active' || b.pending_manifest_json === null) throw new ApiError('NOT_FOUND');
  if ((await sha256Hex(b.pending_manifest_json)) !== body.manifest_hash)
    throw new ApiError('REVISION_CONFLICT');
  const pending = parseStored(b.pending_manifest_json, parseManifest);
  const policy = parseStored(b.rules_json, parsePolicyRules);
  if (!pending || !policy) throw new ApiError('VALIDATION');
  const narrowed = canonicalJson(narrowPolicyToManifest(policy, pending));
  const ok = await acceptPendingManifest(
    env.DB,
    ownerId,
    b.device_id,
    body.expected_revision,
    b.pending_manifest_json,
    narrowed,
    now(),
  );
  if (!ok) throw new ApiError('REVISION_CONFLICT');
  return json({ accepted: true, policy_revision: b.policy_revision + 1 });
};

/** POST /api/v1/tasks/:id/approvals {step_id, action_hash, plan_revision, policy_revision, decision} */
export const postApproval: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const body = await readJsonBody(request);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['step_id', 'action_hash', 'plan_revision', 'policy_revision', 'decision']) ||
    !isUuid(params.id) ||
    !isUuid(body.step_id) ||
    !isHex64(body.action_hash) ||
    !isRevision(body.plan_revision) ||
    !isRevision(body.policy_revision) ||
    (body.decision !== 'approved' && body.decision !== 'rejected')
  )
    throw new ApiError('VALIDATION');
  // The card's action must still be exactly what the current plan and policy would run:
  // a hash made under an older policy revision can never be released, so it is not approvable.
  const step = await env.DB.prepare(
    `SELECT s.tool_id, s.args_json, t.device_id, t.plan_revision
       FROM task_steps s JOIN tasks t ON t.id = s.task_id
      WHERE s.id = ?1 AND s.task_id = ?2 AND t.owner_id = ?3`,
  )
    .bind(body.step_id, params.id, ownerId)
    .first<{ tool_id: string; args_json: string; device_id: string; plan_revision: number }>();
  if (!step) throw new ApiError('NOT_FOUND');
  const action = parseToolAction(
    step.tool_id,
    parseStored(step.args_json, (v) => ({ ok: true, value: v })),
  );
  if (
    !action.ok ||
    (await actionHash({
      taskId: params.id,
      planRevision: body.plan_revision,
      deviceId: step.device_id,
      policyRevision: body.policy_revision,
      action: action.value,
    })) !== body.action_hash
  )
    throw new ApiError('REVISION_CONFLICT');
  const outcome = await decideApproval(env.DB, {
    ownerId,
    taskId: params.id,
    stepId: body.step_id,
    actionHash: body.action_hash,
    planRevision: body.plan_revision,
    policyRevision: body.policy_revision,
    decision: body.decision,
    now: now(),
  });
  if (!outcome.ok) {
    const owned = await env.DB.prepare('SELECT 1 AS x FROM tasks WHERE id = ?1 AND owner_id = ?2')
      .bind(params.id, ownerId)
      .first();
    // Stale plan/policy revision, changed hash or a started step: the card must be refreshed.
    throw new ApiError(owned ? 'REVISION_CONFLICT' : 'NOT_FOUND');
  }
  return json(
    { approval_id: outcome.approvalId, decision: body.decision, expires_at: outcome.expiresAt },
    outcome.existing ? 200 : 201,
  );
};

interface PermitRow {
  status: string;
  fence: number;
  lease_expires_at: number | null;
  reconciliation_required: number;
  plan_revision: number;
  scope_json: string;
  tool_attempts: number;
  active_ms: number;
  active_interval_started_at: number | null;
  manifest_json: string;
  local_stop: number;
  policy_revision: number;
  rules_json: string;
  step_status: string | null;
  tool_id: string | null;
  args_json: string | null;
  step_hash: string | null;
}

/**
 * POST /api/v1/device/tasks/:id/steps/:step/authorize {fence, attempt_id, action_hash, policy_revision}
 * -> 201 {attempt_id, permit_expires_at, approval_used}. The permit lasts at most 30 s and
 * never beyond the lease or the task's remaining active time; it is single-use (one
 * attempt per step) and journaled locally before the action starts.
 */
export async function postAuthorizeStep(
  { request, db, now, params }: MachineContext,
  auth: Extract<DeviceAuth, { ok: true }>,
): Promise<Response> {
  const body = await readJsonBody(request);
  const taskId = params.id ?? '';
  const stepId = params.step ?? '';
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['fence', 'attempt_id', 'action_hash', 'policy_revision']) ||
    !isUuid(taskId) ||
    !isUuid(stepId) ||
    !isUuid(body.attempt_id) ||
    typeof body.fence !== 'number' ||
    !Number.isSafeInteger(body.fence) ||
    body.fence < 1 ||
    !isHex64(body.action_hash) ||
    !isRevision(body.policy_revision)
  )
    throw new ApiError('VALIDATION');
  const t = now();

  // Idempotent resend of the same attempt returns the stored permit and authorizes nothing new.
  const prior = await db
    .prepare(
      'SELECT a.task_id, a.step_id, a.action_hash, a.state, a.permit_expires_at, a.fence FROM step_attempts a JOIN tasks t ON t.id = a.task_id WHERE a.id = ?1 AND t.device_id = ?2',
    )
    .bind(body.attempt_id, auth.deviceId)
    .first<{
      task_id: string;
      step_id: string;
      action_hash: string;
      state: string;
      permit_expires_at: number;
      fence: number;
    }>();
  if (prior) {
    if (
      prior.task_id === taskId &&
      prior.step_id === stepId &&
      prior.action_hash === body.action_hash &&
      prior.fence === body.fence
    )
      return json({
        attempt_id: body.attempt_id,
        permit_expires_at: prior.permit_expires_at,
        state: prior.state,
      });
    throw new ApiError('IDEMPOTENCY_CONFLICT');
  }

  const row = await db
    .prepare(
      `SELECT t.status, t.fence, t.lease_expires_at, t.reconciliation_required, t.plan_revision, t.scope_json,
              t.tool_attempts, t.active_ms, t.active_interval_started_at,
              d.manifest_json, d.local_stop, p.revision AS policy_revision, p.rules_json,
              s.status AS step_status, s.tool_id, s.args_json, s.action_hash AS step_hash
         FROM tasks t
         JOIN devices d ON d.id = t.device_id
         JOIN device_policies p ON p.device_id = t.device_id
         LEFT JOIN task_steps s ON s.task_id = t.id AND s.id = ?4 AND s.plan_revision = t.plan_revision
        WHERE t.id = ?1 AND t.device_id = ?2 AND t.owner_id = ?3`,
    )
    .bind(taskId, auth.deviceId, auth.ownerId, stepId)
    .first<PermitRow>();
  if (!row) throw new ApiError('NOT_FOUND');
  if (row.status !== 'running' || row.fence !== body.fence || (row.lease_expires_at ?? 0) <= t)
    throw new ApiError('STALE_FENCE');
  if (row.reconciliation_required) throw new ApiError('OUTCOME_UNKNOWN');
  if (row.local_stop) throw new ApiError('FORBIDDEN');
  if (row.step_status === null || row.tool_id === null || row.args_json === null)
    throw new ApiError('NOT_FOUND');
  if (row.step_status !== 'proposed') throw new ApiError('IDEMPOTENCY_CONFLICT');
  if (body.policy_revision !== row.policy_revision) throw new ApiError('POLICY_CHANGED');

  let args: unknown;
  try {
    args = JSON.parse(row.args_json);
  } catch {
    throw new ApiError('UNSUPPORTED_TOOL');
  }
  const action = parseToolAction(row.tool_id, args);
  if (!action.ok) throw new ApiError('UNSUPPORTED_TOOL');
  const expected = await actionHash({
    taskId,
    planRevision: row.plan_revision,
    deviceId: auth.deviceId,
    policyRevision: row.policy_revision,
    action: action.value,
  });
  // A hash computed under an older policy, plan or with other arguments never matches.
  if (expected !== row.step_hash || expected !== body.action_hash) throw new ApiError('POLICY_CHANGED');

  const manifest = parseStored(row.manifest_json, parseManifest);
  const scope = parseStored(row.scope_json, parseTaskScope);
  const policy = parseStored(row.rules_json, parsePolicyRules);
  if (!manifest || !scope || !policy) throw new ApiError('POLICY_CHANGED');
  const decision = evaluateAction(action.value, { manifest, scope, policy });
  if (decision.decision === 'denied')
    throw new ApiError(decision.reason === 'unsupported_tool' ? 'UNSUPPORTED_TOOL' : 'FORBIDDEN');

  const used =
    row.active_ms + (row.active_interval_started_at === null ? 0 : t - row.active_interval_started_at);
  const remaining = AGENT_LIMITS.maxActiveMsPerTask - used;
  if (row.tool_attempts >= AGENT_LIMITS.maxToolAttemptsPerTask || remaining <= 0)
    throw new ApiError('BUDGET_EXHAUSTED');

  const useApproval = decision.decision === 'approval_required';
  if (useApproval) {
    const valid = await db
      .prepare(`SELECT (${VALID_APPROVAL_CONDITION}) AS ok`)
      .bind(taskId, stepId, body.action_hash, auth.ownerId, t)
      .first<{ ok: number }>();
    if (!valid?.ok) {
      // The owner turned this exact action down: it will not be released, so say so (T38).
      const rejected = await db
        .prepare(
          `SELECT 1 AS x FROM approvals a JOIN tasks t ON t.id = a.task_id
            WHERE a.task_id = ?1 AND a.step_id = ?2 AND a.action_hash = ?3 AND a.decision = 'rejected'
              AND a.plan_revision = t.plan_revision`,
        )
        .bind(taskId, stepId, body.action_hash)
        .first();
      throw new ApiError(rejected ? 'FORBIDDEN' : 'APPROVAL_REQUIRED');
    }
  }
  const permitExpiresAt = t + Math.min(AGENT_LIMITS.permitTtlMs, remaining, (row.lease_expires_at ?? t) - t);
  const ok = await grantPermit(db, {
    ownerId: auth.ownerId,
    deviceId: auth.deviceId,
    taskId,
    stepId,
    attemptId: body.attempt_id,
    fence: body.fence,
    actionHash: body.action_hash,
    policyRevision: row.policy_revision,
    useApproval,
    permitExpiresAt,
    now: t,
  });
  // Lost a race (another permit, a policy change, a cancel or a consumed approval): nothing changed.
  if (!ok) throw new ApiError(useApproval ? 'APPROVAL_REQUIRED' : 'STALE_FENCE');
  return json(
    { attempt_id: body.attempt_id, permit_expires_at: permitExpiresAt, approval_used: useApproval },
    201,
  );
}
