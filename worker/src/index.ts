import { routeOwnerRequest } from './api/router';
import { accessConfig, authenticateOwner, remoteKeyResolver, type AuthDeps } from './auth/access';
import type { Env } from './env';
import { ApiError, errorResponse } from './errors';
import { withSecurityHeaders } from './http';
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
 * fallback can never serve /api. Pairing start/exchange (T30) will be the only
 * explicitly rate-limited unauthenticated exceptions.
 */
export async function handleRequest(request: Request, env: Env, deps: HandlerDeps): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);

  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const auth = await authenticateOwner(request, env, deps);
    if (!auth.ok) {
      return withSecurityHeaders(errorResponse(auth.code, requestId), requestId, true);
    }
    let response: Response;
    try {
      response = await routeOwnerRequest({
        request,
        env,
        ownerId: auth.ownerId,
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
      // Only catalogued codes leave the Worker; raw errors are never serialized.
      response = errorResponse(err instanceof ApiError ? err.code : 'STORAGE_UNAVAILABLE', requestId);
    }
    return withSecurityHeaders(response, requestId, true);
  }

  const asset = await env.ASSETS.fetch(request);
  return withSecurityHeaders(asset, requestId, false);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    const config = accessConfig(env);
    // Misconfigured identity settings fail closed inside authenticateOwner.
    const getKey = config
      ? remoteKeyResolver(config.teamDomain)
      : () => Promise.reject(new Error('Access is not configured'));
    return handleRequest(request, env, { getKey, waitUntil: (promise) => ctx.waitUntil(promise) });
  },
} satisfies ExportedHandler<Env>;
