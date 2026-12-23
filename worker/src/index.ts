import { routeChildRequest } from './api/children';
import { routeMachineRequest } from './api/machine';
import { routeOwnerRequest } from './api/router';
import { accessConfig, authenticateUser, remoteKeyResolver, type AuthDeps } from './auth/access';
import type { Env } from './env';
import type { ErrorCode } from '../../shared/contracts/errors';
import { ApiError, errorResponse } from './errors';
import { withSecurityHeaders } from './http';
import { logEvent, routeTemplate } from './log';
import { ModelRegistry, type Fetcher } from './services/providers/openrouter';

export interface HandlerDeps extends AuthDeps {
  /** Defaults to the isolate-wide registry using the global fetch. */
  registry?: ModelRegistry;
  /** Upstream provider fetch; defaults to the global fetch. */
  upstream?: Fetcher;
  /** Background work after the response (ctx.waitUntil in production). */
  waitUntil?: (promise: Promise<unknown>) => void;
}

const globalFetch: Fetcher = (request) => fetch(request);

// One registry per isolate: the <=5 minute cache lives in isolate memory.
const isolateRegistry = new ModelRegistry(globalFetch);

/**
 * Same-origin Worker. Every /api request is authenticated before routing, so
 * unauthenticated callers cannot enumerate routes and asset routing or the SPA
 * fallback can never serve /api. Machine routes (T30) are matched first and, since T44a, all
 * need the machine identity (Access Service Auth JWT of an allowlisted service token, never a
 * person's JWT); /api/v1/device/* additionally requires a device token.
 */
export async function handleRequest(request: Request, env: Env, deps: HandlerDeps): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);

  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const started = Date.now();
    const route = routeTemplate(url.pathname);
    const services = { registry: deps.registry ?? isolateRegistry, upstream: deps.upstream ?? globalFetch };
    const machine =
      (await routeMachineRequest(request, env, services, requestId, Date.now, deps)) ??
      // T152: the owner's site bots, with their own Access application and one token each.
      (await routeChildRequest(request, env, services, requestId, Date.now, deps));
    if (machine) {
      logEvent({
        event: 'api',
        request_id: requestId,
        method: request.method,
        route,
        status: machine.response.status,
        role: machine.role,
        ...(machine.code ? { code: machine.code } : {}),
        ...(machine.token ? { token: machine.token } : {}),
        ms: Date.now() - started,
      });
      return withSecurityHeaders(machine.response, requestId, true);
    }
    const auth = await authenticateUser(request, env, deps);
    if (!auth.ok) {
      logEvent({
        event: 'auth_denied',
        request_id: requestId,
        method: request.method,
        route,
        code: auth.code,
      });
      return withSecurityHeaders(errorResponse(auth.code, requestId), requestId, true);
    }
    let response: Response;
    let code: ErrorCode | undefined;
    let secretDetails: string | undefined;
    try {
      response = await routeOwnerRequest({
        request,
        env,
        ownerId: auth.ownerId,
        role: auth.role,
        displayName: auth.displayName,
        dailyFreeLimit: auth.dailyFreeLimit,
        requestId,
        now: Date.now,
        registry: deps.registry ?? isolateRegistry,
        upstream: deps.upstream ?? globalFetch,
        waitUntil:
          deps.waitUntil ??
          ((promise) => {
            promise.catch(() => undefined);
          }),
      });
    } catch (err) {
      // Only catalogued codes leave the Worker; raw errors are never serialized or logged.
      code = err instanceof ApiError ? err.code : 'STORAGE_UNAVAILABLE';
      response = errorResponse(code, requestId, err instanceof ApiError ? err.details : undefined);
      // T128a: kinds and counts of a refused secret, never the text.
      if (err instanceof ApiError && err.details && 'kinds' in err.details) {
        const d = err.details;
        secretDetails = d.kinds.map((k, i) => `${k}:${d.counts[i] ?? 0}`).join(',');
      }
    }
    logEvent({
      event: 'api',
      request_id: requestId,
      method: request.method,
      route,
      status: response.status,
      role: auth.role,
      ...(code ? { code } : {}),
      ...(secretDetails ? { secrets: secretDetails } : {}),
      ms: Date.now() - started,
    });
    return withSecurityHeaders(response, requestId, true);
  }

  const asset = await env.ASSETS.fetch(request);
  return withSecurityHeaders(asset, requestId, false);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const config = accessConfig(env);
    // Misconfigured identity settings fail closed inside authenticateUser.
    const getKey = config
      ? remoteKeyResolver(config.teamDomain)
      : () => Promise.reject(new Error('Access is not configured'));
    return handleRequest(request, env, { getKey, waitUntil: (promise) => ctx.waitUntil(promise) });
  },
} satisfies ExportedHandler<Env>;
