import type { Env } from '../env';
import { ApiError } from '../errors';
import { assertSameOrigin } from './guards';
import { getMe } from './me';
import { patchSettings, readSettings } from './settings';

export interface RouteContext {
  request: Request;
  env: Env;
  ownerId: string;
  requestId: string;
  now: () => number;
}

export type RouteHandler = (ctx: RouteContext) => Response | Promise<Response>;

/** Exact-match human owner routes. Unknown path or method -> JSON NOT_FOUND (never HTML). */
const ROUTES: Record<string, Partial<Record<string, RouteHandler>>> = {
  '/api/v1/me': { GET: getMe },
  '/api/v1/settings': { GET: readSettings, PATCH: patchSettings },
};

/** Dispatches an already Access-authenticated owner request. */
export async function routeOwnerRequest(ctx: RouteContext): Promise<Response> {
  const pathname = new URL(ctx.request.url).pathname;
  const handler = ROUTES[pathname]?.[ctx.request.method];
  if (!handler) throw new ApiError('NOT_FOUND');
  assertSameOrigin(ctx.request, ctx.env);
  return handler(ctx);
}
