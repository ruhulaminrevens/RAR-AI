/**
 * T37 — the optional recipe capability stays disabled without verified isolation (Node).
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { buildManifest, toolSchemaHash } from '../../companion/src/manifest';
import {
  CAPABILITY_UNAVAILABLE,
  CapabilityUnavailable,
  recipeCapability,
  runRecipe,
} from '../../companion/src/tools/recipe';
import { buildTaskScope, evaluateAction, type PolicyRules } from '../../shared/agent/policy';
import { parseToolAction } from '../../shared/agent/tools';

const WS = [{ id: 'ws-accounts', label: 'হিসাব', root: 'C:/Users/owner/Documents/hisab' }];

describe('recipe gate', () => {
  it('is disabled whatever the computer has installed', () => {
    expect(recipeCapability({ windowsSandboxPresent: false })).toEqual({
      enabled: false,
      reason: 'no_verified_isolation',
      windowsSandboxPresent: false,
    });
    expect(recipeCapability({ windowsSandboxPresent: true }).enabled).toBe(false);
  });

  it('refuses to run with CAPABILITY_UNAVAILABLE', () => {
    expect(() => runRecipe('ws-accounts', 'build')).toThrow(CapabilityUnavailable);
    try {
      runRecipe('ws-accounts', 'build');
    } catch (e) {
      expect((e as CapabilityUnavailable).code).toBe(CAPABILITY_UNAVAILABLE);
    }
  });

  it('has no process, shell or code-evaluation path in the module', () => {
    const src = readFileSync(new URL('../../companion/src/tools/recipe.ts', import.meta.url), 'utf8');
    expect(src).not.toMatch(/child_process|spawn|exec\(|execFile|new Function|eval\(|vm\./);
  });
});

describe('manifest never offers recipes, so the server can never plan or permit one', () => {
  it('lists files tools, web only when enabled, never project.run_recipe', () => {
    const recipes = recipeCapability({ windowsSandboxPresent: true });
    const m = buildManifest({ workspaces: WS, webEnabled: false, recipes });
    expect(m.tools.map((t) => t.id)).toEqual(['files.list', 'files.read_text', 'files.write_new']);
    expect(m.workspaces).toEqual([{ id: 'ws-accounts', label: 'হিসাব' }]); // no root path leaves the computer
    expect(JSON.stringify(m)).not.toContain('C:/Users');
    expect(buildManifest({ workspaces: WS, webEnabled: true, recipes }).tools.map((t) => t.id)).toContain(
      'web.read_public',
    );
    const hashes = (
      ['files.list', 'files.read_text', 'files.write_new', 'web.read_public', 'project.run_recipe'] as const
    ).map(toolSchemaHash);
    expect(new Set(hashes).size).toBe(5);
    expect(toolSchemaHash('files.list')).toBe(hashes[0]);
  });

  it('a recipe step is an unsupported tool for the server decision', () => {
    const manifest = buildManifest({
      workspaces: WS,
      webEnabled: false,
      recipes: recipeCapability({ windowsSandboxPresent: true }),
    });
    const policy: PolicyRules = {
      schema_version: 1,
      workspaces: [{ id: 'ws-accounts', read: [''], write_new: [] }],
      web_origins: [],
      recipes: [],
      providers: ['openrouter'],
      data_categories: ['file_names', 'file_text'],
    };
    const scope = buildTaskScope(policy, manifest, {
      workspace_id: 'ws-accounts',
      provider_id: 'openrouter',
      data_policy_version: '2026-11-07',
    });
    if (!scope.ok) throw new Error('scope');
    const action = parseToolAction('project.run_recipe', { workspace_id: 'ws-accounts', recipe_id: 'build' });
    if (!action.ok) throw new Error('action');
    expect(evaluateAction(action.value, { manifest, scope: scope.scope, policy })).toEqual({
      decision: 'denied',
      reason: 'unsupported_tool',
    });
  });
});
