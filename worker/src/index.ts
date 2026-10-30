import type { Env } from './env';
import { errorResponse } from './errors';
import { withSecurityHeaders } from './http';

/**
 * Single same-origin Worker: /api/* is handled here (never by asset routing or
 * the SPA fallback); everything else is served from versioned static assets.
 * Route handlers are added by later tasks (T04 auth, T06 /me and settings...).
 */
export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const requestId = crypto.randomUUID();
    const url = new URL(request.url);

    if (url.pathname === '/api' || url.pathname.startsWith('/api/')) {
      // Unknown API paths always return a JSON 404, never HTML.
      return withSecurityHeaders(errorResponse('NOT_FOUND', requestId), requestId, true);
    }

    const asset = await env.ASSETS.fetch(request);
    return withSecurityHeaders(asset, requestId, false);
  },
} satisfies ExportedHandler<Env>;
