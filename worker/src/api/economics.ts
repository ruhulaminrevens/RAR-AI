import {
  ECONOMICS_BODY_MAX_BYTES,
  simulateUnitEconomics,
  validateEconomicsSimulateRequest,
  type EconomicsSimulateResponse,
} from '../../../shared/business/economicsSimulator';
import { sha256Hex } from '../../../shared/crypto';
import { detectAll } from '../../../shared/router/secretGuard';
import { ApiError } from '../errors';
import { json } from '../http';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/**
 * POST /api/v1/admin/business/economics-simulate (T172):
 * Owner-only, same-origin, read-only unit economics & 3-scenario sensitivity simulator.
 * - P3 secret guard runs before computing (422 P3_BLOCKED).
 * - SHA-256 input binding, zero D1 mutations, zero AI calls, simulation_only=true.
 */
export const postEconomicsSimulate: RouteHandler = async ({ request, now }) => {
  const raw = await readJsonBody(request, ECONOMICS_BODY_MAX_BYTES);
  const input = validateEconomicsSimulateRequest(raw);
  if (!input) throw new ApiError('VALIDATION');

  if (detectAll([input.product_name]).length > 0) {
    throw new ApiError('P3_BLOCKED');
  }

  const core = simulateUnitEconomics(input);
  const inputSha = await sha256Hex(JSON.stringify(input));

  const response: EconomicsSimulateResponse = {
    ...core,
    input_sha256: inputSha,
    computed_at: now(),
  };

  return json(response);
};
