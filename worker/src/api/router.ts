import type { Env } from '../env';
import type { Fetcher, ModelRegistry } from '../services/providers/openrouter';
import { ApiError } from '../errors';
import {
  getPaidModels,
  getPaidPolicy,
  getProviderKeys,
  patchPaidPolicy,
  putProviderKey,
  refreshProviderKey,
  removeProviderKey,
} from './admin';
import { getExport, postImport } from './backup';
import {
  getConversation,
  getConversations,
  patchConversation,
  postConversation,
  removeConversation,
} from './conversations';
import { assertSameOrigin } from './guards';
import { getMe } from './me';
import { getMemories, patchMemory, postMemory, putMemoryProfile, removeMemory } from './memories';
import { getModels } from './models';
import { patchSettings, readSettings } from './settings';
import { getTurn, postCancel, postTurn } from './turns';
import { getUsage } from './usage';

export interface RouteContext {
  request: Request;
  env: Env;
  ownerId: string;
  requestId: string;
  now: () => number;
  /** Isolate-scoped free-model registry (fetch injected for tests). */
  registry: ModelRegistry;
  /** Upstream provider fetch (mocked in tests). */
  upstream: Fetcher;
  /** Keeps background work (generation finalization) alive after the response. */
  waitUntil: (promise: Promise<unknown>) => void;
  /** Path parameters from `:name` segments; values are raw and validated by handlers. */
  params: Record<string, string>;
}

export type RouteHandler = (ctx: RouteContext) => Response | Promise<Response>;

interface Route {
  segments: string[];
  methods: Partial<Record<string, RouteHandler>>;
}

/** Human owner routes. Unknown path or method -> JSON NOT_FOUND (never HTML). */
const ROUTES: Route[] = [
  { path: '/api/v1/me', methods: { GET: getMe } },
  { path: '/api/v1/models', methods: { GET: getModels } },
  { path: '/api/v1/usage', methods: { GET: getUsage } },
  { path: '/api/v1/export', methods: { GET: getExport } },
  { path: '/api/v1/import', methods: { POST: postImport } },
  { path: '/api/v1/settings', methods: { GET: readSettings, PATCH: patchSettings } },
  { path: '/api/v1/memories', methods: { GET: getMemories, POST: postMemory } },
  // Static segment before the :id pattern (first match wins).
  { path: '/api/v1/memories/profile', methods: { PUT: putMemoryProfile } },
  { path: '/api/v1/memories/:id', methods: { PATCH: patchMemory, DELETE: removeMemory } },
  // Owner-only admin (ADR10). Every route is owner-only today; T89 adds the role check for members.
  { path: '/api/v1/admin/provider-keys', methods: { GET: getProviderKeys } },
  { path: '/api/v1/admin/paid-policy', methods: { GET: getPaidPolicy, PATCH: patchPaidPolicy } },
  { path: '/api/v1/admin/paid-models', methods: { GET: getPaidModels } },
  { path: '/api/v1/admin/provider-keys/:provider/refresh', methods: { POST: refreshProviderKey } },
  {
    path: '/api/v1/admin/provider-keys/:provider',
    methods: { PUT: putProviderKey, DELETE: removeProviderKey },
  },
  { path: '/api/v1/conversations', methods: { GET: getConversations, POST: postConversation } },
  {
    path: '/api/v1/conversations/:id',
    methods: { GET: getConversation, PATCH: patchConversation, DELETE: removeConversation },
  },
  { path: '/api/v1/conversations/:id/turns', methods: { POST: postTurn } },
  { path: '/api/v1/turns/:id', methods: { GET: getTurn } },
  { path: '/api/v1/turns/:id/cancel', methods: { POST: postCancel } },
].map(({ path, methods }) => ({ segments: path.split('/'), methods }));

function match(route: Route, segments: string[]): Record<string, string> | null {
  if (route.segments.length !== segments.length) return null;
  const params: Record<string, string> = {};
  for (let i = 0; i < segments.length; i += 1) {
    const pattern = route.segments[i] ?? '';
    const actual = segments[i] ?? '';
    if (pattern.startsWith(':')) {
      if (actual === '') return null;
      params[pattern.slice(1)] = actual;
    } else if (pattern !== actual) {
      return null;
    }
  }
  return params;
}

/** Dispatches an already Access-authenticated owner request. */
export async function routeOwnerRequest(ctx: Omit<RouteContext, 'params'>): Promise<Response> {
  const segments = new URL(ctx.request.url).pathname.split('/');
  for (const route of ROUTES) {
    const params = match(route, segments);
    if (!params) continue;
    const handler = route.methods[ctx.request.method];
    if (!handler) break;
    assertSameOrigin(ctx.request, ctx.env);
    return handler({ ...ctx, params });
  }
  throw new ApiError('NOT_FOUND');
}
