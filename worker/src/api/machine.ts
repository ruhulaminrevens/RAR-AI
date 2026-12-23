import type { ErrorCode } from '../../../shared/contracts/errors';
import type { AuthDeps } from '../auth/access';
import { authenticateMachine, tokenIdTail } from '../auth/machine';
import { authenticateDevice } from '../device-auth';
import { ApiError, errorResponse } from '../errors';
import type { Env } from '../env';
import type { Fetcher, ModelRegistry } from '../services/providers/openrouter';
import { postModelCall, postPlan } from './agentModel';
import { postAuthorizeStep } from './agentPolicy';
import { postFinalize } from './agentReports';
import { postStepResult } from './agentSteps';
import { postClaim, postRenew } from './tasks';
import { postHeartbeat, postPairingExchange, postPairingStart, type MachineContext } from './pairing';

/**
 * Companion-facing routes (T30). Matched before the human Access check. Since T44a every one of
 * them first needs the machine identity (Access Service Auth JWT for an allowlisted per-PC
 * service token, auth/machine.ts); no route here is anonymous any more:
 *   POST /api/v1/pairing/start            service token; capped (3 pending overall)
 *   POST /api/v1/pairing/:handle/exchange service token + pairing secret
 *   POST /api/v1/device/*                 device bearer token required (heartbeat, claim, model, plan,
 *                                         step permits and results,
 *                                         finalize)
 * The companion is not a browser: a request with an Origin header (any browser POST) is
 * refused, so a web page cannot drive these routes. Returns null for every other path.
 */
export interface MachineResult {
  response: Response;
  role: 'device' | 'child' | 'anonymous';
  code?: ErrorCode;
  /** Last four characters of the verified service token's Client ID (never the secret). */
  token?: string;
}

export async function routeMachineRequest(
  request: Request,
  env: Env,
  services: { registry: ModelRegistry; upstream: Fetcher },
  requestId: string,
  now: () => number,
  authDeps: AuthDeps,
): Promise<MachineResult | null> {
  const segments = new URL(request.url).pathname.split('/').slice(1);
  // ['api', 'v1', ...]
  if (segments[0] !== 'api' || segments[1] !== 'v1') return null;
  const rest = segments.slice(2);
  const isStart = rest.length === 2 && rest[0] === 'pairing' && rest[1] === 'start';
  const isExchange = rest.length === 3 && rest[0] === 'pairing' && rest[2] === 'exchange' && rest[1] !== '';
  const isDevice = rest[0] === 'device';
  if (!isStart && !isExchange && !isDevice) return null;

  const role = isDevice ? 'device' : 'anonymous';
  // T44a: machine identity first, before any body is read or any row is touched (default deny).
  const machine = await authenticateMachine(request, env, authDeps);
  if (!machine.ok)
    return { response: errorResponse('AUTH_REQUIRED', requestId), role, code: 'AUTH_REQUIRED' };
  const token = tokenIdTail(machine.tokenId);
  const result = await routeVerified(request, env, services, requestId, now, {
    rest,
    isStart,
    isExchange,
    role,
  });
  return { ...result, token };
}

async function routeVerified(
  request: Request,
  env: Env,
  services: { registry: ModelRegistry; upstream: Fetcher },
  requestId: string,
  now: () => number,
  m: { rest: string[]; isStart: boolean; isExchange: boolean; role: 'device' | 'anonymous' },
): Promise<MachineResult> {
  const db = env.DB;
  const { rest, isStart, isExchange, role } = m;
  try {
    if (request.method !== 'POST') throw new ApiError('NOT_FOUND');
    if (request.headers.has('origin') || request.headers.get('sec-fetch-site'))
      throw new ApiError('FORBIDDEN');
    const ctx: MachineContext = {
      request,
      db,
      env,
      registry: services.registry,
      upstream: services.upstream,
      now,
      params: isExchange ? { id: rest[1] ?? '' } : {},
    };
    if (isStart) return { response: await postPairingStart(ctx), role };
    if (isExchange) return { response: await postPairingExchange(ctx), role };
    const auth = await authenticateDevice(request, db);
    if (!auth.ok) throw new ApiError(auth.code);
    if (rest.length === 2 && rest[1] === 'heartbeat')
      return { response: await postHeartbeat(ctx, auth), role };
    if (rest.length === 2 && rest[1] === 'claim') return { response: await postClaim(ctx, auth), role };
    if (rest.length === 4 && rest[1] === 'tasks' && rest[3] === 'renew') {
      ctx.params = { id: rest[2] ?? '' };
      return { response: await postRenew(ctx, auth), role };
    }
    if (rest.length === 4 && rest[1] === 'tasks' && rest[3] === 'finalize') {
      ctx.params = { id: rest[2] ?? '' };
      return { response: await postFinalize(ctx, auth), role };
    }
    if (rest.length === 4 && rest[1] === 'tasks' && (rest[3] === 'model' || rest[3] === 'plan')) {
      ctx.params = { id: rest[2] ?? '' };
      return { response: await (rest[3] === 'model' ? postModelCall : postPlan)(ctx, auth), role };
    }
    // /device/tasks/:id/steps/:step/authorize | result
    if (
      rest.length === 6 &&
      rest[1] === 'tasks' &&
      rest[3] === 'steps' &&
      (rest[5] === 'authorize' || rest[5] === 'result')
    ) {
      ctx.params = { id: rest[2] ?? '', step: rest[4] ?? '' };
      return {
        response: await (rest[5] === 'authorize' ? postAuthorizeStep : postStepResult)(ctx, auth),
        role,
      };
    }
    throw new ApiError('NOT_FOUND');
  } catch (err) {
    const code: ErrorCode = err instanceof ApiError ? err.code : 'STORAGE_UNAVAILABLE';
    return { response: errorResponse(code, requestId), role, code };
  }
}
