/**
 * The companion's workspace manifest v1 (T30 contract, T35–T37 tools): what this computer
 * offers, never where it lives. A tool appears only when its implementation exists and is
 * enabled; each carries the SHA-256 of its versioned argument schema so a changed tool shows
 * up as a manifest change the owner must review (T31).
 */
import { createHash } from 'node:crypto';
import type { DeviceManifest } from '../../shared/contracts/devices';
import type { AgentToolId } from '../../shared/limits';
import { canonicalJson, parseManifest } from '../../shared/validation/devices';
import type { RecipeCapability } from './tools/recipe';
import type { Workspace } from './fsguard';

export const COMPANION_VERSION = '0.1.0';

/** Versioned argument schema descriptors (the validators live in shared/agent/tools.ts). */
const TOOL_SCHEMAS: Record<AgentToolId, object> = {
  'files.list': { v: 1, args: ['workspace_id', 'path'], max_entries: 200 },
  'files.read_text': { v: 1, args: ['workspace_id', 'path'], max_bytes: 262144 },
  'files.write_new': {
    v: 1,
    args: ['workspace_id', 'path', 'content_sha256', 'content_bytes'],
    max_bytes: 262144,
    overwrite: false,
  },
  'web.read_public': { v: 1, args: ['url'], max_bytes: 1048576, browser: false, max_pages: 5 },
  'project.run_recipe': { v: 1, args: ['workspace_id', 'recipe_id'] },
};

export function toolSchemaHash(id: AgentToolId): string {
  return createHash('sha256')
    .update(canonicalJson({ id, ...TOOL_SCHEMAS[id] }))
    .digest('hex');
}

export function buildManifest(input: {
  workspaces: Workspace[];
  webEnabled: boolean;
  recipes: RecipeCapability;
}): DeviceManifest {
  const tools: AgentToolId[] = ['files.list', 'files.read_text', 'files.write_new'];
  if (input.webEnabled) tools.push('web.read_public');
  if (input.recipes.enabled) tools.push('project.run_recipe'); // never in v1: RecipeCapability.enabled is false
  const manifest = {
    schema_version: 1,
    companion_version: COMPANION_VERSION,
    workspaces: input.workspaces.map((w) => ({ id: w.id, label: w.label })),
    tools: tools.map((id) => ({ id, schema_hash: toolSchemaHash(id) })),
  };
  const parsed = parseManifest(manifest);
  if (!parsed.ok) throw new Error('manifest: invalid workspace id or label');
  return parsed.value;
}
