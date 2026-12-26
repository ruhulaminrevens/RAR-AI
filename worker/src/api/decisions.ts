import { evaluateDecision } from '../../../shared/decision/intelligence';
import { ApiError } from '../errors';
import { json } from '../http';
import { readJsonBody } from './guards';
import type { RouteContext } from './router';

/** Owner-only read-only metadata preview. No providers, persistence, or execution. */
export async function postDecisionPreview(ctx: RouteContext): Promise<Response> {
  const input = await readJsonBody(ctx.request);
  const result = evaluateDecision(input);
  if (!result) throw new ApiError('VALIDATION');
  return json(result);
}
