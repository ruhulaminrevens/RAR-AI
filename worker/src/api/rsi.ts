import { synthesizeCommandCenter } from '../../../shared/commandCenter/summary';
import { sha256Hex } from '../../../shared/crypto';
import { detectAll } from '../../../shared/router/secretGuard';
import {
  buildRsiStudioSnapshot,
  collectRsiRequestTexts,
  evaluateRsiProposal,
  validateRsiEvaluateRequest,
} from '../../../shared/rsi/evolutionStudio';
import { ApiError } from '../errors';
import { json } from '../http';
import { readCommandCenterTelemetry } from '../repositories/commandCenter';
import { readJsonBody, SMALL_JSON_MAX_BYTES } from './guards';
import type { RouteHandler } from './router';

/**
 * GET /api/v1/admin/rsi/studio (T173):
 * Owner-only, read-only Governed RSI Studio overview combining live T168 L0 RSI signals,
 * model_evaluations/model_catalog/decision_memory summaries, and the Immutable Governance Constitution.
 * Zero D1 writes, zero AI calls.
 */
export const getRsiStudio: RouteHandler = async ({ env, ownerId, now }) => {
  const telemetry = await readCommandCenterTelemetry(env.DB, ownerId, now());
  const summary = synthesizeCommandCenter(telemetry);
  return json(buildRsiStudioSnapshot(summary));
};

/**
 * POST /api/v1/admin/rsi/evaluate (T173):
 * Owner-only, same-origin, proposal-only Governed RSI candidate evaluator.
 * - Runs P3 secret guard before evaluation (422 P3_BLOCKED).
 * - Hard-rejects protected control violations (`PROTECTED_CONTROL_VIOLATION`).
 * - Wraps `rar-decision-v1` improvement_review with SHA-256 packet binding.
 * - Zero D1 writes, zero AI calls, auto_apply=false, authorization=false, execution='NOT_RUN'.
 */
export const postRsiEvaluate: RouteHandler = async ({ request, now }) => {
  const raw = await readJsonBody(request, SMALL_JSON_MAX_BYTES);
  const input = validateRsiEvaluateRequest(raw);
  if (!input) throw new ApiError('VALIDATION');

  if (detectAll(collectRsiRequestTexts(input)).length > 0) {
    throw new ApiError('P3_BLOCKED');
  }

  const packetSha = await sha256Hex(JSON.stringify(input));
  return json(evaluateRsiProposal(input, packetSha, now()));
};
