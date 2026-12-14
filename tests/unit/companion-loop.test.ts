/**
 * T38 — the companion loop with the real Node executor (companion/src/runner.ts): real temp
 * folders, the real node:sqlite journal, the T35 file tools and the T36 web reader on a fake
 * network. A small in-memory device API stands in for the Worker and validates every receipt
 * with the same shared schema the Worker uses, so real tool receipts are proven acceptable.
 * The Worker side of the loop is in tests/integration/companion-loop.test.ts. Synthetic data.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { DeviceApi, PlanStepView } from '../../companion/src/api';
import { DeviceApiError } from '../../companion/src/api';
import { Journal } from '../../companion/src/journal';
import {
  localGrant,
  runOneTask,
  trimMessages,
  type LocalProfile,
  type StepExecution,
} from '../../companion/src/loop';
import { nodeStepExecutor } from '../../companion/src/runner';
import { HookAbort } from '../../companion/src/tools/files';
import { WebError, type TransportResponse, type WebDeps } from '../../companion/src/tools/web';
import { parseModelProposal } from '../../shared/agent/proposal';
import { evaluateChecks, parsePlanSteps, parseStoredChecks } from '../../shared/agent/plan';
import { actionHash } from '../../shared/agent/policy';
import { parseReceipt, type StepOutcome } from '../../shared/agent/receipts';
import { parseToolAction, type ToolAction } from '../../shared/agent/tools';

const DEVICE = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d';
const TASK = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a0a';
const CSV = 'পণ্য,টাকা\nসাবান,১২০\nমোট,১২০\n';
const REPORT = 'সারাংশ: synthetic';
const sha = (s: string) => createHash('sha256').update(s).digest('hex');

let base: string;
let root: string;
let journal: Journal;
let clock: number;

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'rar-ai-loop-'));
  root = path.join(base, 'workspace');
  fs.mkdirSync(path.join(root, 'বিক্রি'), { recursive: true });
  fs.mkdirSync(path.join(root, 'রিপোর্ট'));
  fs.writeFileSync(path.join(root, 'বিক্রি', 'অক্টোবর.csv'), CSV);
  journal = new Journal(path.join(base, 'journal', 'journal.db'));
  clock = Date.UTC(2026, 10, 7, 6);
});

afterEach(() => {
  journal.close();
  fs.rmSync(base, { recursive: true, force: true });
});

const PROFILE: LocalProfile = {
  deviceId: DEVICE,
  tools: ['files.list', 'files.read_text', 'files.write_new', 'web.read_public'],
  workspaceIds: ['ws-accounts'],
  webOrigins: ['https://www.bb.org.bd'],
};
const WORKSPACES = () => [{ id: 'ws-accounts', label: 'হিসাব', root }];

function webDeps(
  body = '<html><head><title>রিজার্ভ</title></head><body><p>মোট রিজার্ভ প্রকাশিত</p></body></html>',
): WebDeps {
  const bytes = new TextEncoder().encode(body);
  const res: TransportResponse = {
    status: 200,
    headers: { 'content-type': 'text/html; charset=utf-8' },
    body: async (limit) => {
      if (bytes.byteLength > limit) throw new WebError('TOO_LARGE');
      return bytes;
    },
  };
  return { resolve: async () => ['103.48.16.10'], transport: async () => res, now: () => clock };
}

/** In-memory stand-in for the Worker's device routes; receipts go through the shared schema. */
function fakeServer(answers: unknown[], approve: (step: PlanStepView) => boolean = () => true) {
  let planRevision = 0;
  let revision = 1;
  const steps = new Map<
    string,
    { action: ToolAction; checks: ReturnType<typeof parseStoredChecks>; view: PlanStepView }
  >();
  const results: { step_id: string; state: StepOutcome; receipt: Record<string, unknown> }[] = [];
  const calls: string[] = [];
  const finalized: (string | null)[] = [];
  const api: DeviceApi = {
    claim: async () => {
      calls.push('claim');
      return {
        task: {
          id: TASK,
          command: 'বিক্রির ফাইল দেখে সারাংশ লেখো',
          workspace_id: 'ws-accounts',
          provider_id: 'openrouter',
          model_id: 'vendor/m:free',
          scope: {
            web_origins: ['https://www.bb.org.bd'],
            tools: PROFILE.tools,
            workspace_id: 'ws-accounts',
          },
          plan_revision: 0,
          policy_revision: 1,
          revision,
          status: 'running',
        },
        fence: 1,
        lease_expires_at: clock + 60_000,
      };
    },
    renew: async () => ({
      lease_expires_at: clock + 60_000,
      revision,
      cancel_requested: false,
      active_ms: 0,
    }),
    model: async () => {
      calls.push('model');
      const raw = answers.length > 1 ? answers.shift() : answers[0];
      const p = await parseModelProposal(JSON.stringify(raw));
      if (!p.ok) throw new DeviceApiError('MODEL_PLAN_INVALID', 422);
      return { call_id: 'c', state: 'completed', proposal: p.value };
    },
    plan: async () => {
      calls.push('plan');
      const last = await parseModelProposal(JSON.stringify(lastAnswer));
      if (!last.ok || last.value.kind !== 'plan') throw new DeviceApiError('MODEL_PLAN_INVALID', 422);
      const parsed = parsePlanSteps(last.value.steps);
      if (!parsed.ok) throw new DeviceApiError('MODEL_PLAN_INVALID', 422);
      planRevision += 1;
      revision += 1;
      const views: PlanStepView[] = [];
      for (const s of parsed.steps) {
        const id = `0b0b0b0b-0b0b-4b0b-8b0b-${String(planRevision).padStart(4, '0')}${String(s.ordinal).padStart(8, '0')}`;
        const view: PlanStepView = {
          id,
          ordinal: s.ordinal,
          tool_id: s.action.tool_id,
          args: s.action.args,
          checks: s.checks,
          ...(s.content !== undefined ? { content: s.content } : {}),
          action_hash: await actionHash({
            taskId: TASK,
            planRevision,
            deviceId: DEVICE,
            policyRevision: 1,
            action: s.action,
          }),
          decision: 'allowed',
        };
        steps.set(id, { action: s.action, checks: s.checks, view });
        views.push(view);
      }
      return { plan_revision: planRevision, revision, policy_revision: 1, steps: views };
    },
    authorize: async (_t, stepId, body) => {
      calls.push('authorize');
      const s = steps.get(stepId);
      if (!s || s.view.action_hash !== body.action_hash) throw new DeviceApiError('POLICY_CHANGED', 409);
      if (!approve(s.view)) throw new DeviceApiError('FORBIDDEN', 403);
      return { attempt_id: body.attempt_id, permit_expires_at: clock + 60_000 };
    },
    finalize: async (_t, body) => {
      calls.push('finalize');
      finalized.push(body.report.summary);
      return { status: 'completed', outcome: 'completed', revision };
    },
    result: async (_t, stepId, body) => {
      calls.push('result');
      const s = steps.get(stepId);
      const state = body.state as StepOutcome;
      const r =
        s && s.checks ? parseReceipt(s.action, s.checks, state, body.receipt) : { ok: false as const };
      if (!s || !s.checks || !r.ok) throw new DeviceApiError('VALIDATION', 400);
      results.push({ step_id: stepId, state, receipt: body.receipt });
      return {
        attempt_id: body.attempt_id,
        state,
        checks: evaluateChecks(s.checks, s.action, state, body.receipt),
        reconciliation_required: state === 'unknown',
      };
    },
  };
  let lastAnswer: unknown;
  const model = api.model;
  api.model = async (...a) => {
    lastAnswer = answers[0];
    return model(...a);
  };
  return { api, results, calls, finalized };
}

const LIST = {
  tool_id: 'files.list',
  args: { workspace_id: 'ws-accounts', path: 'বিক্রি' },
  checks: [{ type: 'min_entries', value: 1 }],
};
const READ = {
  tool_id: 'files.read_text',
  args: { workspace_id: 'ws-accounts', path: 'বিক্রি/অক্টোবর.csv' },
  checks: [{ type: 'text_contains', value: 'মোট' }],
};
const WRITE = {
  tool_id: 'files.write_new',
  args: { workspace_id: 'ws-accounts', path: 'রিপোর্ট/সারাংশ.txt', content: REPORT },
  checks: [{ type: 'file_created' }],
};
const WEB = {
  tool_id: 'web.read_public',
  args: { url: 'https://www.bb.org.bd/reserve' },
  checks: [{ type: 'text_contains', value: 'রিজার্ভ' }],
};
const FINAL = { kind: 'final', text: 'শেষ' };

function deps(
  server: ReturnType<typeof fakeServer>,
  executor = nodeStepExecutor({
    journal,
    workspaces: WORKSPACES(),
    web: { enabled: true, deps: webDeps() },
    now: () => clock,
  }),
) {
  let n = 0;
  return {
    api: server.api,
    executor,
    profile: PROFILE,
    now: () => clock,
    newId: () => `0c0c0c0c-0c0c-4c0c-8c0c-${String(++n).padStart(12, '0')}`,
    stopped: () => false,
    wait: async (ms: number) => {
      clock += ms;
    },
  };
}

describe('loop with the real Node tools', () => {
  it('T133 stops a refused dispatch, with no retry, tool or model summary', async () => {
    const server = fakeServer([]);
    let attempts = 0;
    server.api.model = async () => {
      attempts++;
      throw new DeviceApiError('P3_BLOCKED', 422);
    };
    const out = await runOneTask(deps(server));
    expect(out).toMatchObject({ outcome: 'local_refused', code: 'P3_BLOCKED', toolAttempts: 0 });
    expect(attempts).toBe(1);
    expect(server.finalized).toEqual([null]);
  });

  it('list, read, write and web read run through the journal; every real receipt passes the shared schema', async () => {
    const server = fakeServer([{ kind: 'plan', steps: [LIST, READ, WRITE, WEB] }, FINAL]);
    const out = await runOneTask(deps(server));
    expect(out).toMatchObject({ outcome: 'final_answer', modelCalls: 2, toolAttempts: 4 });
    expect(server.results.map((r) => r.state)).toEqual(['succeeded', 'succeeded', 'succeeded', 'succeeded']);
    expect(out.steps.map((s) => s.checks)).toEqual([
      [{ type: 'min_entries', result: 'passed' }],
      [{ type: 'text_contains', result: 'passed' }],
      [{ type: 'file_created', result: 'passed' }],
      [{ type: 'text_contains', result: 'passed' }],
    ]);
    expect(fs.readFileSync(path.join(root, 'রিপোর্ট', 'সারাংশ.txt'), 'utf8')).toBe(REPORT);
    // Every recorded receipt was acknowledged: a restart has nothing to resend (T39).
    expect(journal.unacknowledged()).toEqual([]);
    // Receipts carry hashes and sizes, never the file or page text.
    const receipts = JSON.stringify(server.results);
    expect(receipts).toContain(sha(CSV));
    expect(receipts).not.toContain('সাবান');
    expect(receipts).not.toContain('প্রকাশিত');
  });

  it('a turned-down write never touches the disk', async () => {
    const server = fakeServer(
      [{ kind: 'plan', steps: [WRITE] }, FINAL],
      (s) => s.tool_id !== 'files.write_new',
    );
    const out = await runOneTask(deps(server));
    expect(out.outcome).toBe('final_answer');
    expect(out.steps[0]?.state).toBe('rejected');
    expect(fs.existsSync(path.join(root, 'রিপোর্ট', 'সারাংশ.txt'))).toBe(false);
    expect(server.calls).not.toContain('result');
  });

  it('a conflicting existing file is never overwritten and ends the loop as unknown', async () => {
    fs.writeFileSync(path.join(root, 'রিপোর্ট', 'সারাংশ.txt'), 'আগের লেখা');
    const server = fakeServer([{ kind: 'plan', steps: [WRITE, LIST] }, FINAL]);
    const out = await runOneTask(deps(server));
    expect(out.outcome).toBe('outcome_unknown');
    expect(server.results).toEqual([
      expect.objectContaining({
        state: 'unknown',
        receipt: { tool: 'files.write_new', error: 'WRITE_CONFLICT' },
      }),
    ]);
    expect(fs.readFileSync(path.join(root, 'রিপোর্ট', 'সারাংশ.txt'), 'utf8')).toBe('আগের লেখা');
    expect(server.calls.filter((c) => c === 'authorize')).toHaveLength(1);
  });

  it('a refused read (outside the workspace grant on this computer) fails without effect and the model is told', async () => {
    const server = fakeServer([
      {
        kind: 'plan',
        steps: [{ ...READ, args: { workspace_id: 'ws-accounts', path: 'বিক্রি/নেই.csv' }, checks: [] }],
      },
      FINAL,
    ]);
    const out = await runOneTask(deps(server));
    expect(out.outcome).toBe('final_answer');
    expect(server.results[0]).toMatchObject({ state: 'failed', receipt: { tool: 'files.read_text' } });
  });
});

describe('runner: permit, journal and recovery', () => {
  const step = async (
    raw: { tool_id: string; args: Record<string, unknown>; checks: unknown[] },
    attempt = '0e0e0e0e-0e0e-4e0e-8e0e-000000000001',
  ): Promise<StepExecution> => {
    const p = await parseModelProposal(JSON.stringify({ kind: 'plan', steps: [raw] }));
    if (!p.ok || p.value.kind !== 'plan') throw new Error('bad plan');
    const s = p.value.steps[0];
    if (!s) throw new Error('no step');
    const checks =
      parseStoredChecks(raw.checks.length ? raw.checks : [{ type: 'tool_succeeded' }], s.action.tool_id) ??
      [];
    return {
      taskId: TASK,
      stepId: '0b0b0b0b-0b0b-4b0b-8b0b-000000000001',
      attemptId: attempt,
      fence: 1,
      actionHash: 'f'.repeat(64),
      action: s.action,
      checks,
      ...(s.content !== undefined ? { content: s.content } : {}),
      webOrigins: ['https://www.bb.org.bd'],
      permitExpiresAt: clock + 60_000,
    };
  };

  it('an expired permit runs nothing and leaves no journal entry', async () => {
    const ex = nodeStepExecutor({ journal, workspaces: WORKSPACES(), now: () => clock });
    const s = await step(WRITE);
    clock = s.permitExpiresAt;
    expect(await ex.run(s)).toEqual({
      state: 'failed',
      receipt: { tool: 'files.write_new', error: 'PERMIT_EXPIRED' },
    });
    expect(fs.existsSync(path.join(root, 'রিপোর্ট', 'সারাংশ.txt'))).toBe(false);
    expect(journal.get({ taskId: s.taskId, stepId: s.stepId, attemptId: s.attemptId })).toBeNull();
  });

  it('a crash after publishing reconciles as done from the journal, without writing again', async () => {
    const s = await step(WRITE);
    const crashing = nodeStepExecutor({
      journal,
      workspaces: WORKSPACES(),
      now: () => clock,
      fileHooks: {
        afterPublish: () => {
          throw new HookAbort('crash');
        },
      },
    });
    await expect(crashing.run(s)).rejects.toThrow(HookAbort);
    const again = await nodeStepExecutor({ journal, workspaces: WORKSPACES(), now: () => clock }).run(s);
    expect(again.state).toBe('succeeded');
    expect(parseReceipt(s.action, s.checks, 'succeeded', again.receipt).ok).toBe(true);
    expect(fs.readFileSync(path.join(root, 'রিপোর্ট', 'সারাংশ.txt'), 'utf8')).toBe(REPORT);
  });

  it('a crash before publishing reconciles as not done (failed), and the write is never replayed', async () => {
    const s = await step(WRITE);
    const crashing = nodeStepExecutor({
      journal,
      workspaces: WORKSPACES(),
      now: () => clock,
      fileHooks: {
        afterIntent: () => {
          throw new HookAbort('crash');
        },
      },
    });
    await expect(crashing.run(s)).rejects.toThrow(HookAbort);
    const again = await nodeStepExecutor({ journal, workspaces: WORKSPACES(), now: () => clock }).run(s);
    expect(again).toEqual({
      state: 'failed',
      receipt: { tool: 'files.write_new', reconciliation: 'not_done' },
    });
    expect(fs.existsSync(path.join(root, 'রিপোর্ট', 'সারাংশ.txt'))).toBe(false);
  });

  it('web reads stay off unless enabled locally; an interrupted web read is not repeated', async () => {
    const off = nodeStepExecutor({ journal, workspaces: WORKSPACES(), now: () => clock });
    const s = await step(WEB);
    expect(await off.run(s)).toEqual({
      state: 'failed',
      receipt: { tool: 'web.read_public', error: 'CAPABILITY_UNAVAILABLE' },
    });
    const s2 = await step(WEB, '0e0e0e0e-0e0e-4e0e-8e0e-000000000002');
    journal.authorize({ taskId: s2.taskId, stepId: s2.stepId, attemptId: s2.attemptId }, s2.actionHash, 1);
    journal.intent({ taskId: s2.taskId, stepId: s2.stepId, attemptId: s2.attemptId }, null);
    let fetched = 0;
    const d = webDeps();
    const on = nodeStepExecutor({
      journal,
      workspaces: WORKSPACES(),
      now: () => clock,
      web: { enabled: true, deps: { ...d, transport: async (h) => (fetched++, d.transport(h)) } },
    });
    expect(await on.run(s2)).toEqual({
      state: 'failed',
      receipt: { tool: 'web.read_public', reconciliation: 'interrupted_no_effect' },
    });
    expect(fetched).toBe(0);
  });

  it('a redirect off the allowed origins is refused by the web tool', async () => {
    const s = await step(WEB);
    const d: WebDeps = {
      ...webDeps(),
      transport: async () => ({
        status: 302,
        headers: { location: 'https://evil.example/x' },
        body: async () => new Uint8Array(),
      }),
    };
    const ex = nodeStepExecutor({
      journal,
      workspaces: WORKSPACES(),
      now: () => clock,
      web: { enabled: true, deps: d },
    });
    expect((await ex.run(s)).state).toBe('failed');
  });
});

describe('loop helpers', () => {
  it('local grant needs the tool, workspace and web origin on this computer too', () => {
    const task = {
      workspace_id: 'ws-accounts',
      scope: { web_origins: ['https://www.bb.org.bd', 'https://other.example'] },
    };
    const list = parseToolAction('files.list', { workspace_id: 'ws-accounts', path: '' });
    const web = parseToolAction('web.read_public', { url: 'https://other.example/a' });
    if (!list.ok || !web.ok) throw new Error('bad action');
    expect(localGrant(list.value, PROFILE, task)).toEqual({
      ok: true,
      webOrigins: ['https://www.bb.org.bd'],
    });
    expect(localGrant(list.value, { ...PROFILE, tools: ['files.read_text'] }, task).ok).toBe(false);
    expect(localGrant(list.value, PROFILE, { ...task, workspace_id: 'ws-other' }).ok).toBe(false);
    expect(localGrant(web.value, PROFILE, task).ok).toBe(false); // origin not in the local profile
  });

  it('messages stay within the broker limits, keeping the command', () => {
    const big = 'ক'.repeat(20_000);
    const ms = [
      { role: 'user' as const, content: 'আদেশ' },
      ...Array.from({ length: 6 }, (_, i) => [
        { role: 'assistant' as const, content: `plan ${i}` },
        { role: 'user' as const, content: big },
      ]).flat(),
    ];
    const out = trimMessages(ms);
    expect(out[0]?.content).toBe('আদেশ');
    expect(out.at(-1)?.role).toBe('user');
    expect(out.reduce((n, m) => n + m.content.length, 0)).toBeLessThanOrEqual(48_000);
    expect(out.map((m) => m.role)).toEqual(['user', 'assistant', 'user', 'assistant', 'user']);
  });
});
