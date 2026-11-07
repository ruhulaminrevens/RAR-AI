import {
  actionHash,
  evaluateAction,
  parsePolicyRules,
  parseTaskScope,
  type ProviderId,
} from '../../../shared/agent/policy';
import { parsePlanSteps } from '../../../shared/agent/plan';
import { parseModelProposal, type Proposal } from '../../../shared/agent/proposal';
import { ERROR_STATUS, type ErrorCode } from '../../../shared/contracts/errors';
import { sha256Hex } from '../../../shared/crypto';
import { LIMITS } from '../../../shared/limits';
import {
  canonicalJson,
  hasExactKeys,
  isPlainRecord,
  parseManifest,
} from '../../../shared/validation/devices';
import type { DeviceAuth } from '../device-auth';
import { ApiError } from '../errors';
import { json } from '../http';
import { logEvent } from '../log';
import {
  commitPlan,
  finalizeModelCall,
  markCallDispatching,
  readCall,
  recoverStaleCalls,
  reservationBlocker,
  reserveModelCall,
  type CallRow,
} from '../repositories/agent/modelCalls';
import { readPolicyBundle } from '../repositories/agent/policies';
import type { TaskRow } from '../repositories/agent/tasks';
import { agentSystemPrompt } from '../services/agentPrompt';
import { agentCallGate, agentRegistry } from '../services/providers/agentRegistry';
import { buildGeminiBody } from '../services/providers/gemini';
import { buildGroqBody } from '../services/providers/groq';
import { buildCompletionBody, type ChatMessage } from '../services/providers/openrouter';
import { streamCompletion } from '../services/providers/stream';
import { dailyLimit, providerDailyLimit } from '../services/quota';
import { codePointLength, isUuid, isWellFormedText } from '../validation/text';
import { readJsonBody } from './guards';
import type { MachineContext } from './pairing';
import { PROPOSAL_MAX_CHARS } from '../../../shared/agent/proposal';

/**
 * Task model broker and plan persistence (T34; docs/04_TRD.md machine protocol). The broker
 * shares the person's model lease and free quota with Chat, spends one of the task's 8 model
 * calls before the provider is contacted, and returns only a normalized proposal. A lost
 * response is never replayed: the same call_id returns the stored result or OUTCOME_UNKNOWN.
 */

const MODEL_BODY_MAX_BYTES = 256 * 1024;
const MAX_MESSAGES = 24;
type Auth = Extract<DeviceAuth, { ok: true }>;

function parseMessages(value: unknown): ChatMessage[] | null {
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_MESSAGES) return null;
  let total = 0;
  const out: ChatMessage[] = [];
  for (const m of value) {
    // The system message is the server's; the companion sends user/assistant turns only.
    if (!isPlainRecord(m) || !hasExactKeys(m, ['role', 'content'])) return null;
    if ((m.role !== 'user' && m.role !== 'assistant') || typeof m.content !== 'string') return null;
    if (m.content.trim() === '' || !isWellFormedText(m.content)) return null;
    total += codePointLength(m.content);
    out.push({ role: m.role, content: m.content });
  }
  if (total > LIMITS.contextMaxChars || out[out.length - 1]?.role !== 'user') return null;
  return out;
}

function apiKeyFor(env: MachineContext['env'], provider: ProviderId): string | undefined {
  if (provider === 'gemini') return env.GEMINI_API_KEY;
  if (provider === 'groq') return env.GROQ_API_KEY;
  return env.OPENROUTER_API_KEY;
}

/** A stored or provider code as a catalogued API error (anything else is PROVIDER_ERROR). */
function apiCode(code: string | null): ErrorCode {
  return code !== null && code in ERROR_STATUS ? (code as ErrorCode) : 'PROVIDER_ERROR';
}

function storedResponse(call: CallRow): Response {
  if (call.state === 'completed' && call.result_json) {
    return json({ call_id: call.id, state: 'completed', proposal: JSON.parse(call.result_json) as unknown });
  }
  if (call.state === 'failed') throw new ApiError(apiCode(call.error_code));
  // reserved, dispatching or unknown: the provider may or may not have answered; never resend.
  throw new ApiError('OUTCOME_UNKNOWN');
}

/**
 * POST /api/v1/device/tasks/:id/model {call_id, fence, expected_revision, provider_id, model_id, messages}
 * -> {call_id, state: 'completed', proposal}.
 */
export async function postModelCall(ctx: MachineContext, auth: Auth): Promise<Response> {
  const { request, db, env, now, params } = ctx;
  const body = await readJsonBody(request, MODEL_BODY_MAX_BYTES);
  const taskId = params.id ?? '';
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['call_id', 'fence', 'expected_revision', 'provider_id', 'model_id', 'messages']) ||
    !isUuid(taskId) ||
    !isUuid(body.call_id) ||
    typeof body.fence !== 'number' ||
    !Number.isSafeInteger(body.fence) ||
    body.fence < 1 ||
    typeof body.expected_revision !== 'number' ||
    typeof body.provider_id !== 'string' ||
    typeof body.model_id !== 'string'
  )
    throw new ApiError('VALIDATION');
  const messages = parseMessages(body.messages);
  if (!messages) throw new ApiError('VALIDATION');
  const callId = body.call_id;
  const t = now();
  const bodyHash = await sha256Hex(
    canonicalJson({
      task_id: taskId,
      fence: body.fence,
      provider_id: body.provider_id,
      model_id: body.model_id,
      messages,
    }),
  );

  await recoverStaleCalls(db, auth.ownerId, t);
  const prior = await readCall(db, callId);
  if (prior) {
    const owned = await db
      .prepare('SELECT 1 AS ok FROM tasks WHERE id = ?1 AND owner_id = ?2 AND device_id = ?3')
      .bind(prior.task_id, auth.ownerId, auth.deviceId)
      .first();
    if (!owned || prior.task_id !== taskId || prior.body_hash !== bodyHash)
      throw new ApiError('IDEMPOTENCY_CONFLICT');
    return storedResponse(prior);
  }

  const task = await db
    .prepare('SELECT * FROM tasks WHERE id = ?1 AND owner_id = ?2 AND device_id = ?3')
    .bind(taskId, auth.ownerId, auth.deviceId)
    .first<TaskRow>();
  if (!task) throw new ApiError('NOT_FOUND');
  if (task.status !== 'running' || task.fence !== body.fence || (task.lease_expires_at ?? 0) <= t)
    throw new ApiError('STALE_FENCE');
  const scope = parseTaskScope(JSON.parse(task.scope_json));
  if (!scope.ok) throw new ApiError('POLICY_CHANGED');
  // One model per task in v1: the task's own provider and model (no silent switch).
  if (body.provider_id !== task.provider_id || body.model_id !== task.model_id)
    throw new ApiError('VALIDATION');
  const provider = task.provider_id;

  let snapshot = null;
  if (provider === 'openrouter') {
    try {
      snapshot = await ctx.registry.get(env, t);
    } catch {
      snapshot = null;
    }
  }
  const gate = agentCallGate(agentRegistry(env, snapshot, t), scope.value, provider, task.model_id);
  if (!gate.ok)
    throw new ApiError(gate.pause === 'data_policy_changed' ? 'POLICY_CHANGED' : 'MODEL_UNAVAILABLE');
  const apiKey = apiKeyFor(env, provider);
  if (!apiKey) throw new ApiError('MODEL_UNAVAILABLE');

  const reserve = {
    ownerId: auth.ownerId,
    deviceId: auth.deviceId,
    taskId,
    callId,
    fence: body.fence,
    bodyHash,
    providerId: provider,
    modelId: task.model_id,
    providerCap: providerDailyLimit(env, provider),
    poolCap: dailyLimit(env.DAILY_ATTEMPT_LIMIT),
    now: t,
  };
  let reserved: boolean;
  try {
    reserved = await reserveModelCall(db, reserve);
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  if (!reserved) throw new ApiError(await reservationBlocker(db, reserve));
  if (!(await markCallDispatching(db, auth.ownerId, callId, now()))) throw new ApiError('OUTCOME_UNKNOWN');

  const full: ChatMessage[] = [{ role: 'system', content: agentSystemPrompt(scope.value) }, ...messages];
  const msg = { model: task.model_id, messages: full, maxTokens: LIMITS.maxOutputTokens };
  const outcome = await streamCompletion({
    fetcher: ctx.upstream,
    apiKey,
    provider,
    model: task.model_id,
    body:
      provider === 'gemini'
        ? buildGeminiBody(msg)
        : provider === 'groq'
          ? buildGroqBody(msg)
          : buildCompletionBody(msg),
    maxOutputChars: PROPOSAL_MAX_CHARS,
  });

  let state: 'completed' | 'failed' | 'unknown';
  let resultJson: string | null = null;
  let errorCode: string | null = null;
  if (outcome.kind === 'completed') {
    const parsed = parseModelProposal(outcome.text);
    if (parsed.ok) {
      state = 'completed';
      const proposal: Proposal = parsed.value;
      resultJson = JSON.stringify(
        proposal.kind === 'final'
          ? proposal
          : {
              kind: 'plan',
              steps: proposal.steps.map((s) => ({
                tool_id: s.action.tool_id,
                args: s.action.args,
                checks: s.checks,
              })),
            },
      );
    } else {
      state = 'failed';
      errorCode = 'MODEL_PLAN_INVALID';
    }
  } else if (outcome.kind === 'failed' && outcome.text === '' && outcome.code !== 'PROVIDER_TIMEOUT') {
    // A clear refusal before any output: nothing was produced.
    state = 'failed';
    errorCode = outcome.code;
  } else {
    // Timeout, abort or a partial stream: what the provider did is unknown.
    state = 'unknown';
    errorCode = 'OUTCOME_UNKNOWN';
  }
  if (resultJson !== null && resultJson.length > 32_000) {
    state = 'failed';
    errorCode = 'MODEL_PLAN_INVALID';
    resultJson = null;
  }
  await finalizeModelCall(db, auth.ownerId, { id: callId, taskId }, { state, resultJson, errorCode }, now());
  logEvent({
    event: 'generation',
    request_id: callId,
    provider,
    billing: 'free',
    turn_status: state,
    ...(errorCode ? { code: errorCode } : {}),
    ...(outcome.kind === 'failed' && outcome.upstream?.status !== undefined
      ? { upstream_status: outcome.upstream.status }
      : {}),
  });
  if (state !== 'completed' || !resultJson) throw new ApiError(apiCode(errorCode));
  return json({ call_id: callId, state, proposal: JSON.parse(resultJson) as unknown });
}

/**
 * POST /api/v1/device/tasks/:id/plan {fence, expected_revision, call_id}
 * -> {plan_revision, revision, steps}. The plan comes from the stored result of a completed
 * model call of this run, never from the request body; every step must pass the tool
 * registry, the check registry and the scope/ceiling decision, or nothing is stored.
 */
export async function postPlan(ctx: MachineContext, auth: Auth): Promise<Response> {
  const { request, db, now, params } = ctx;
  const body = await readJsonBody(request);
  const taskId = params.id ?? '';
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['fence', 'expected_revision', 'call_id']) ||
    !isUuid(taskId) ||
    !isUuid(body.call_id) ||
    typeof body.fence !== 'number' ||
    !Number.isSafeInteger(body.fence) ||
    typeof body.expected_revision !== 'number' ||
    !Number.isSafeInteger(body.expected_revision)
  )
    throw new ApiError('VALIDATION');
  const t = now();
  const task = await db
    .prepare('SELECT * FROM tasks WHERE id = ?1 AND owner_id = ?2 AND device_id = ?3')
    .bind(taskId, auth.ownerId, auth.deviceId)
    .first<TaskRow>();
  if (!task) throw new ApiError('NOT_FOUND');
  if (task.status !== 'running' || task.fence !== body.fence || (task.lease_expires_at ?? 0) <= t)
    throw new ApiError('STALE_FENCE');
  if (task.revision !== body.expected_revision) throw new ApiError('REVISION_CONFLICT');
  const call = await readCall(db, body.call_id);
  if (
    !call ||
    call.task_id !== taskId ||
    call.state !== 'completed' ||
    call.fence !== body.fence ||
    !call.result_json
  )
    throw new ApiError('NOT_FOUND');
  const proposal = parseModelProposal(call.result_json);
  if (!proposal.ok || proposal.value.kind !== 'plan') throw new ApiError('MODEL_PLAN_INVALID');
  const plan = parsePlanSteps(proposal.value.steps);
  const bundle = await readPolicyBundle(db, auth.ownerId, auth.deviceId);
  if (!bundle) throw new ApiError('NOT_FOUND');
  const manifest = parseManifest(JSON.parse(bundle.manifest_json));
  const policy = parsePolicyRules(JSON.parse(bundle.rules_json));
  const scope = parseTaskScope(JSON.parse(task.scope_json));
  if (!manifest.ok || !policy.ok || !scope.ok) throw new ApiError('POLICY_CHANGED');
  if (!plan.ok) throw new ApiError('MODEL_PLAN_INVALID');

  const newPlanRevision = task.plan_revision + 1;
  let approvalsNeeded = 0;
  const steps = [];
  const view = [];
  for (const s of plan.steps) {
    const decision = evaluateAction(s.action, {
      manifest: manifest.value,
      scope: scope.value,
      policy: policy.value,
    });
    // A plan that reaches outside the computer's offer or the task scope is refused whole.
    if (decision.decision === 'denied') throw new ApiError('MODEL_PLAN_INVALID');
    if (decision.decision === 'approval_required') approvalsNeeded += 1;
    const hash = await actionHash({
      taskId,
      planRevision: newPlanRevision,
      deviceId: auth.deviceId,
      policyRevision: bundle.policy_revision,
      action: s.action,
    });
    const id = crypto.randomUUID();
    steps.push({
      id,
      ordinal: s.ordinal,
      toolId: s.action.tool_id,
      argsJson: canonicalJson(s.action.args),
      actionHash: hash,
      checksJson: canonicalJson(s.checks),
    });
    view.push({
      id,
      ordinal: s.ordinal,
      tool_id: s.action.tool_id,
      args: s.action.args,
      checks: s.checks,
      action_hash: hash,
      decision: decision.decision,
    });
  }
  const ok = await commitPlan(db, {
    ownerId: auth.ownerId,
    deviceId: auth.deviceId,
    taskId,
    fence: body.fence,
    expectedRevision: body.expected_revision,
    callId: body.call_id,
    newPlanRevision,
    steps,
    approvalsNeeded,
    now: t,
  });
  if (!ok) throw new ApiError('REVISION_CONFLICT');
  return json(
    {
      plan_revision: newPlanRevision,
      revision: task.revision + 1,
      policy_revision: bundle.policy_revision,
      steps: view,
    },
    201,
  );
}
