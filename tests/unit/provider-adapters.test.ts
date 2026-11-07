import { describe, expect, it } from 'vitest';
import type { TaskScope } from '../../shared/agent/policy';
import { parseModelProposal } from '../../shared/agent/proposal';
import {
  AGENT_POLICY_VALID_MS,
  agentCallGate,
  agentRegistry,
  parseAgentModelPolicy,
  parseDataPolicyVersions,
  routeAgentCall,
  type AgentEnv,
} from '../../worker/src/services/providers/agentRegistry';
import { buildGeminiBody } from '../../worker/src/services/providers/gemini';
import { buildGroqBody } from '../../worker/src/services/providers/groq';
import type { RegistrySnapshot } from '../../worker/src/services/providers/model-policy';
import { buildCompletionBody } from '../../worker/src/services/providers/openrouter';

// T32: Agent-mode provider registry, bounded routing and normalized proposals. No network.

const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 10, 7, 6); // 2026-11-07 06:00 UTC
const TODAY = '2026-11-07';

const snapshot = (ids: string[], fetchedAt = NOW - 1000): RegistrySnapshot => ({
  fetchedAt,
  models: ids.map((id) => ({
    id,
    label: id,
    provider_id: 'openrouter',
    input_modalities: ['text'],
    free: true,
  })),
});

const ENV: AgentEnv = {
  GEMINI_API_KEY: 'mock',
  GEMINI_FREE_MODELS: 'gemini-3.8-flash',
  GROQ_API_KEY: 'mock',
  GROQ_FREE_MODELS: 'llama-3.3-70b-versatile',
  AGENT_MODEL_POLICY: `openrouter:vendor/planner:free@${TODAY},gemini:gemini-3.8-flash@${TODAY},groq:llama-3.3-70b-versatile@${TODAY}`,
  AGENT_DATA_POLICY: `openrouter@${TODAY},gemini@${TODAY},groq@${TODAY}`,
};

function withoutGeminiKey(): AgentEnv {
  const rest: AgentEnv = { ...ENV };
  delete rest.GEMINI_API_KEY;
  return rest;
}

const scope = (over: Partial<TaskScope> = {}): TaskScope => ({
  schema_version: 1,
  workspace_id: 'ws',
  tools: ['files.read_text'],
  providers: ['gemini'],
  data_categories: ['file_text'],
  web_origins: [],
  data_policy_versions: { gemini: TODAY },
  ...over,
});

describe('agent model policy parsing', () => {
  it('accepts verified free models and drops paid, router, malformed and duplicate entries', () => {
    const parsed = parseAgentModelPolicy(
      [
        `openrouter:vendor/planner:free@${TODAY}`,
        `openrouter:vendor/planner:free@${TODAY}`, // duplicate
        `openrouter:openrouter/free@${TODAY}`, // free router: capability varies
        `openrouter:vendor/paid-model@${TODAY}`, // paid ID shape
        `openai:gpt-x@${TODAY}`, // unknown provider
        'gemini:gemini-3.8-flash@2026-02-30', // impossible date
        'gemini:gemini-3.8-flash', // no date
        `groq:llama-3.3-70b-versatile@${TODAY}`,
      ].join(','),
    );
    expect(parsed.map((p) => `${p.provider_id}:${p.model_id}`)).toEqual([
      'openrouter:vendor/planner:free',
      'groq:llama-3.3-70b-versatile',
    ]);
    expect(parseDataPolicyVersions(`gemini@${TODAY},groq@bad,openai@${TODAY}`)).toEqual({ gemini: TODAY });
  });
});

describe('agentRegistry: free now, verified within 7 days, data policy reviewed', () => {
  it('lists only models that pass every gate', () => {
    const reg = agentRegistry(ENV, snapshot(['vendor/planner:free']), NOW);
    expect(reg.map((e) => `${e.provider_id}:${e.model_id}`)).toEqual([
      'openrouter:vendor/planner:free',
      'gemini:gemini-3.8-flash',
      'groq:llama-3.3-70b-versatile',
    ]);
    expect(reg[0]).toMatchObject({
      modes: ['chat', 'agent'],
      verified_free_at: Date.UTC(2026, 10, 7),
      data_policy_version: TODAY,
    });
  });

  it('fails closed when the free registry is stale, the key is missing or the model left the free list', () => {
    expect(
      agentRegistry(ENV, snapshot(['vendor/planner:free'], NOW - 6 * 60 * 1000), NOW).map(
        (e) => e.provider_id,
      ),
    ).not.toContain('openrouter');
    expect(agentRegistry(ENV, null, NOW).map((e) => e.provider_id)).not.toContain('openrouter');
    expect(agentRegistry(withoutGeminiKey(), null, NOW).map((e) => e.provider_id)).not.toContain('gemini');
    expect(
      agentRegistry({ ...ENV, GROQ_FREE_MODELS: '' }, null, NOW).map((e) => e.provider_id),
    ).not.toContain('groq');
  });

  it('expires 7 days after verification and refuses future-dated entries', () => {
    const start = Date.UTC(2026, 10, 7);
    expect(agentRegistry(ENV, null, start + AGENT_POLICY_VALID_MS - 1)).toHaveLength(2);
    expect(agentRegistry(ENV, null, start + AGENT_POLICY_VALID_MS)).toHaveLength(0);
    expect(agentRegistry(ENV, null, start - 1)).toHaveLength(0);
    expect(AGENT_POLICY_VALID_MS).toBe(7 * DAY);
  });

  it('needs a reviewed data policy for the provider', () => {
    expect(
      agentRegistry({ ...ENV, AGENT_DATA_POLICY: `groq@${TODAY}` }, null, NOW).map((e) => e.provider_id),
    ).toEqual(['groq']);
    expect(agentRegistry({ ...ENV, AGENT_DATA_POLICY: '' }, null, NOW)).toEqual([]);
  });
});

describe('call gate and bounded routing', () => {
  const reg = agentRegistry(ENV, null, NOW);

  it('pauses when the provider is out of scope, the model is no longer eligible or the data policy changed', () => {
    expect(agentCallGate(reg, scope(), 'gemini', 'gemini-3.8-flash')).toMatchObject({ ok: true });
    expect(agentCallGate(reg, scope(), 'groq', 'llama-3.3-70b-versatile')).toEqual({
      ok: false,
      pause: 'provider_not_in_scope',
    });
    expect(
      agentCallGate(agentRegistry(withoutGeminiKey(), null, NOW), scope(), 'gemini', 'gemini-3.8-flash'),
    ).toEqual({
      ok: false,
      pause: 'model_unavailable',
    });
    const newer = agentRegistry(
      { ...ENV, AGENT_DATA_POLICY: `gemini@2026-11-08,groq@${TODAY}` },
      null,
      Date.UTC(2026, 10, 8, 1),
    );
    expect(agentCallGate(newer, scope(), 'gemini', 'gemini-3.8-flash')).toEqual({
      ok: false,
      pause: 'data_policy_changed',
    });
  });

  it('uses the task model first and at most one in-scope alternate after a definitive failure without tools', () => {
    const both = scope({
      providers: ['gemini', 'groq'],
      data_policy_versions: { gemini: TODAY, groq: TODAY },
    });
    const primary = { provider: 'gemini' as const, model: 'gemini-3.8-flash' };
    const alternate = { provider: 'groq' as const, model: 'llama-3.3-70b-versatile' };
    expect(routeAgentCall({ registry: reg, scope: both, primary, alternatesUsedThisStep: 0 })).toEqual({
      kind: 'call',
      provider: 'gemini',
      model: 'gemini-3.8-flash',
      alternate: false,
    });
    const failed = { outcome: 'definitive_failure' as const, toolExecutedSince: false };
    expect(
      routeAgentCall({
        registry: reg,
        scope: both,
        primary,
        prior: failed,
        alternatesUsedThisStep: 0,
        alternate,
      }),
    ).toMatchObject({
      kind: 'call',
      provider: 'groq',
      alternate: true,
    });
    // Never a second alternate, never after an unknown or partial result, never after a tool ran.
    expect(
      routeAgentCall({
        registry: reg,
        scope: both,
        primary,
        prior: failed,
        alternatesUsedThisStep: 1,
        alternate,
      }),
    ).toEqual({ kind: 'pause', reason: 'no_alternate' });
    expect(
      routeAgentCall({
        registry: reg,
        scope: both,
        primary,
        prior: { outcome: 'unknown', toolExecutedSince: false },
        alternatesUsedThisStep: 0,
        alternate,
      }),
    ).toEqual({ kind: 'pause', reason: 'outcome_unknown' });
    expect(
      routeAgentCall({
        registry: reg,
        scope: both,
        primary,
        prior: { outcome: 'partial', toolExecutedSince: false },
        alternatesUsedThisStep: 0,
        alternate,
      }),
    ).toMatchObject({ kind: 'pause' });
    expect(
      routeAgentCall({
        registry: reg,
        scope: both,
        primary,
        prior: { ...failed, toolExecutedSince: true },
        alternatesUsedThisStep: 0,
        alternate,
      }),
    ).toMatchObject({ kind: 'pause' });
    // An alternate outside the task's scope is never used.
    expect(
      routeAgentCall({
        registry: reg,
        scope: scope(),
        primary,
        prior: failed,
        alternatesUsedThisStep: 0,
        alternate,
      }),
    ).toEqual({ kind: 'pause', reason: 'provider_not_in_scope' });
  });
});

describe('request bodies never ask for paid features', () => {
  it('sends one model and no tools, plugins, fallback arrays, search or response formats', () => {
    const messages = [{ role: 'user' as const, content: 'পরিকল্পনা দাও' }];
    const bodies = [
      buildCompletionBody({ model: 'vendor/planner:free', messages, maxTokens: 99_999 }),
      buildGroqBody({ model: 'llama-3.3-70b-versatile', messages, maxTokens: 2048 }),
      buildGeminiBody({ model: 'gemini-3.8-flash', messages, maxTokens: 2048 }),
    ];
    for (const body of bodies) {
      const text = JSON.stringify(body);
      for (const key of [
        '"tools"',
        '"plugins"',
        '"models"',
        '"provider"',
        '"transforms"',
        '"tool_choice"',
        'googleSearch',
        'codeExecution',
        'urlContext',
        'response_format',
      ]) {
        expect(text).not.toContain(key);
      }
    }
    expect(bodies[0]).toMatchObject({ max_tokens: 2048 });
  });
});

describe('normalized proposals', () => {
  const plan = (steps: unknown) => JSON.stringify({ kind: 'plan', steps });
  const read = { tool_id: 'files.read_text', args: { workspace_id: 'ws', path: 'বিক্রি/অক্টোবর.csv' } };

  it('accepts a final answer and a bounded plan, also inside one json fence', async () => {
    expect(await parseModelProposal('{"kind":"final","text":"  কাজ শেষ  "}')).toEqual({
      ok: true,
      value: { kind: 'final', text: 'কাজ শেষ' },
    });
    const parsed = await parseModelProposal('```json\n' + plan([read, { ...read, checks: [] }]) + '\n```');
    expect(parsed.ok && parsed.value.kind === 'plan' && parsed.value.steps.length).toBe(2);
  });

  it('refuses anything else without repairing it', async () => {
    const bad = [
      '',
      'Here is the plan: ' + plan([read]),
      plan([read]) + ' done',
      '{"kind":"plan","steps":[]}',
      plan(Array.from({ length: 13 }, () => read)),
      plan([{ tool_id: 'shell.run', args: { cmd: 'dir' } }]),
      plan([{ ...read, approved: true }]),
      plan([{ ...read, args: { ...read.args, path: '../secret.txt' } }]),
      plan([{ ...read, checks: 'all good' }]),
      JSON.stringify({ kind: 'plan', steps: [read], approval: 'granted' }),
      JSON.stringify({ tool_calls: [{ function: { name: 'files.read_text', arguments: '{}' } }] }),
      JSON.stringify({ kind: 'final', text: '' }),
      JSON.stringify({ kind: 'final', text: 'x'.repeat(8_001) }),
      '{"kind":"plan","steps":[' + '{"x":1},'.repeat(3000) + '{}]}',
      '{kind:"final",text:"x"}',
    ];
    for (const raw of bad)
      expect(await parseModelProposal(raw), raw.slice(0, 60)).toEqual({
        ok: false,
        code: 'MODEL_PLAN_INVALID',
      });
  });
});
