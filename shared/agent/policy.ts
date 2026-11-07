/**
 * Local/server policy intersection and exact action hashing (T31; docs/04_TRD.md ADR06,
 * docs/05_Schema.md device_policies/tasks.scope_json). Three layers must all allow an action:
 *   1. local ceiling   - what the companion offers (manifest tools and workspaces; the
 *                        companion additionally re-checks its private roots, T35);
 *   2. task scope      - the immutable snapshot taken when the task was created;
 *   3. server policy   - the owner's standing grants for the device.
 * Inside 1 and 2 but outside 3 an action needs an exact one-time owner approval. Outside 1
 * or 2 it is refused: widening needs a local change, a policy review and a new task.
 */
import type { DeviceManifest } from '../contracts/devices';
import { sha256Hex } from '../crypto';
import { AGENT_TOOL_IDS, type AgentToolId } from '../limits';
import { canonicalJson } from '../validation/devices';
import {
  isRecipeId,
  isWithinSubtree,
  isWorkspaceId,
  parsePublicUrl,
  parseRelativePath,
  type ToolAction,
} from './tools';

type Parsed<T> = { ok: true; value: T } | { ok: false };

export const PROVIDER_IDS = ['openrouter', 'gemini', 'groq'] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];
/** What a task may send to its model provider (besides the owner's command). */
export const DATA_CATEGORIES = ['file_names', 'file_text', 'web_text'] as const;
export type DataCategory = (typeof DATA_CATEGORIES)[number];

export const POLICY_LIMITS = { workspaces: 20, subtreesPerKind: 10, webOrigins: 20, recipes: 20 } as const;

export interface PolicyRules {
  schema_version: 1;
  workspaces: { id: string; read: string[]; write_new: string[] }[];
  web_origins: string[];
  recipes: { workspace_id: string; recipe_id: string }[];
  providers: ProviderId[];
  data_categories: DataCategory[];
}

export const EMPTY_POLICY: PolicyRules = {
  schema_version: 1,
  workspaces: [],
  web_origins: [],
  recipes: [],
  providers: [],
  data_categories: [],
};

export interface TaskScope {
  schema_version: 1;
  workspace_id: string;
  tools: AgentToolId[];
  providers: ProviderId[];
  data_categories: DataCategory[];
  web_origins: string[];
  /** T32: the reviewed data-policy version of each scoped provider when the task was created. */
  data_policy_versions: Partial<Record<ProviderId, string>>;
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => k in v);
const unique = <T>(xs: T[]) => new Set(xs).size === xs.length;

function parseEnumList<T extends string>(value: unknown, options: readonly T[]): T[] | null {
  if (!Array.isArray(value) || value.length > options.length) return null;
  if (!value.every((v) => (options as readonly unknown[]).includes(v)) || !unique(value)) return null;
  return [...(value as T[])].sort();
}

function parseSubtrees(value: unknown): string[] | null {
  if (!Array.isArray(value) || value.length > POLICY_LIMITS.subtreesPerKind) return null;
  const out: string[] = [];
  for (const v of value) {
    const p = parseRelativePath(v, true);
    if (!p.ok) return null;
    out.push(p.value);
  }
  return unique(out.map((x) => x.toLowerCase())) ? out : null;
}

/** Strict policy v1. The stored '{}' written at pairing (T30) reads as EMPTY_POLICY. */
export function parsePolicyRules(value: unknown): Parsed<PolicyRules> {
  if (isObject(value) && Object.keys(value).length === 0) return { ok: true, value: EMPTY_POLICY };
  if (
    !isObject(value) ||
    !exactKeys(value, [
      'schema_version',
      'workspaces',
      'web_origins',
      'recipes',
      'providers',
      'data_categories',
    ]) ||
    value.schema_version !== 1
  )
    return { ok: false };
  const { workspaces, web_origins, recipes } = value;
  if (!Array.isArray(workspaces) || workspaces.length > POLICY_LIMITS.workspaces) return { ok: false };
  const ws: PolicyRules['workspaces'] = [];
  for (const w of workspaces) {
    if (!isObject(w) || !exactKeys(w, ['id', 'read', 'write_new']) || !isWorkspaceId(w.id))
      return { ok: false };
    const read = parseSubtrees(w.read);
    const write = parseSubtrees(w.write_new);
    if (!read || !write || ws.some((x) => x.id === w.id)) return { ok: false };
    ws.push({ id: w.id, read, write_new: write });
  }
  if (!Array.isArray(web_origins) || web_origins.length > POLICY_LIMITS.webOrigins) return { ok: false };
  const origins: string[] = [];
  for (const o of web_origins) {
    const u = parsePublicUrl(typeof o === 'string' ? `${o}/` : o);
    if (!u.ok || u.value.origin !== o) return { ok: false }; // exact origins only, no paths
    origins.push(u.value.origin);
  }
  if (!unique(origins)) return { ok: false };
  if (!Array.isArray(recipes) || recipes.length > POLICY_LIMITS.recipes) return { ok: false };
  const rs: PolicyRules['recipes'] = [];
  for (const r of recipes) {
    if (!isObject(r) || !exactKeys(r, ['workspace_id', 'recipe_id'])) return { ok: false };
    if (!isWorkspaceId(r.workspace_id) || !isRecipeId(r.recipe_id)) return { ok: false };
    if (rs.some((x) => x.workspace_id === r.workspace_id && x.recipe_id === r.recipe_id))
      return { ok: false };
    rs.push({ workspace_id: r.workspace_id, recipe_id: r.recipe_id });
  }
  const providers = parseEnumList(value.providers, PROVIDER_IDS);
  const categories = parseEnumList(value.data_categories, DATA_CATEGORIES);
  if (!providers || !categories) return { ok: false };
  return {
    ok: true,
    value: {
      schema_version: 1,
      workspaces: ws,
      web_origins: origins,
      recipes: rs,
      providers,
      data_categories: categories,
    },
  };
}

/** The server can only narrow: every grant must be offered by the companion's manifest. */
export function exceedsLocalCeiling(policy: PolicyRules, manifest: DeviceManifest): boolean {
  const tools = new Set(manifest.tools.map((t) => t.id));
  const workspaces = new Set(manifest.workspaces.map((w) => w.id));
  if (policy.workspaces.some((w) => !workspaces.has(w.id))) return true;
  if (
    policy.workspaces.some((w) => w.read.length > 0) &&
    !tools.has('files.read_text') &&
    !tools.has('files.list')
  )
    return true;
  if (policy.workspaces.some((w) => w.write_new.length > 0) && !tools.has('files.write_new')) return true;
  if (policy.web_origins.length > 0 && !tools.has('web.read_public')) return true;
  if (policy.recipes.length > 0 && !tools.has('project.run_recipe')) return true;
  return policy.recipes.some((r) => !workspaces.has(r.workspace_id));
}

/** Drops every grant a new (narrower) manifest no longer offers. Never adds anything. */
export function narrowPolicyToManifest(policy: PolicyRules, manifest: DeviceManifest): PolicyRules {
  const tools = new Set(manifest.tools.map((t) => t.id));
  const workspaces = new Set(manifest.workspaces.map((w) => w.id));
  const canRead = tools.has('files.read_text') || tools.has('files.list');
  return {
    ...policy,
    workspaces: policy.workspaces
      .filter((w) => workspaces.has(w.id))
      .map((w) => ({
        id: w.id,
        read: canRead ? w.read : [],
        write_new: tools.has('files.write_new') ? w.write_new : [],
      })),
    web_origins: tools.has('web.read_public') ? policy.web_origins : [],
    recipes: tools.has('project.run_recipe')
      ? policy.recipes.filter((r) => workspaces.has(r.workspace_id))
      : [],
  };
}

export type ScopeResult = { ok: true; scope: TaskScope } | { ok: false; reason: 'workspace' | 'provider' };

/**
 * Task scope snapshot at creation: one workspace offered locally and granted by policy, one
 * provider in the policy's provider set, the policy's data categories and web origins, and
 * the tools the manifest offers. Later policy changes never widen an existing task.
 */
export function buildTaskScope(
  policy: PolicyRules,
  manifest: DeviceManifest,
  request: { workspace_id: string; provider_id: ProviderId; data_policy_version: string },
): ScopeResult {
  const offered = manifest.workspaces.some((w) => w.id === request.workspace_id);
  const granted = policy.workspaces.some((w) => w.id === request.workspace_id);
  if (!offered || !granted) return { ok: false, reason: 'workspace' };
  if (!policy.providers.includes(request.provider_id)) return { ok: false, reason: 'provider' };
  const tools = AGENT_TOOL_IDS.filter((id) => manifest.tools.some((t) => t.id === id));
  return {
    ok: true,
    scope: {
      schema_version: 1,
      workspace_id: request.workspace_id,
      tools: [...tools],
      providers: [request.provider_id],
      data_categories: [...policy.data_categories],
      web_origins: [...policy.web_origins],
      data_policy_versions: { [request.provider_id]: request.data_policy_version },
    },
  };
}

export function parseTaskScope(value: unknown): Parsed<TaskScope> {
  if (
    !isObject(value) ||
    !exactKeys(value, [
      'schema_version',
      'workspace_id',
      'tools',
      'providers',
      'data_categories',
      'web_origins',
      'data_policy_versions',
    ]) ||
    value.schema_version !== 1 ||
    !isWorkspaceId(value.workspace_id) ||
    !Array.isArray(value.web_origins) ||
    !value.web_origins.every((o) => typeof o === 'string' && parsePublicUrl(`${o}/`).ok)
  )
    return { ok: false };
  const tools = parseEnumList(value.tools, AGENT_TOOL_IDS);
  const providers = parseEnumList(value.providers, PROVIDER_IDS);
  const categories = parseEnumList(value.data_categories, DATA_CATEGORIES);
  if (!tools || !providers || !categories) return { ok: false };
  const versions = value.data_policy_versions;
  if (
    !isObject(versions) ||
    !Object.entries(versions).every(
      ([k, v]) =>
        (providers as string[]).includes(k) && typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v),
    )
  )
    return { ok: false };
  return {
    ok: true,
    value: {
      schema_version: 1,
      workspace_id: value.workspace_id,
      tools,
      providers,
      data_categories: categories,
      web_origins: value.web_origins as string[],
      data_policy_versions: versions as Partial<Record<ProviderId, string>>,
    },
  };
}

export type Decision =
  | { decision: 'allowed' }
  | { decision: 'approval_required' }
  | { decision: 'denied'; reason: 'unsupported_tool' | 'outside_scope' };

const CATEGORY_FOR: Partial<Record<AgentToolId, DataCategory>> = {
  'files.list': 'file_names',
  'files.read_text': 'file_text',
  'web.read_public': 'web_text',
};

/** Intersection of local ceiling, task scope and standing policy for one validated action. */
export function evaluateAction(
  action: ToolAction,
  ctx: { manifest: DeviceManifest; scope: TaskScope; policy: PolicyRules },
): Decision {
  const { manifest, scope, policy } = ctx;
  if (!manifest.tools.some((t) => t.id === action.tool_id))
    return { decision: 'denied', reason: 'unsupported_tool' };
  if (!scope.tools.includes(action.tool_id)) return { decision: 'denied', reason: 'outside_scope' };
  const category = CATEGORY_FOR[action.tool_id];
  if (category && !scope.data_categories.includes(category))
    return { decision: 'denied', reason: 'outside_scope' };

  if (action.tool_id === 'web.read_public') {
    const origin = new URL(action.args.url).origin;
    if (!scope.web_origins.includes(origin)) return { decision: 'denied', reason: 'outside_scope' };
    return policy.web_origins.includes(origin) ? { decision: 'allowed' } : { decision: 'approval_required' };
  }

  const ws = action.args.workspace_id;
  if (ws !== scope.workspace_id || !manifest.workspaces.some((w) => w.id === ws))
    return { decision: 'denied', reason: 'outside_scope' };
  const grant = policy.workspaces.find((w) => w.id === ws);
  let standing = false;
  switch (action.tool_id) {
    case 'files.list':
    case 'files.read_text':
      standing = grant?.read.some((s) => isWithinSubtree(action.args.path, s)) ?? false;
      break;
    case 'files.write_new':
      standing = grant?.write_new.some((s) => isWithinSubtree(action.args.path, s)) ?? false;
      break;
    case 'project.run_recipe':
      standing = policy.recipes.some((r) => r.workspace_id === ws && r.recipe_id === action.args.recipe_id);
      break;
  }
  return standing ? { decision: 'allowed' } : { decision: 'approval_required' };
}

/**
 * SHA-256 over the canonical action bound to task, plan revision, device and policy revision.
 * Any change to an argument, the plan, the device or the policy yields a different hash, so
 * an approval or permit for one never releases another.
 */
export async function actionHash(input: {
  taskId: string;
  planRevision: number;
  deviceId: string;
  policyRevision: number;
  action: ToolAction;
}): Promise<string> {
  return sha256Hex(
    canonicalJson({
      v: 1,
      task_id: input.taskId,
      plan_revision: input.planRevision,
      device_id: input.deviceId,
      policy_revision: input.policyRevision,
      tool_id: input.action.tool_id,
      args: input.action.args,
    }),
  );
}
