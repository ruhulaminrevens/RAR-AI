import { accessConfig, authenticateOwner, remoteKeyResolver, type AuthDeps } from './auth/access';
import type { Env } from './env';
import { errorResponse } from './errors';
import { withSecurityHeaders } from './http';

export interface RequestContext {
  requestId: string;
  ownerId: string;
}

/**
 * Same-origin Worker. Every /api request is authenticated before routing, so
 * unauthenticated callers cannot enumerate routes and asset routing or the SPA
 * fallback can never serve /api. Pairing start/exchange (T30) will be the only
 * explicitly rate-limited unauthenticated exceptions.
 */
export async function handleRequest(request: Request, env: Env, deps: AuthDeps): Promise<Response> {
  const requestId = crypto.randomUUID();
  const url = new URL(request.url);

  if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
    const auth = await authenticateOwner(request, env, deps);
    if (!auth.ok) {
      return withSecurityHeaders(errorResponse(auth.code, requestId), requestId, true);
    }
    // Route handlers are added by later tasks (T06 /me and settings, T07+ conversations).
    return withSecurityHeaders(errorResponse('NOT_FOUND', requestId), requestId, true);
  }

  const asset = await env.ASSETS.fetch(request);
  return withSecurityHeaders(asset, requestId, false);
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const config = accessConfig(env);
    // Misconfigured identity settings fail closed inside authenticateOwner.
    const getKey = config
      ? remoteKeyResolver(config.teamDomain)
      : () => Promise.reject(new Error('Access is not configured'));
    return handleRequest(request, env, { getKey });
  },
} satisfies ExportedHandler<Env>;
