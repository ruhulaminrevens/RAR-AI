import { evaluateChecks, parseStoredChecks } from '../../../shared/agent/plan';
import {
  parseReceipt,
  RECEIPT_MAX_BYTES,
  STEP_OUTCOMES,
  type StepOutcome,
} from '../../../shared/agent/receipts';
import { parseToolAction } from '../../../shared/agent/tools';
import { sha256Hex } from '../../../shared/crypto';
import { AGENT_LIMITS } from '../../../shared/limits';
import { canonicalJson, hasExactKeys, isPlainRecord } from '../../../shared/validation/devices';
import type { DeviceAuth } from '../device-auth';
import { ApiError } from '../errors';
import { json } from '../http';
import { expireLeases } from '../repositories/agent/lifecycle';
import { commitReconciliation, commitStepResult } from '../repositories/agent/steps';
import { isUuid } from '../validation/text';
import { readJsonBody } from './guards';
import type { MachineContext } from './pairing';

const RESULT_BODY_MAX_BYTES = 2 * RECEIPT_MAX_BYTES;

interface ResultRow {
  status: string;
  fence: number;
  lease_expires_at: number | null;
  reconciliation_required: number;
  plan_revision: number;
  step_plan_revision: number;
  tool_id: string;
  args_json: string;
  checks_json: string;
  step_status: string;
  attempt_state: string;
  attempt_fence: number;
  receipt_hash: string | null;
  receipt_json: string | null;
  evidence_bytes: number;
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * POST /api/v1/device/tasks/:id/steps/:step/result {fence, attempt_id, state, receipt}
 * -> 201 {attempt_id, state, checks, reconciliation_required} (200 with replayed: true for an
 * identical resend). The receipt must describe exactly the permitted action (schema v1,
 * shared/agent/receipts.ts); check results are computed here from the receipt, never taken
 * from the companion or a model. A resend of the committed receipt is acknowledged even
 * after the lease ended, without changing anything; a different receipt for a finished
 * attempt -> IDEMPOTENCY_CONFLICT; a new result needs the live claim under the same fence.
 */
export async function postStepResult(
  { request, db, now, params }: MachineContext,
  auth: Extract<DeviceAuth, { ok: true }>,
): Promise<Response> {
  // A receipt is at most 64 KiB serialized; the envelope adds little (JSON escapes are
  // re-measured after canonical serialization below).
  const body = await readJsonBody(request, RESULT_BODY_MAX_BYTES);
  const taskId = params.id ?? '';
  const stepId = params.step ?? '';
  if (
    !isPlainRecord(body) ||
    !hasExactKeys(body, ['fence', 'attempt_id', 'state', 'receipt']) ||
    !isUuid(taskId) ||
    !isUuid(stepId) ||
    !isUuid(body.attempt_id) ||
    typeof body.fence !== 'number' ||
    !Number.isSafeInteger(body.fence) ||
    body.fence < 1 ||
    !STEP_OUTCOMES.includes(body.state as StepOutcome) ||
    !isPlainRecord(body.receipt)
  )
    throw new ApiError('VALIDATION');
  const state = body.state as StepOutcome;
  const receiptJson = canonicalJson(body.receipt);
  if (new TextEncoder().encode(receiptJson).byteLength > RECEIPT_MAX_BYTES) throw new ApiError('VALIDATION');
  const receiptHash = await sha256Hex(`${state}\n${receiptJson}`);
  const t = now();

  const read = () =>
    db
      .prepare(
        `SELECT t.status, t.fence, t.lease_expires_at, t.reconciliation_required, t.plan_revision, s.plan_revision AS step_plan_revision,
              s.tool_id, s.args_json, s.checks_json, s.status AS step_status,
              a.state AS attempt_state, a.fence AS attempt_fence, a.receipt_hash, a.receipt_json,
              (SELECT COALESCE(sum(length(CAST(receipt_json AS BLOB))), 0) FROM step_attempts WHERE task_id = t.id)
                AS evidence_bytes
         FROM step_attempts a
         JOIN task_steps s ON s.id = a.step_id AND s.task_id = a.task_id
         JOIN tasks t ON t.id = a.task_id
        WHERE a.id = ?1 AND a.step_id = ?2 AND a.task_id = ?3 AND t.owner_id = ?4 AND t.device_id = ?5`,
      )
      .bind(body.attempt_id, stepId, taskId, auth.ownerId, auth.deviceId)
      .first<ResultRow>();
  let row = await read();
  if (!row || row.attempt_fence !== body.fence) throw new ApiError('NOT_FOUND');
  // A lease that ran out is settled first (coordinator tick), so late evidence after a
  // crash meets the task in its reconciliation state rather than a dead "running" row.
  if ((row.status === 'running' || row.status === 'cancelling') && (row.lease_expires_at ?? 0) <= t) {
    await expireLeases(db, auth.ownerId, t);
    row = await read();
    if (!row) throw new ApiError('NOT_FOUND');
  }

  const action = parseToolAction(row.tool_id, parseJson(row.args_json));
  const checks = action.ok ? parseStoredChecks(parseJson(row.checks_json), action.value.tool_id) : null;
  if (!action.ok || !checks) throw new ApiError('UNSUPPORTED_TOOL');

  // Lost acknowledgement: the identical receipt is acknowledged again and changes nothing.
  if (row.attempt_state !== 'authorized' && row.attempt_state !== 'started') {
    // Closed by the owner's reconciliation acknowledgement: later evidence is too late.
    if (row.receipt_hash === null) throw new ApiError('STALE_FENCE');
    if (row.receipt_hash !== receiptHash) throw new ApiError('IDEMPOTENCY_CONFLICT');
    return json({
      attempt_id: body.attempt_id,
      state,
      checks: evaluateChecks(checks, action.value, state, body.receipt),
      reconciliation_required: state === 'unknown',
      replayed: true,
    });
  }

  const parsed = parseReceipt(action.value, checks, state, body.receipt);
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const late =
    (row.status === 'needs_input' || row.status === 'cancelled') &&
    row.reconciliation_required === 1 &&
    row.fence === body.fence &&
    row.step_plan_revision === row.plan_revision &&
    (row.step_status === 'permitted' || row.step_status === 'started');
  const live =
    (row.status === 'running' || row.status === 'cancelling') &&
    row.fence === body.fence &&
    (row.lease_expires_at ?? 0) > t &&
    row.step_plan_revision === row.plan_revision &&
    row.step_status === 'permitted';
  if (!live && !late) throw new ApiError('STALE_FENCE');
  if (row.evidence_bytes + new TextEncoder().encode(receiptJson).byteLength > AGENT_LIMITS.reportMaxBytes)
    throw new ApiError('BUDGET_EXHAUSTED');

  const results = evaluateChecks(checks, action.value, state, parsed.value.receipt);
  const ok = await (late ? commitReconciliation : commitStepResult)(db, {
    ownerId: auth.ownerId,
    deviceId: auth.deviceId,
    taskId,
    stepId,
    attemptId: body.attempt_id,
    fence: body.fence,
    state,
    receiptJson,
    receiptHash,
    errorCode: parsed.value.code,
    eventPayload: JSON.stringify({ step_id: stepId, tool_id: action.value.tool_id, state, checks: results }),
    now: t,
  });
  // Lost a race with a cancel, lease expiry or another result: nothing was written.
  if (!ok) throw new ApiError('STALE_FENCE');
  const flag = late
    ? await db
        .prepare('SELECT reconciliation_required AS r FROM tasks WHERE id = ?1')
        .bind(taskId)
        .first<{ r: number }>()
    : null;
  return json(
    {
      attempt_id: body.attempt_id,
      state,
      checks: results,
      reconciliation_required: late ? flag?.r === 1 : state === 'unknown',
      ...(late ? { reconciled: true } : {}),
    },
    201,
  );
}
