import { getTaskReport, getTaskReportExport } from './agentReports';
import type { Env } from '../env';
import type { Fetcher, ModelRegistry } from '../services/providers/openrouter';
import { ApiError } from '../errors';
import type { Role } from '../repositories/users';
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
import { getMe, getMyPhoto, patchMe, putMyPhoto, removeMyPhoto } from './me';
import { getMembers, patchMember, postMember, removeMember } from './members';
import { getAccountSettings, patchAccountSettings } from './account';
import { getDevicePolicy, patchDevicePolicy, postAcceptManifest, postApproval } from './agentPolicy';
import {
  getTask,
  getTaskEvents,
  getTasks,
  postTask,
  postTaskCancel,
  postTaskInput,
  postTaskResume,
  removeTask,
} from './tasks';
import { getDevices, getPairing, postPairingConfirm, postPairingReject, removeDevice } from './pairing';
import { getChildren, patchChild } from './children';
import { getKnowledge, patchKnowledge, postKnowledge, removeKnowledge } from './knowledge';
import { getMemories, patchMemory, postMemory, putMemoryProfile, removeMemory } from './memories';
import { getModels } from './models';
import { patchSettings, readSettings } from './settings';
import { getTurn, postCancel, postTurn } from './turns';
import { getUsage } from './usage';
import { postDecisionPreview } from './decisions';
import {
  getDecisionMemory,
  postDecisionMemory,
  patchDecisionMemory,
  removeDecisionMemory,
} from './decisionMemory';
import { getCommandCenter } from './commandCenter';
import { postTallyReconcile } from './office';
import { postCascadePreview } from './cascade';
import { getJarvisDailyBrief } from './jarvis';
import { postEconomicsSimulate } from './economics';
import { getRsiStudio, postRsiEvaluate } from './rsi';

export interface RouteContext {
  request: Request;
  env: Env;
  /** The signed-in person's ID ("owning user"; ADR11 keeps the owner_id column names). */
  ownerId: string;
  role: Role;
  displayName: string;
  /** Member's daily share of the free pool; ignored for the owner. */
  dailyFreeLimit: number;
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
  /** ADR11: members get 403 FORBIDDEN (admin, and later devices/Agent/Team until T94). */
  ownerOnly: boolean;
}

/**
 * Human routes for the owner and invited members. Every repository call is scoped
 * to ctx.ownerId (the signed-in person), so another person's IDs read as 404.
 * Unknown path or method -> JSON NOT_FOUND (never HTML).
 */
const OWNER_ONLY_PREFIXES = ['/api/v1/admin/', '/api/v1/devices', '/api/v1/pairing/', '/api/v1/tasks'];

const ROUTES: Route[] = [
  { path: '/api/v1/me', methods: { GET: getMe, PATCH: patchMe } },
  { path: '/api/v1/me/photo', methods: { GET: getMyPhoto, PUT: putMyPhoto, DELETE: removeMyPhoto } },
  { path: '/api/v1/models', methods: { GET: getModels } },
  { path: '/api/v1/usage', methods: { GET: getUsage } },
  { path: '/api/v1/export', methods: { GET: getExport } },
  { path: '/api/v1/import', methods: { POST: postImport } },
  { path: '/api/v1/settings', methods: { GET: readSettings, PATCH: patchSettings } },
  { path: '/api/v1/memories', methods: { GET: getMemories, POST: postMemory } },
  // Static segment before the :id pattern (first match wins).
  { path: '/api/v1/memories/profile', methods: { PUT: putMemoryProfile } },
  { path: '/api/v1/knowledge', methods: { GET: getKnowledge, POST: postKnowledge } },
  { path: '/api/v1/knowledge/:id', methods: { PATCH: patchKnowledge, DELETE: removeKnowledge } },
  { path: '/api/v1/memories/:id', methods: { PATCH: patchMemory, DELETE: removeMemory } },
  // Owner-only admin (ADR10, ADR11): every /api/v1/admin/ route rejects members.
  {
    path: '/api/v1/admin/account-settings',
    methods: { GET: getAccountSettings, PATCH: patchAccountSettings },
  },
  // T152: the owner's site bots: switch, daily limit and today's count.
  { path: '/api/v1/admin/decision-preview', methods: { POST: postDecisionPreview } },
  { path: '/api/v1/admin/decision-memory', methods: { GET: getDecisionMemory, POST: postDecisionMemory } },
  {
    path: '/api/v1/admin/decision-memory/:id',
    methods: { PATCH: patchDecisionMemory, DELETE: removeDecisionMemory },
  },
  // T168: owner-only read-only ASI Command Center telemetry & L0 RSI synthesis.
  { path: '/api/v1/admin/command-center', methods: { GET: getCommandCenter } },
  // T169: owner-only read-only Tally XML + Cash Book CSV reconciler & BOM wastage audit.
  { path: '/api/v1/admin/office/tally-reconcile', methods: { POST: postTallyReconcile } },
  // T170: owner-only dry-run L0-L4 cascade plan preview.
  { path: '/api/v1/admin/cascade-preview', methods: { POST: postCascadePreview } },
  // T171: owner-only Asia/Dhaka Personal Jarvis daily brief.
  { path: '/api/v1/admin/jarvis/daily-brief', methods: { GET: getJarvisDailyBrief } },
  // T172: owner-only Business OS exact integer-paisa economics simulator.
  { path: '/api/v1/admin/business/economics-simulate', methods: { POST: postEconomicsSimulate } },
  // T173: owner-only proposal-only Governed RSI Evolution Studio.
  { path: '/api/v1/admin/rsi/studio', methods: { GET: getRsiStudio } },
  { path: '/api/v1/admin/rsi/evaluate', methods: { POST: postRsiEvaluate } },
  { path: '/api/v1/admin/children', methods: { GET: getChildren } },
  { path: '/api/v1/admin/children/:id', methods: { PATCH: patchChild } },
  { path: '/api/v1/admin/members', methods: { GET: getMembers, POST: postMember } },
  { path: '/api/v1/admin/members/:id', methods: { PATCH: patchMember, DELETE: removeMember } },
  { path: '/api/v1/admin/provider-keys', methods: { GET: getProviderKeys } },
  { path: '/api/v1/admin/paid-policy', methods: { GET: getPaidPolicy, PATCH: patchPaidPolicy } },
  { path: '/api/v1/admin/paid-models', methods: { GET: getPaidModels } },
  { path: '/api/v1/admin/provider-keys/:provider/refresh', methods: { POST: refreshProviderKey } },
  {
    path: '/api/v1/admin/provider-keys/:provider',
    methods: { PUT: putProviderKey, DELETE: removeProviderKey },
  },
  // Devices and pairing confirmation (T30): owner-only until member Agent (T94).
  { path: '/api/v1/devices', methods: { GET: getDevices } },
  { path: '/api/v1/devices/:id', methods: { DELETE: removeDevice } },
  // T31: standing policy (narrowing only), manifest review and exact action approvals.
  { path: '/api/v1/devices/:id/policy', methods: { GET: getDevicePolicy, PATCH: patchDevicePolicy } },
  { path: '/api/v1/devices/:id/manifest/accept', methods: { POST: postAcceptManifest } },
  { path: '/api/v1/tasks/:id/approvals', methods: { POST: postApproval } },
  // T33: durable tasks (owner-only until T94).
  { path: '/api/v1/tasks', methods: { GET: getTasks, POST: postTask } },
  { path: '/api/v1/tasks/:id', methods: { GET: getTask, DELETE: removeTask } },
  { path: '/api/v1/tasks/:id/events', methods: { GET: getTaskEvents } },
  // T40: evidence-based report and its download.
  { path: '/api/v1/tasks/:id/report', methods: { GET: getTaskReport } },
  { path: '/api/v1/tasks/:id/export-report', methods: { GET: getTaskReportExport } },
  { path: '/api/v1/tasks/:id/cancel', methods: { POST: postTaskCancel } },
  { path: '/api/v1/tasks/:id/resume', methods: { POST: postTaskResume } },
  { path: '/api/v1/tasks/:id/input', methods: { POST: postTaskInput } },
  { path: '/api/v1/pairing/:id', methods: { GET: getPairing } },
  { path: '/api/v1/pairing/:id/confirm', methods: { POST: postPairingConfirm } },
  { path: '/api/v1/pairing/:id/reject', methods: { POST: postPairingReject } },
  { path: '/api/v1/conversations', methods: { GET: getConversations, POST: postConversation } },
  {
    path: '/api/v1/conversations/:id',
    methods: { GET: getConversation, PATCH: patchConversation, DELETE: removeConversation },
  },
  { path: '/api/v1/conversations/:id/turns', methods: { POST: postTurn } },
  { path: '/api/v1/turns/:id', methods: { GET: getTurn } },
  { path: '/api/v1/turns/:id/cancel', methods: { POST: postCancel } },
].map(({ path, methods }) => ({
  segments: path.split('/'),
  methods,
  ownerOnly: OWNER_ONLY_PREFIXES.some((prefix) => path.startsWith(prefix)),
}));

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

/** Dispatches an already Access-authenticated, resolved person's request. */
export async function routeOwnerRequest(ctx: Omit<RouteContext, 'params'>): Promise<Response> {
  const segments = new URL(ctx.request.url).pathname.split('/');
  for (const route of ROUTES) {
    const params = match(route, segments);
    if (!params) continue;
    const handler = route.methods[ctx.request.method];
    if (!handler) break;
    assertSameOrigin(ctx.request, ctx.env);
    if (route.ownerOnly && ctx.role !== 'owner') throw new ApiError('FORBIDDEN');
    return handler({ ...ctx, params });
  }
  throw new ApiError('NOT_FOUND');
}
