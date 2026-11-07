import { describe, expect, it } from 'vitest';
import type { TaskScope } from '../../shared/agent/policy';
import { parsePlanSteps } from '../../shared/agent/plan';
import { parseModelProposal } from '../../shared/agent/proposal';
import { agentSystemPrompt } from '../../worker/src/services/agentPrompt';

// T34: strict plan schema v1 (check registry) and the server-owned system message.

async function steps(raw: unknown[]) {
  const p = await parseModelProposal(JSON.stringify({ kind: 'plan', steps: raw }));
  if (!p.ok || p.value.kind !== 'plan') throw new Error('proposal');
  return parsePlanSteps(p.value.steps);
}
const list = { tool_id: 'files.list', args: { workspace_id: 'ws', path: '' } };
const read = { tool_id: 'files.read_text', args: { workspace_id: 'ws', path: 'a.csv' } };

describe('plan schema v1', () => {
  it('numbers steps, defaults checks to tool_succeeded and keeps valid checks', async () => {
    const r = await steps([{ ...list, checks: [{ type: 'min_entries', value: 2 }] }, read]);
    expect(r).toEqual({
      ok: true,
      steps: [
        {
          ordinal: 1,
          action: { tool_id: 'files.list', args: { workspace_id: 'ws', path: '' } },
          checks: [{ type: 'min_entries', value: 2 }],
        },
        {
          ordinal: 2,
          action: { tool_id: 'files.read_text', args: { workspace_id: 'ws', path: 'a.csv' } },
          checks: [{ type: 'tool_succeeded' }],
        },
      ],
    });
    expect(await steps([{ ...read, checks: [{ type: 'text_contains', value: '  মোট  ' }] }])).toMatchObject({
      ok: true,
      steps: [{ checks: [{ type: 'text_contains', value: 'মোট' }] }],
    });
  });

  it('refuses checks that are unknown, for another tool, duplicated, malformed or too many', async () => {
    for (const checks of [
      [{ type: 'run_script', value: 'rm -rf /' }],
      [{ type: 'file_created' }], // not a files.list check
      [{ type: 'tool_succeeded' }, { type: 'tool_succeeded' }],
      [{ type: 'min_entries', value: -1 }],
      [{ type: 'min_entries', value: 201 }],
      [{ type: 'min_entries', value: 1, extra: true }],
      [{ type: 'tool_succeeded' }, { type: 'min_entries', value: 1 }, { type: 'tool_succeeded' }],
      Array.from({ length: 6 }, () => ({ type: 'tool_succeeded' })),
    ]) {
      expect((await steps([{ ...list, checks }])).ok, JSON.stringify(checks)).toBe(false);
    }
    expect((await steps([{ ...read, checks: [{ type: 'text_contains', value: 'x'.repeat(201) }] }])).ok).toBe(
      false,
    );
  });
});

describe('server system message', () => {
  const scope: TaskScope = {
    schema_version: 1,
    workspace_id: 'ws-accounts',
    tools: ['files.list', 'files.read_text'],
    providers: ['openrouter'],
    data_categories: ['file_names', 'file_text'],
    web_origins: [],
    data_policy_versions: { openrouter: '2026-11-07' },
  };
  it('lists only the scoped tools and the fixed output format', () => {
    const text = agentSystemPrompt(scope);
    expect(text).toContain('"kind":"plan"');
    expect(text).toContain('files.read_text');
    expect(text).toContain('"ws-accounts"');
    expect(text).not.toContain('files.write_new');
    expect(text).not.toContain('web.read_public');
    expect(text).toContain('cannot approve');
  });
});
