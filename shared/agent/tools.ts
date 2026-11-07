/**
 * Typed tool registry v1 (T31; docs/04_TRD.md ADR06). Pure argument validators shared by the
 * Worker (plan and permit checks) and the companion (local re-check before execution). They
 * check shape and syntax only; real root confinement on disk is the companion's
 * filesystem guard (G6, T35) using the T28 rules.
 */
import { AGENT_TOOL_IDS, type AgentToolId } from '../limits';
import { nfc } from '../validation/normalize';

type Parsed<T> = { ok: true; value: T } | { ok: false };

export const TOOL_LIMITS = {
  relativePathMaxChars: 260,
  segmentMaxChars: 255,
  writeMaxBytes: 256 * 1024,
  urlMaxChars: 2048,
} as const;

export interface FilesListArgs {
  workspace_id: string;
  /** Relative directory; '' is the workspace root. */
  path: string;
}
export interface FilesReadTextArgs {
  workspace_id: string;
  path: string;
}
/**
 * The action binds the exact content by hash and size; the content itself is delivered to
 * the companion with the step (T35/T38) and re-hashed before the exclusive create.
 */
export interface FilesWriteNewArgs {
  workspace_id: string;
  path: string;
  content_sha256: string;
  content_bytes: number;
}
export interface WebReadPublicArgs {
  url: string;
}
export interface ProjectRunRecipeArgs {
  workspace_id: string;
  recipe_id: string;
}

export type ToolArgs = {
  'files.list': FilesListArgs;
  'files.read_text': FilesReadTextArgs;
  'files.write_new': FilesWriteNewArgs;
  'web.read_public': WebReadPublicArgs;
  'project.run_recipe': ProjectRunRecipeArgs;
};

export type ToolAction = { [K in AgentToolId]: { tool_id: K; args: ToolArgs[K] } }[AgentToolId];

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const exactKeys = (v: Record<string, unknown>, keys: readonly string[]) =>
  Object.keys(v).length === keys.length && keys.every((k) => k in v);

const WORKSPACE_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,119}$/;
const RECIPE_ID = /^[a-z0-9][a-z0-9._-]{0,59}$/;
const HEX64 = /^[0-9a-f]{64}$/;
// Windows device names, with or without an extension (T28: CON.txt is accepted by Windows).
const RESERVED = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³])(\..*)?$/i;

export const isWorkspaceId = (v: unknown): v is string => typeof v === 'string' && WORKSPACE_ID.test(v);
export const isRecipeId = (v: unknown): v is string => typeof v === 'string' && RECIPE_ID.test(v);

/**
 * Relative path inside a workspace, '/'-separated. Refused: absolute or drive paths, UNC,
 * backslashes, '.' or '..' segments, empty segments, ':' anywhere (drive letters and NTFS
 * alternate data streams), reserved device names, a trailing dot or space, control
 * characters, and anything over 260 characters. `allowRoot` accepts '' for the root.
 */
export function parseRelativePath(value: unknown, allowRoot = false): Parsed<string> {
  if (typeof value !== 'string') return { ok: false };
  const path = nfc(value);
  if (path === '') return allowRoot ? { ok: true, value: '' } : { ok: false };
  if ([...path].length > TOOL_LIMITS.relativePathMaxChars) return { ok: false };
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f\\:*?"<>|]/.test(path) || path.startsWith('/') || path.endsWith('/'))
    return { ok: false };
  for (const segment of path.split('/')) {
    if (segment === '' || segment === '.' || segment === '..') return { ok: false };
    if ([...segment].length > TOOL_LIMITS.segmentMaxChars) return { ok: false };
    if (/[. ]$/.test(segment) || segment.startsWith(' ') || RESERVED.test(segment)) return { ok: false };
  }
  return { ok: true, value: path };
}

/** True when `path` is `subtree` itself or inside it ('' = whole workspace). */
export function isWithinSubtree(path: string, subtree: string): boolean {
  if (subtree === '') return true;
  const a = path.toLowerCase();
  const b = subtree.toLowerCase(); // Windows lookups are case-insensitive (T28)
  return a === b || a.startsWith(`${b}/`);
}

/**
 * Public HTTPS URL, syntax only: no credentials, no fragment, a DNS host name (no IP literal,
 * no localhost/.local/.internal names). Resolution-time checks against private, link-local
 * and metadata addresses and redirects belong to the web tool (T36).
 */
export function parsePublicUrl(value: unknown): Parsed<{ url: string; origin: string }> {
  if (typeof value !== 'string' || value.length > TOOL_LIMITS.urlMaxChars) return { ok: false };
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return { ok: false };
  }
  const host = url.hostname.toLowerCase();
  if (url.protocol !== 'https:' || url.username || url.password || url.hash) return { ok: false };
  if (!host.includes('.') || /^[0-9.]+$/.test(host) || host.startsWith('[')) return { ok: false };
  if (/(^|\.)(localhost|local|internal|localdomain|home\.arpa)$/.test(host)) return { ok: false };
  // The normalized form is what is stored, hashed and fetched: it must fit too (T40).
  if (url.href.length > TOOL_LIMITS.urlMaxChars) return { ok: false };
  return { ok: true, value: { url: url.href, origin: url.origin } };
}

/** Validates and canonicalizes one proposed action. Unknown tools and extra keys are refused. */
export function parseToolAction(toolId: unknown, args: unknown): Parsed<ToolAction> {
  if (!(AGENT_TOOL_IDS as readonly unknown[]).includes(toolId) || !isObject(args)) return { ok: false };
  switch (toolId as AgentToolId) {
    case 'files.list':
    case 'files.read_text': {
      if (!exactKeys(args, ['workspace_id', 'path']) || !isWorkspaceId(args.workspace_id))
        return { ok: false };
      const path = parseRelativePath(args.path, toolId === 'files.list');
      if (!path.ok) return { ok: false };
      return {
        ok: true,
        value: {
          tool_id: toolId as 'files.list',
          args: { workspace_id: args.workspace_id, path: path.value },
        },
      };
    }
    case 'files.write_new': {
      if (!exactKeys(args, ['workspace_id', 'path', 'content_sha256', 'content_bytes'])) return { ok: false };
      const path = parseRelativePath(args.path);
      const bytes = args.content_bytes;
      if (
        !isWorkspaceId(args.workspace_id) ||
        !path.ok ||
        typeof args.content_sha256 !== 'string' ||
        !HEX64.test(args.content_sha256) ||
        typeof bytes !== 'number' ||
        !Number.isSafeInteger(bytes) ||
        bytes < 0 ||
        bytes > TOOL_LIMITS.writeMaxBytes
      )
        return { ok: false };
      return {
        ok: true,
        value: {
          tool_id: 'files.write_new',
          args: {
            workspace_id: args.workspace_id,
            path: path.value,
            content_sha256: args.content_sha256,
            content_bytes: bytes,
          },
        },
      };
    }
    case 'web.read_public': {
      if (!exactKeys(args, ['url'])) return { ok: false };
      const url = parsePublicUrl(args.url);
      if (!url.ok) return { ok: false };
      return { ok: true, value: { tool_id: 'web.read_public', args: { url: url.value.url } } };
    }
    case 'project.run_recipe': {
      if (
        !exactKeys(args, ['workspace_id', 'recipe_id']) ||
        !isWorkspaceId(args.workspace_id) ||
        !isRecipeId(args.recipe_id)
      )
        return { ok: false };
      return {
        ok: true,
        value: {
          tool_id: 'project.run_recipe',
          args: { workspace_id: args.workspace_id, recipe_id: args.recipe_id },
        },
      };
    }
  }
}

/** The workspace an action touches, or null for web reads. */
export function actionWorkspace(action: ToolAction): string | null {
  return 'workspace_id' in action.args ? action.args.workspace_id : null;
}
