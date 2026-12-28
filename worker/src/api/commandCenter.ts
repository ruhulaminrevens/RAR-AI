import { synthesizeCommandCenter } from '../../../shared/commandCenter/summary';
import { json } from '../http';
import { readCommandCenterTelemetry } from '../repositories/commandCenter';
import type { RouteHandler } from './router';

/**
 * GET /api/v1/admin/command-center (T168):
 * Owner-only, read-only D1 telemetry snapshot + pure L0 RSI signal synthesis.
 * Zero AI calls, zero D1 mutations.
 */
export const getCommandCenter: RouteHandler = async ({ env, ownerId, now }) => {
  const telemetry = await readCommandCenterTelemetry(env.DB, ownerId, now());
  return json(synthesizeCommandCenter(telemetry));
};
