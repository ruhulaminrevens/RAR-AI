import {
  buildTaskScope,
  parsePolicyRules,
  PROVIDER_IDS,
  type ProviderId,
} from '../../../shared/agent/policy';
import { sha256Hex } from '../../../shared/crypto';
import { AGENT_LIMITS, LIMITS } from '../../../shared/limits';
import {
  canonicalJson,
  hasExactKeys,
  isPlainRecord,
  parseManifest,
} from '../../../shared/validation/devices';
import { nfc } from '../../../shared/validation/normalize';
import type { DeviceAuth } from '../device-auth';
import { ApiError } from '../errors';
import { json } from '../http';
import { guardedBatch } from '../repositories/agent/guard';
import {
  cancelTask,
  claimTask,
  deleteTask,
  expireLeases,
  renewTask,
  resumeTask,
  addOwnerInput,
  type OwnerTransition,
} from '../repositories/agent/lifecycle';
import { readPolicyBundle } from '../repositories/agent/policies';
import { currentStepViews, type StepRow } from '../services/agentStepView';
import { agentRegistry, findAgentModel } from '../services/providers/agentRegistry';
import {
  admissionBlocker,
  admitTaskStatements,
  listOwnedEvents,
  type TaskRow,
} from '../repositories/agent/tasks';
import { decodeCursor, encodeCursor } from '../validation/cursor';
import { codePointLength, isSingleLine, isUuid, isWellFormedText } from '../validation/text';
import { readJsonBody } from './guards';
import type { MachineContext } from './pairing';
import type { RouteHandler } from './router';

/**
 * Durable Agent task API (T33; docs/04_TRD.md "Agent API contracts"). Owner routes are
 * owner-only until member Agent (T94); claim and renew are device routes. Chat Send never
 * reaches these handlers.
 */

const STATUSES = [
  'queued',
  'waiting_device',
  'running',
  'needs_input',
  'paused_budget',
  'cancelling',
  'completed',
  'failed',
  'cancelled',
] as const;
const TASK_BODY_MAX_BYTES = 32 * 1024;
const isRevision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;

/** Device connectivity from its last accepted heartbeat (docs/02_AppFlow.md): never guessed. */
export function connectivity(lastSeenAt: number | null, now: number): 'online' | 'stale' | 'offline' {
  if (lastSeenAt === null) return 'offline';
  const age = now - lastSeenAt;
  if (age <= 60_000) return 'online';
  if (age <= 120_000) return 'stale';
  return 'offline';
}

/** Title from the command without a model call: first line, first 60 characters. */
export function deriveTitle(command: string): string {
  const firstLine = (command.split(/\r?\n/).find((l) => l.trim() !== '') ?? command).trim();
  const chars = [...firstLine];
  return chars.length <= 60 ? firstLine : `${chars.slice(0, 59).join('').trimEnd()}…`;
}

function summary(t: TaskRow) {
  return {
    id: t.id,
    title: t.title,
    status: t.status,
    phase: t.phase,
    revision: t.revision,
    device_id: t.device_id,
    workspace_id: t.workspace_id,
    provider_id: t.provider_id,
    model_id: t.model_id,
    reconciliation_required: t.reconciliation_required === 1,
    error_code: t.error_code,
    created_at: t.created_at,
    updated_at: t.updated_at,
    started_at: t.started_at,
    finished_at: t.finished_at,
  };
}

/** POST /api/v1/tasks {request_id, command, device_id, workspace_id, provider_id, model_id, expected_policy_revision} */
export const postTask: RouteHandler = async ({ request, env, ownerId, now, registry }) => {
  // 6,000 Bengali characters are ~18 KB of UTF-8, more than the 16 KiB default control body.
  const body = await readJsonBody(request, TASK_BODY_MAX_BYTES);
  const keys = [
    'request_id',
    'command',
    'device_id',
    'workspace_id',
    'provider_id',
    'model_id',
    'expected_policy_revision',
  ];
  if (!isPlainRecord(body) || !hasExactKeys(body, keys)) throw new ApiError('VALIDATION');
  const { request_id, device_id, workspace_id, provider_id, model_id, expected_policy_revision } = body;
  const command = typeof body.command === 'string' ? nfc(body.command).trim() : '';
  if (
    !isUuid(request_id) ||
    !isUuid(device_id) ||
    typeof workspace_id !== 'string' ||
    !(PROVIDER_IDS as readonly unknown[]).includes(provider_id) ||
    typeof model_id !== 'string' ||
    codePointLength(model_id) < 1 ||
    codePointLength(model_id) > LIMITS.modelIdMaxChars ||
    !isSingleLine(model_id) ||
    !isRevision(expected_policy_revision) ||
    command === '' ||
    codePointLength(command) > AGENT_LIMITS.commandMaxChars ||
    !isWellFormedText(command)
  )
    throw new ApiError('VALIDATION');
  const requestHash = await sha256Hex(
    canonicalJson({ command, device_id, workspace_id, provider_id, model_id }),
  );

  const replay = async () => {
    const existing = await env.DB.prepare('SELECT * FROM tasks WHERE request_id = ?1')
      .bind(request_id)
      .first<TaskRow>();
    if (!existing) return null;
    // Same request ID: the original task, never a second one; different content -> 409.
    if (existing.owner_id !== ownerId || existing.request_hash !== requestHash)
      throw new ApiError('IDEMPOTENCY_CONFLICT');
    return json(summary(existing), 200);
  };
  const first = await replay();
  if (first) return first;

  const bundle = await readPolicyBundle(env.DB, ownerId, device_id);
  if (!bundle || bundle.device_status !== 'active') throw new ApiError('NOT_FOUND');
  if (bundle.policy_revision !== expected_policy_revision) throw new ApiError('POLICY_CHANGED');
  let manifest;
  let policy;
  try {
    manifest = parseManifest(JSON.parse(bundle.manifest_json));
    policy = parsePolicyRules(JSON.parse(bundle.rules_json));
  } catch {
    throw new ApiError('POLICY_CHANGED');
  }
  if (!manifest.ok || !policy.ok) throw new ApiError('POLICY_CHANGED');
  // The device policy decides which providers may receive this task's data at all.
  if (!policy.value.providers.includes(provider_id as ProviderId)) throw new ApiError('FORBIDDEN');
  // T32: only a model verified for Agent mode (free now, plan capability checked within 7 days,
  // reviewed data policy) may be bound to a task; its data-policy version joins the scope.
  let snapshot = null;
  if (provider_id === 'openrouter') {
    try {
      snapshot = await registry.get(env, now());
    } catch {
      snapshot = null;
    }
  }
  const agentModel = findAgentModel(agentRegistry(env, snapshot, now()), provider_id as string, model_id);
  if (!agentModel) throw new ApiError('MODEL_UNAVAILABLE');
  const scope = buildTaskScope(policy.value, manifest.value, {
    workspace_id,
    provider_id: provider_id as ProviderId,
    data_policy_version: agentModel.data_policy_version,
  });
  if (!scope.ok) throw new ApiError('FORBIDDEN');

  const t = now();
  const lastSeen = await env.DB.prepare('SELECT last_seen_at FROM devices WHERE id = ?1')
    .bind(device_id)
    .first<{ last_seen_at: number | null }>();
  const id = crypto.randomUUID();
  let outcome;
  try {
    outcome = await guardedBatch(
      env.DB,
      admitTaskStatements(env.DB, {
        id,
        ownerId,
        deviceId: device_id,
        requestId: request_id,
        requestHash,
        command,
        workspaceId: workspace_id,
        providerId: provider_id as ProviderId,
        modelId: model_id,
        scopeJson: canonicalJson(scope.scope),
        title: deriveTitle(command),
        policyRevision: bundle.policy_revision,
        now: t,
        initialStatus:
          connectivity(lastSeen?.last_seen_at ?? null, t) === 'offline' ? 'waiting_device' : 'queued',
      }),
    );
  } catch (err) {
    // A concurrent identical request won the UNIQUE(request_id) race.
    const again = await replay();
    if (again) return again;
    throw err;
  }
  if (!outcome.ok) {
    const blocker = await admissionBlocker(env.DB, ownerId, device_id);
    throw new ApiError(
      blocker === 'QUEUE_FULL' ? 'TASK_BUSY' : blocker === 'STORAGE_LIMIT' ? 'STORAGE_LIMIT' : 'NOT_FOUND',
    );
  }
  const row = await env.DB.prepare('SELECT * FROM tasks WHERE id = ?1').bind(id).first<TaskRow>();
  if (!row) throw new ApiError('STORAGE_UNAVAILABLE');
  return json(summary(row), 201);
};

/** GET /api/v1/tasks?status&limit<=30&cursor -> {items, next_cursor}, newest first. */
export const getTasks: RouteHandler = async ({ request, env, ownerId, now }) => {
  const url = new URL(request.url);
  const status = url.searchParams.get('status') ?? '';
  const limitRaw = url.searchParams.get('limit') ?? '30';
  const limit = Number(limitRaw);
  if (
    (status !== '' && !(STATUSES as readonly string[]).includes(status)) ||
    !/^\d{1,2}$/.test(limitRaw) ||
    limit < 1 ||
    limit > 30
  )
    throw new ApiError('VALIDATION');
  let after: { c: number; i: string } | null = null;
  const rawCursor = url.searchParams.get('cursor');
  if (rawCursor !== null) {
    const c = decodeCursor(rawCursor);
    if (!c || c.k !== 'tasks' || c.s !== status || typeof c.c !== 'number' || !isUuid(c.i))
      throw new ApiError('VALIDATION');
    after = { c: c.c, i: c.i };
  }
  await expireLeases(env.DB, ownerId, now());
  const res = await env.DB.prepare(
    `SELECT * FROM tasks WHERE owner_id = ?1 AND (?2 = '' OR status = ?2)
        AND (?3 IS NULL OR created_at < ?3 OR (created_at = ?3 AND id < ?4))
      ORDER BY created_at DESC, id DESC LIMIT ?5`,
  )
    .bind(ownerId, status, after?.c ?? null, after?.i ?? '', limit + 1)
    .all<TaskRow>();
  const rows = res.results.slice(0, limit);
  const last = rows[rows.length - 1];
  return json({
    items: rows.map(summary),
    next_cursor:
      res.results.length > limit && last
        ? encodeCursor({ k: 'tasks', s: status, c: last.created_at, i: last.id })
        : null,
  });
};

/** GET /api/v1/tasks/:id -> task, current plan steps, device connectivity, budgets. */
export const getTask: RouteHandler = async ({ env, ownerId, params, now }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  const t = now();
  await expireLeases(env.DB, ownerId, t);
  const [taskRes, stepsRes, reportRes] = await env.DB.batch([
    env.DB.prepare(
      `SELECT t.*, d.name AS device_name, d.last_seen_at AS device_last_seen_at, d.status AS device_status
         FROM tasks t JOIN devices d ON d.id = t.device_id WHERE t.id = ?1 AND t.owner_id = ?2`,
    ).bind(params.id, ownerId),
    env.DB.prepare(
      `SELECT s.id, s.ordinal, s.tool_id, s.args_json, s.checks_json, s.action_hash, s.status, s.error_code,
              s.updated_at
         FROM task_steps s JOIN tasks t ON t.id = s.task_id AND s.plan_revision = t.plan_revision
        WHERE s.task_id = ?1 AND t.owner_id = ?2 ORDER BY s.ordinal`,
    ).bind(params.id, ownerId),
    env.DB.prepare(
      `SELECT r.outcome, r.created_at, json_extract(r.report_json, '$.summary_source') AS summary_source
         FROM task_reports r JOIN tasks t ON t.id = r.task_id WHERE r.task_id = ?1 AND t.owner_id = ?2`,
    ).bind(params.id, ownerId),
  ]);
  const report = reportRes?.results[0] as
    { outcome: string; created_at: number; summary_source: string } | undefined;
  const row = taskRes?.results[0] as
    | (TaskRow & { device_name: string; device_last_seen_at: number | null; device_status: string })
    | undefined;
  if (!row) throw new ApiError('NOT_FOUND');
  const views = await currentStepViews(env.DB, ownerId, row, (stepsRes?.results ?? []) as StepRow[], t);
  return json({
    ...summary(row),
    command: row.command,
    owner_input: row.owner_input,
    owner_input_at: row.owner_input_at,
    plan_revision: row.plan_revision,
    policy_revision: row.policy_revision,
    event_seq: row.event_seq,
    scope: JSON.parse(row.scope_json) as unknown,
    budget: {
      model_calls: row.model_attempts,
      model_calls_max: AGENT_LIMITS.maxModelCallsPerTask,
      tool_attempts: row.tool_attempts,
      tool_attempts_max: AGENT_LIMITS.maxToolAttemptsPerTask,
      active_ms: row.active_ms,
      active_ms_max: AGENT_LIMITS.maxActiveMsPerTask,
    },
    device: {
      id: row.device_id,
      name: row.device_name,
      status: row.device_status,
      connectivity: connectivity(row.device_last_seen_at, t),
      last_seen_at: row.device_last_seen_at,
    },
    // T41: current policy revision (approvals are checked against it) and step views.
    device_policy_revision: views.policy_revision,
    steps: views.steps,
    // T40: report summary; the full report is GET /tasks/:id/report.
    report: report ?? null,
  });
};

/** GET /api/v1/tasks/:id/events?after_seq&limit<=100 -> {items, next_seq, event_seq}. */
export const getTaskEvents: RouteHandler = async ({ request, env, ownerId, params }) => {
  const url = new URL(request.url);
  const afterRaw = url.searchParams.get('after_seq') ?? '0';
  const limitRaw = url.searchParams.get('limit') ?? '100';
  if (!isUuid(params.id) || !/^\d{1,9}$/.test(afterRaw) || !/^\d{1,3}$/.test(limitRaw))
    throw new ApiError('VALIDATION');
  const limit = Number(limitRaw);
  if (limit < 1 || limit > 100) throw new ApiError('VALIDATION');
  const task = await env.DB.prepare('SELECT event_seq FROM tasks WHERE id = ?1 AND owner_id = ?2')
    .bind(params.id, ownerId)
    .first<{ event_seq: number }>();
  if (!task) throw new ApiError('NOT_FOUND');
  const items = await listOwnedEvents(env.DB, ownerId, params.id, Number(afterRaw), limit);
  return json({
    items: items.map((e) => ({
      seq: e.seq,
      kind: e.kind,
      payload: JSON.parse(e.payload_json) as unknown,
      created_at: e.created_at,
    })),
    next_seq: items.length > 0 ? (items[items.length - 1]?.seq ?? Number(afterRaw)) : Number(afterRaw),
    event_seq: task.event_seq,
  });
};

function transitionResponse(r: OwnerTransition): Response {
  if (r.ok) return json({ status: r.status, revision: r.revision });
  const code = {
    not_found: 'NOT_FOUND',
    conflict: 'REVISION_CONFLICT',
    reconcile: 'OUTCOME_UNKNOWN',
    budget: 'BUDGET_EXHAUSTED',
    state: 'REVISION_CONFLICT',
  } as const;
  throw new ApiError(code[r.reason]);
}

async function revisionBody(
  request: Request,
  extra: readonly string[] = [],
): Promise<Record<string, unknown> & { expected_revision: number }> {
  const body = await readJsonBody(request);
  if (!isPlainRecord(body) || !isRevision(body.expected_revision)) throw new ApiError('VALIDATION');
  if (!Object.keys(body).every((k) => k === 'expected_revision' || extra.includes(k)))
    throw new ApiError('VALIDATION');
  return body as Record<string, unknown> & { expected_revision: number };
}

/** POST /api/v1/tasks/:id/cancel {expected_revision} */
export const postTaskCancel: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const body = await revisionBody(request);
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  return transitionResponse(await cancelTask(env.DB, ownerId, params.id, body.expected_revision, now()));
};

/** POST /api/v1/tasks/:id/resume {expected_revision, reconciliation_ack?} */
export const postTaskResume: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  const body = await revisionBody(request, ['reconciliation_ack']);
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  if (body.reconciliation_ack !== undefined && typeof body.reconciliation_ack !== 'boolean')
    throw new ApiError('VALIDATION');
  return transitionResponse(
    await resumeTask(
      env.DB,
      ownerId,
      params.id,
      body.expected_revision,
      body.reconciliation_ack === true,
      now(),
    ),
  );
};

/**
 * POST /api/v1/tasks/:id/input {expected_revision, text <= 6,000 characters} (T41b) ->
 * {status, revision}. Queued, waiting or needs_input only (REVISION_CONFLICT otherwise),
 * OUTCOME_UNKNOWN while reconciliation is pending; the text reaches the model on the next
 * run, never a tool.
 */
export const postTaskInput: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  // 6,000 Bengali characters are ~18 KB of UTF-8, like a command.
  const body = await readJsonBody(request, TASK_BODY_MAX_BYTES);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['expected_revision', 'text']) ||
    !isRevision(body.expected_revision) ||
    typeof body.text !== 'string' ||
    body.text.trim() === '' ||
    [...body.text].length > AGENT_LIMITS.commandMaxChars ||
    body.text.length > AGENT_LIMITS.commandMaxChars
  )
    throw new ApiError('VALIDATION');
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  return transitionResponse(
    await addOwnerInput(env.DB, ownerId, params.id, body.expected_revision, body.text, now()),
  );
};

/** DELETE /api/v1/tasks/:id {expected_revision}: finished tasks only. */
export const removeTask: RouteHandler = async ({ request, env, ownerId, params }) => {
  const body = await revisionBody(request);
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  const r = await deleteTask(env.DB, ownerId, params.id, body.expected_revision);
  if (r.ok) return json({ deleted: true });
  return transitionResponse(r);
};

/** POST /api/v1/device/claim {claim_id} -> 200 {task, fence, lease_expires_at} or 204. */
export async function postClaim(
  { request, db, now }: MachineContext,
  auth: Extract<DeviceAuth, { ok: true }>,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (!isPlainRecord(body) || !hasExactKeys(body, ['claim_id']) || !isUuid(body.claim_id))
    throw new ApiError('VALIDATION');
  const r = await claimTask(db, auth.ownerId, auth.deviceId, body.claim_id, now());
  if (r.kind === 'none') return new Response(null, { status: 204 });
  if (r.kind === 'conflict') throw new ApiError('IDEMPOTENCY_CONFLICT');
  const t = r.task;
  return json({
    task: {
      id: t.id,
      command: t.command,
      workspace_id: t.workspace_id,
      provider_id: t.provider_id,
      model_id: t.model_id,
      scope: JSON.parse(t.scope_json) as unknown,
      plan_revision: t.plan_revision,
      policy_revision: t.policy_revision,
      revision: t.revision,
      status: t.status,
      // T41b: the owner's added instruction, shown to the model with the command.
      owner_input: t.owner_input,
    },
    fence: t.fence,
    lease_expires_at: t.lease_expires_at,
  });
}

/** POST /api/v1/device/tasks/:id/renew {fence, expected_revision} -> {lease_expires_at, revision, cancel_requested}. */
export async function postRenew(
  { request, db, now, params }: MachineContext,
  auth: Extract<DeviceAuth, { ok: true }>,
): Promise<Response> {
  const body = await readJsonBody(request);
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['fence', 'expected_revision']) ||
    !isUuid(params.id) ||
    typeof body.fence !== 'number' ||
    !Number.isSafeInteger(body.fence) ||
    body.fence < 1 ||
    !isRevision(body.expected_revision)
  )
    throw new ApiError('VALIDATION');
  const r = await renewTask(db, auth.ownerId, auth.deviceId, params.id, body.fence, now());
  if (r.kind === 'stale') throw new ApiError('STALE_FENCE');
  if (r.kind === 'budget_exhausted') throw new ApiError('BUDGET_EXHAUSTED');
  return json({
    lease_expires_at: r.lease_expires_at,
    revision: r.revision,
    cancel_requested: r.cancel_requested,
    active_ms: r.active_ms,
  });
}
