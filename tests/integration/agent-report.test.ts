/**
 * T40 — evidence-based reports, finalize and the report download against the real Worker
 * and local D1 (mocked provider, fake in-memory executor, synthetic data). The outcome, the
 * check results, the changed files, the sources and every number come from persisted rows,
 * never from the computer or a model; failed or unknown checks never become completed.
 * docs/04_TRD.md "Durable execution, reporting and failure recovery", 05_Schema.md
 * task_reports, 03_UI_Spec.md TaskReport.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceApi, type DeviceApi } from '../../companion/src/api';
import {
  runOneTask,
  type ExecOutcome,
  type LocalProfile,
  type LoopDeps,
  type StepExecution,
} from '../../companion/src/loop';
import type { PolicyRules } from '../../shared/agent/policy';
import type { DeviceManifest } from '../../shared/contracts/devices';
import { randomBase64url, sha256Hex } from '../../shared/crypto';
import { AGENT_LIMITS } from '../../shared/limits';
import { canonicalJson } from '../../shared/validation/devices';
import { mintDeviceToken } from '../../worker/src/device-auth';
import { handleRequest as workerHandleRequest, type HandlerDeps } from '../../worker/src/index';
import { insertDevicePolicy } from '../../worker/src/repositories/agent/devices';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, withEdge, type TestSigner } from './jwt';

const OWNER = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const H = 'a'.repeat(64);
const MODEL = 'vendor/planner:free';
const TODAY = new Date().toISOString().slice(0, 10);
const enc = new TextEncoder();
const CSV = 'তারিখ,বিক্রি\n২০২৬-১০-০১,১০০\nমোট,১০০\n';
const REPORT = 'অক্টোবরের সারাংশ (synthetic)';

const MANIFEST: DeviceManifest = {
  schema_version: 1,
  companion_version: '0.1.0',
  workspaces: [
    { id: 'ws-accounts', label: 'হিসাব' },
    { id: 'ws-other', label: 'অন্য' },
  ],
  tools: [
    { id: 'files.list', schema_hash: H },
    { id: 'files.read_text', schema_hash: H },
    { id: 'files.write_new', schema_hash: H },
    { id: 'web.read_public', schema_hash: H },
  ],
};
const POLICY: PolicyRules = {
  schema_version: 1,
  workspaces: [{ id: 'ws-accounts', read: ['বিক্রি'], write_new: [] }],
  web_origins: ['https://example.org'],
  recipes: [],
  providers: ['openrouter'],
  data_categories: ['file_names', 'file_text', 'web_text'],
};
const REGISTRY = {
  data: [
    {
      id: MODEL,
      name: 'Planner',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0', completion: '0' },
    },
  ],
};
const testEnv = {
  ...env,
  OPENROUTER_API_KEY: 'mock-key',
  FREE_MODEL_ALLOWLIST: MODEL,
  DAILY_ATTEMPT_LIMIT: '45',
  AGENT_MODEL_POLICY: `openrouter:${MODEL}@${TODAY}`,
  AGENT_DATA_POLICY: `openrouter@${TODAY}`,
};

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
const plan = (...steps: unknown[]) => JSON.stringify({ kind: 'plan', steps });
const FINAL = JSON.stringify({ kind: 'final', text: 'কাজ শেষ: ফাইল দেখা হয়েছে।' });

let signer: TestSigner;
// T44a: machine routes are reached through the simulated Access edge (Service Auth JWT).
const handleRequest = withEdge(workerHandleRequest, () => signer);
let clock: number;
let answers: string[];
let upstreamBodies: { messages: { role: string; content: string }[] }[];
let deviceCalls: string[];

function sse(text: string): Response {
  return new Response(
    enc.encode(
      `data: ${JSON.stringify({ model: MODEL, choices: [{ delta: { content: text }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
    ),
    { headers: { 'content-type': 'text/event-stream' } },
  );
}

function deps(): HandlerDeps {
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(async () => new Response(JSON.stringify(REGISTRY))),
    upstream: async (req: Request) => {
      upstreamBodies.push((await req.json()) as (typeof upstreamBodies)[number]);
      return sse(answers.length > 1 ? (answers.shift() as string) : (answers[0] as string));
    },
  };
}

type Res = { status: number; data?: Record<string, unknown> | undefined; code?: string | undefined };

async function owner(method: string, path: string, body?: unknown): Promise<Res> {
  const headers = new Headers({
    'cf-access-jwt-assertion': await signer.sign({ email: 'owner@example.com' }),
  });
  if (method !== 'GET') {
    headers.set('origin', APP_ORIGIN);
    headers.set('content-type', 'application/json');
  }
  const res = await handleRequest(
    new Request(`${HOST}${path}`, {
      method,
      headers,
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    }),
    testEnv as typeof env,
    deps(),
  );
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

async function device(token: string, path: string, body: unknown): Promise<Res> {
  const res = await handleRequest(
    new Request(`${HOST}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
    testEnv as typeof env,
    deps(),
  );
  if (res.status === 204) return { status: 204 };
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

/** A paired device with one queued task. */
async function queuedTask(policy: PolicyRules = POLICY) {
  const deviceId = crypto.randomUUID();
  const minted = await mintDeviceToken(randomBase64url(32));
  await env.DB.prepare(
    `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, manifest_json,
                          local_policy_revision, created_at)
     VALUES (?1, ?2, 'অফিস PC', 'windows', ?3, ?4, ?5, 1, ?6)`,
  )
    .bind(deviceId, OWNER, minted.hash, minted.prefix, canonicalJson(MANIFEST), clock)
    .run();
  await insertDevicePolicy(env.DB, OWNER, deviceId, 1, canonicalJson(policy), clock).run();
  await device(minted.token, '/api/v1/device/heartbeat', {
    manifest: MANIFEST,
    version: '0.1.0',
    local_policy_revision: 1,
    local_stop: false,
  });
  const created = await owner('POST', '/api/v1/tasks', {
    request_id: crypto.randomUUID(),
    command: 'বিক্রি ফোল্ডারের অক্টোবরের ফাইল দেখে সারাংশ লেখো',
    device_id: deviceId,
    workspace_id: 'ws-accounts',
    provider_id: 'openrouter',
    model_id: MODEL,
    expected_policy_revision: 0,
  });
  expect(created.status).toBe(201);
  return { deviceId, token: minted.token, taskId: String(created.data?.id) };
}

/** Fake executor: an in-memory folder, synthetic receipts in the receipt schema. */
function fakeExecutor(
  over: Partial<Record<string, (s: StepExecution) => ExecOutcome | Promise<ExecOutcome>>> = {},
) {
  const runs: StepExecution[] = [];
  const written = new Map<string, string>();
  return {
    runs,
    written,
    async run(s: StepExecution): Promise<ExecOutcome> {
      runs.push(s);
      const custom = over[s.action.tool_id];
      if (custom) return custom(s);
      const a = s.action;
      switch (a.tool_id) {
        case 'files.list':
          return {
            state: 'succeeded',
            receipt: {
              tool: 'files.list',
              workspace_id: a.args.workspace_id,
              path: a.args.path,
              entries: [{ name: 'অক্টোবর.csv', kind: 'file', bytes: enc.encode(CSV).byteLength }],
              truncated: false,
            },
            text: 'অক্টোবর.csv',
          };
        case 'files.read_text':
          return {
            state: 'succeeded',
            receipt: {
              tool: 'files.read_text',
              workspace_id: a.args.workspace_id,
              path: a.args.path,
              bytes: enc.encode(CSV).byteLength,
              sha256: await sha256Hex(CSV),
              matches: s.checks.flatMap((c) =>
                c.type === 'text_contains' && CSV.includes(c.value) ? [c.value] : [],
              ),
            },
            text: CSV,
          };
        case 'files.write_new':
          written.set(a.args.path, s.content ?? '');
          return {
            state: 'succeeded',
            receipt: {
              tool: 'files.write_new',
              workspace_id: a.args.workspace_id,
              path: a.args.path,
              bytes: enc.encode(s.content ?? '').byteLength,
              sha256: await sha256Hex(s.content ?? ''),
              reconciled: false,
            },
          };
        default:
          return { state: 'failed', receipt: { tool: a.tool_id, error: 'CAPABILITY_UNAVAILABLE' } };
      }
    },
  };
}

function loopDeps(
  t: { deviceId: string; token: string },
  executor: { run: (s: StepExecution) => Promise<ExecOutcome> },
  over: Partial<LoopDeps> & { wrap?: (api: DeviceApi) => DeviceApi } = {},
): LoopDeps {
  const fetchVia = async (url: string, init: RequestInit) => {
    deviceCalls.push(new URL(url).pathname.split('/').slice(-1)[0] ?? '');
    return handleRequest(new Request(url, init), testEnv as typeof env, deps());
  };
  const api = deviceApi(fetchVia, HOST, async () => t.token);
  const profile: LocalProfile = {
    deviceId: t.deviceId,
    tools: ['files.list', 'files.read_text', 'files.write_new', 'web.read_public'],
    workspaceIds: ['ws-accounts', 'ws-other'],
    webOrigins: ['https://example.org'],
  };
  const { wrap, ...rest } = over;
  return {
    api: wrap ? wrap(api) : api,
    executor,
    profile,
    now: () => clock,
    newId: () => crypto.randomUUID(),
    stopped: () => false,
    wait: async (ms) => {
      clock += ms;
    },
    ...rest,
  };
}

const row = (sql: string, ...binds: unknown[]) =>
  env.DB.prepare(sql)
    .bind(...binds)
    .first<Record<string, unknown>>();
const all = async (sql: string, ...binds: unknown[]) =>
  (
    await env.DB.prepare(sql)
      .bind(...binds)
      .all<Record<string, unknown>>()
  ).results;

const policyRevision = async () =>
  Number((await row('SELECT revision FROM device_policies LIMIT 1'))?.revision);

beforeAll(async () => {
  signer = await makeSigner();
});

beforeEach(async () => {
  clock = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  upstreamBodies = [];
  deviceCalls = [];
  answers = [plan(LIST, READ), FINAL];
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
  ]);
});

const WRITE_POLICY: PolicyRules = {
  ...POLICY,
  workspaces: [{ id: 'ws-accounts', read: ['বিক্রি'], write_new: ['রিপোর্ট'] }],
};
const WEB = {
  tool_id: 'web.read_public',
  args: { url: 'https://example.org/reserve' },
  checks: [{ type: 'text_contains', value: 'রিজার্ভ' }],
};
const MODEL_SUMMARY = JSON.stringify({ kind: 'final', text: 'সব কাজ সফল (completed), ১০০% নিশ্চিত।' });

const webOk = (s: StepExecution): ExecOutcome => ({
  state: 'succeeded',
  receipt: {
    tool: 'web.read_public',
    url: (s.action.args as { url: string }).url,
    final_url: 'https://example.org/reserve?lang=bn',
    retrieved_at: new Date(clock).toISOString(),
    status: 200,
    content_type: 'text/html',
    bytes: 120,
    sha256: 'b'.repeat(64),
    title: 'রিজার্ভ পাতা',
    chars: 80,
    truncated: false,
    matches: ['রিজার্ভ'],
  },
  text: 'রিজার্ভ সংক্রান্ত লেখা',
});

type Report = Record<string, unknown> & {
  outcome: string;
  checks: { result: string; assertion: string; evidence_id: string | null; mandatory: boolean }[];
  changes: Record<string, unknown>[];
  sources: Record<string, unknown>[];
  errors: { code: string }[];
  unknowns: unknown[];
  usage_estimate: Record<string, number>;
};
const reportOf = async (id: string) => {
  const r = await owner('GET', `/api/v1/tasks/${id}/report`);
  expect(r.status).toBe(200);
  return r.data?.report as Report;
};
const taskRow = (id: string) =>
  row('SELECT status, error_code, revision, fence, reconciliation_required FROM tasks WHERE id = ?1', id);

describe('finalize and report v1', () => {
  it('completed only when every check passed: files, sources, checks and numbers from persisted rows', async () => {
    answers = [plan(LIST, READ, WRITE, WEB), MODEL_SUMMARY];
    const t = await queuedTask(WRITE_POLICY);
    const out = await runOneTask(loopDeps(t, fakeExecutor({ 'web.read_public': webOk })));
    expect(out.finalized).toEqual({ status: 'completed', outcome: 'completed' });
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'completed', error_code: null });
    const r = await reportOf(t.taskId);
    expect(r).toMatchObject({
      schema_version: 1,
      task_id: t.taskId,
      outcome: 'completed',
      summary_source: 'model',
    });
    expect(r.checks.map((c) => [c.assertion, c.result, c.mandatory])).toEqual([
      ['min_entries', 'passed', true],
      ['text_contains', 'passed', true],
      ['file_created', 'passed', true],
      ['text_contains', 'passed', true],
    ]);
    const ids = (
      await all('SELECT id FROM step_attempts WHERE task_id = ?1 ORDER BY created_at', t.taskId)
    ).map((a) => a.id);
    expect(r.checks.map((c) => c.evidence_id)).toEqual(ids);
    expect(r.changes).toEqual([
      {
        device: { id: t.deviceId, name: 'অফিস PC' },
        workspace: 'ws-accounts',
        relative_path: 'রিপোর্ট/সারাংশ.txt',
        sha256: await sha256Hex(REPORT),
        bytes: enc.encode(REPORT).byteLength,
        reconciled: false,
        location: 'local_device',
      },
    ]);
    expect(r.sources).toEqual([
      {
        url: 'https://example.org/reserve',
        final_url: 'https://example.org/reserve?lang=bn',
        retrieved_at: expect.any(String),
        title: 'রিজার্ভ পাতা',
        status: 'retrieved',
      },
    ]);
    const task = await row(
      'SELECT model_attempts, tool_attempts, active_ms, started_at, finished_at FROM tasks WHERE id = ?1',
      t.taskId,
    );
    expect(r.usage_estimate).toMatchObject({
      model_calls: task?.model_attempts,
      tool_attempts: task?.tool_attempts,
      active_ms: task?.active_ms,
    });
    expect([r.started_at, r.finished_at]).toEqual([task?.started_at, task?.finished_at]);
    expect(r.errors).toEqual([]);
    expect(r.unknowns).toEqual([]);
    // Task detail carries the report summary; the event timeline ends with the outcome.
    const detail = await owner('GET', `/api/v1/tasks/${t.taskId}`);
    expect(detail.data?.report).toMatchObject({ outcome: 'completed', summary_source: 'model' });
    const last = await row(
      'SELECT kind, payload_json FROM task_events WHERE task_id = ?1 ORDER BY seq DESC LIMIT 1',
      t.taskId,
    );
    expect(last).toEqual({ kind: 'task.completed', payload_json: '{"outcome":"completed"}' });
  });

  it('a failed check never completes, whatever the model says; with other progress it is partial', async () => {
    const miss = { ...READ, checks: [{ type: 'text_contains', value: 'অনুপস্থিত শব্দ' }] };
    answers = [plan(miss), MODEL_SUMMARY];
    const a = await queuedTask(WRITE_POLICY);
    const outA = await runOneTask(loopDeps(a, fakeExecutor()));
    expect(outA.finalized).toEqual({ status: 'failed', outcome: 'failed' });
    expect(await taskRow(a.taskId)).toMatchObject({ status: 'failed', error_code: 'CHECKS_FAILED' });
    const rA = await reportOf(a.taskId);
    expect(rA.checks).toEqual([expect.objectContaining({ assertion: 'text_contains', result: 'failed' })]);
    expect(rA.summary_source).toBe('model'); // the draft stays labeled; it decides nothing
    await env.DB.prepare('DELETE FROM tasks WHERE id = ?1').bind(a.taskId).run();

    answers = [plan(LIST, miss), MODEL_SUMMARY];
    const b = await queuedTask(WRITE_POLICY);
    const outB = await runOneTask(loopDeps(b, fakeExecutor()));
    expect(outB.finalized).toEqual({ status: 'failed', outcome: 'partial' });
    expect(await taskRow(b.taskId)).toMatchObject({ status: 'failed', error_code: 'CHECKS_INCOMPLETE' });
  });

  it('a failed step and a step that never ran are errors in the report, not completed', async () => {
    answers = [plan(LIST, WEB), MODEL_SUMMARY];
    const t = await queuedTask(WRITE_POLICY);
    const out = await runOneTask(loopDeps(t, fakeExecutor())); // web fails: CAPABILITY_UNAVAILABLE
    expect(out.finalized).toEqual({ status: 'failed', outcome: 'partial' });
    const r = await reportOf(t.taskId);
    expect(r.errors).toEqual([expect.objectContaining({ code: 'CAPABILITY_UNAVAILABLE' })]);
    expect(r.sources).toEqual([expect.objectContaining({ status: 'retrieval_failed', retrieved_at: null })]);
  });

  it('an answer with no verified step is partial, never completed', async () => {
    answers = [MODEL_SUMMARY];
    const t = await queuedTask();
    const out = await runOneTask(loopDeps(t, fakeExecutor()));
    expect(out.finalized).toEqual({ status: 'failed', outcome: 'partial' });
    expect(await taskRow(t.taskId)).toMatchObject({ error_code: 'NO_VERIFIED_STEPS' });
    expect((await reportOf(t.taskId)).checks).toEqual([]);
  });

  it('an unknown effect anywhere in the task gives outcome unknown, even after the owner checked', async () => {
    answers = [plan(WRITE), FINAL];
    const t = await queuedTask(WRITE_POLICY);
    const ex = fakeExecutor({
      'files.write_new': () => ({
        state: 'unknown',
        receipt: { tool: 'files.write_new', reconciliation: 'conflict' },
      }),
    });
    expect((await runOneTask(loopDeps(t, ex))).outcome).toBe('outcome_unknown');
    const task = await taskRow(t.taskId);
    expect(
      (
        await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, {
          expected_revision: task?.revision,
          reconciliation_ack: true,
        })
      ).status,
    ).toBe(200);
    answers = [plan(LIST), FINAL];
    const out = await runOneTask(loopDeps(t, fakeExecutor()));
    expect(out.finalized).toEqual({ status: 'failed', outcome: 'unknown' });
    const r = await reportOf(t.taskId);
    expect(r.unknowns).toEqual([expect.objectContaining({ reason: 'conflict' })]);
    expect(r.reconciliation_required).toBe(true);
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'failed', error_code: 'UNKNOWN_EFFECTS' });
  });
});

describe('deterministic fallback', () => {
  it('without a model summary the same report is built by code', async () => {
    answers = [plan(LIST)];
    const t = await queuedTask();
    const out = await runOneTask(loopDeps(t, fakeExecutor()));
    expect(out.outcome).toBe('budget_exhausted');
    const r = await reportOf(t.taskId);
    expect(r.summary_source).toBe('deterministic');
    expect(r.summary).toBe(
      `Outcome: partial. Checks passed: ${r.checks.filter((c) => c.result === 'passed').length} of ${r.checks.length}. Files created: 0. Sources retrieved: 0. Errors: 0. Unknown outcomes: 0.`,
    );
  });

  it('a task cancelled while queued, or whose cancel was never acknowledged, still gets its report', async () => {
    const q = await queuedTask();
    const task = await taskRow(q.taskId);
    expect(
      (await owner('POST', `/api/v1/tasks/${q.taskId}/cancel`, { expected_revision: task?.revision })).status,
    ).toBe(200);
    expect(await reportOf(q.taskId)).toMatchObject({
      outcome: 'cancelled',
      summary_source: 'deterministic',
      checks: [],
    });
    await env.DB.prepare('DELETE FROM tasks').run();

    answers = [plan(WRITE), FINAL];
    const t = await queuedTask();
    // Approval never comes; the owner cancels and the computer is gone before acknowledging.
    const d = loopDeps(t, fakeExecutor(), {
      wait: async () => {
        throw new TypeError('computer went offline');
      },
    });
    await runOneTask(d);
    const tr = await taskRow(t.taskId);
    await owner('POST', `/api/v1/tasks/${t.taskId}/cancel`, { expected_revision: tr?.revision });
    clock += AGENT_LIMITS.taskLeaseMs + 1;
    const r = await reportOf(t.taskId);
    expect(r).toMatchObject({ outcome: 'cancelled', reconciliation_required: true });
    expect(r.checks).toEqual([expect.objectContaining({ result: 'unknown', evidence_id: null })]);
  });
});

describe('finalize contract', () => {
  async function running(steps: unknown[] = [LIST]) {
    answers = [plan(...steps)];
    const t = await queuedTask(WRITE_POLICY);
    const claim = await device(t.token, '/api/v1/device/claim', { claim_id: crypto.randomUUID() });
    const fence = Number(claim.data?.fence);
    const finalize = async (over: Record<string, unknown> = {}) => {
      const task = await taskRow(t.taskId);
      return device(t.token, `/api/v1/device/tasks/${t.taskId}/finalize`, {
        fence,
        expected_revision: task?.revision,
        report: { ended: 'final_answer', summary: 'শেষ' },
        ...over,
      });
    };
    return { ...t, fence, finalize };
  }

  it('refuses a malformed body, a stale fence and a stale revision; a non-final ending ignores the summary', async () => {
    const r = await running();
    expect((await r.finalize({ extra: 1 })).code).toBe('VALIDATION');
    expect((await r.finalize({ report: { ended: 'final_answer', summary: 'x'.repeat(4001) } })).code).toBe(
      'VALIDATION',
    );
    expect((await r.finalize({ report: { ended: 'done', summary: null } })).code).toBe('VALIDATION');
    expect(
      (await r.finalize({ report: { ended: 'final_answer', summary: null, outcome: 'completed' } })).code,
    ).toBe('VALIDATION');
    expect((await r.finalize({ fence: r.fence + 1 })).code).toBe('STALE_FENCE');
    expect((await r.finalize({ expected_revision: 99 })).code).toBe('REVISION_CONFLICT');
    expect(await taskRow(r.taskId)).toMatchObject({ status: 'running' });
    // A summary offered with any ending other than the final answer is not used.
    expect(await r.finalize({ report: { ended: 'budget_exhausted', summary: 'সব সফল' } })).toMatchObject({
      status: 200,
      data: { status: 'failed', outcome: 'failed' },
    });
    expect((await reportOf(r.taskId)).summary_source).toBe('deterministic');
  });

  it('refuses while a step result is still missing, then closes; a repeat after success answers the same', async () => {
    const r = await running([LIST]);
    const callId = crypto.randomUUID();
    await device(r.token, `/api/v1/device/tasks/${r.taskId}/model`, {
      call_id: callId,
      fence: r.fence,
      expected_revision: 1,
      provider_id: 'openrouter',
      model_id: MODEL,
      messages: [{ role: 'user', content: 'দেখো' }],
    });
    const p = await device(r.token, `/api/v1/device/tasks/${r.taskId}/plan`, {
      fence: r.fence,
      expected_revision: 1,
      call_id: callId,
    });
    const step = (p.data?.steps as { id: string; action_hash: string }[])[0];
    const attemptId = crypto.randomUUID();
    await device(r.token, `/api/v1/device/tasks/${r.taskId}/steps/${String(step?.id)}/authorize`, {
      fence: r.fence,
      attempt_id: attemptId,
      action_hash: step?.action_hash,
      policy_revision: await policyRevision(),
    });
    expect(await r.finalize()).toMatchObject({ status: 409, code: 'OUTCOME_UNKNOWN' });
    await device(r.token, `/api/v1/device/tasks/${r.taskId}/steps/${String(step?.id)}/result`, {
      fence: r.fence,
      attempt_id: attemptId,
      state: 'succeeded',
      receipt: {
        tool: 'files.list',
        workspace_id: 'ws-accounts',
        path: 'বিক্রি',
        entries: [{ name: 'ক.csv', kind: 'file', bytes: 1 }],
        truncated: false,
      },
    });
    const first = await r.finalize();
    expect(first).toMatchObject({ status: 200, data: { status: 'completed', outcome: 'completed' } });
    const again = await device(r.token, `/api/v1/device/tasks/${r.taskId}/finalize`, {
      fence: r.fence,
      expected_revision: 0,
      report: { ended: 'final_answer', summary: 'অন্য কথা' },
    });
    expect(again).toMatchObject({
      status: 200,
      data: { status: 'completed', outcome: 'completed', replayed: true },
    });
    expect((await reportOf(r.taskId)).summary).toBe('শেষ');
    expect(await row('SELECT count(*) AS n FROM task_reports WHERE task_id = ?1', r.taskId)).toEqual({
      n: 1,
    });
  });

  it('the report is not available before the task is final', async () => {
    const r = await running();
    expect((await owner('GET', `/api/v1/tasks/${r.taskId}/report`)).status).toBe(404);
    expect((await owner('GET', `/api/v1/tasks/${r.taskId}/export-report`)).status).toBe(404);
  });
});

describe('budgets, events and the download', () => {
  it('receipts at their cap still leave room for the report: evidence stays within 256 KiB', async () => {
    answers = [plan(LIST, LIST, LIST), FINAL];
    const t = await queuedTask();
    const big = (s: StepExecution): ExecOutcome => ({
      state: 'succeeded',
      receipt: {
        tool: 'files.list',
        workspace_id: 'ws-accounts',
        path: (s.action.args as { path: string }).path,
        entries: Array.from({ length: 200 }, (_, i) => ({
          name: `${'n'.repeat(250)}${String(i).padStart(3, '0')}`,
          kind: 'file',
          bytes: 1,
        })),
        truncated: false,
      },
    });
    const out = await runOneTask(loopDeps(t, fakeExecutor({ 'files.list': big })));
    expect(out.finalized).toEqual({ status: 'completed', outcome: 'completed' });
    const rep = await row(
      'SELECT evidence_bytes, length(CAST(report_json AS BLOB)) AS report_bytes FROM task_reports WHERE task_id = ?1',
      t.taskId,
    );
    const receipts = await row(
      'SELECT sum(length(CAST(receipt_json AS BLOB))) AS n FROM step_attempts WHERE task_id = ?1',
      t.taskId,
    );
    expect(Number(rep?.evidence_bytes)).toBe(Number(receipts?.n) + Number(rep?.report_bytes));
    expect(Number(rep?.evidence_bytes)).toBeLessThanOrEqual(AGENT_LIMITS.reportMaxBytes);
    // The report lists names of nothing: entries stay in the receipts, not in the report.
    expect(Number(rep?.report_bytes)).toBeLessThan(8_192);
  });

  it('a task at every budget keeps a gap-free event sequence far below the 500-event cap', async () => {
    answers = [plan(...Array.from({ length: 12 }, () => LIST)), plan(LIST)];
    const t = await queuedTask();
    await runOneTask(loopDeps(t, fakeExecutor()));
    const ev = await all('SELECT seq FROM task_events WHERE task_id = ?1 ORDER BY seq', t.taskId);
    const seq = await row('SELECT event_seq FROM tasks WHERE id = ?1', t.taskId);
    expect(ev.map((e) => e.seq)).toEqual(Array.from({ length: ev.length }, (_, i) => i + 1));
    expect(ev.length).toBe(seq?.event_seq);
    expect(ev.length).toBeLessThan(AGENT_LIMITS.eventsBeforeCompaction);
  });

  it('the download is the versioned report only: no credentials, tokens, emails or file content', async () => {
    answers = [plan(READ, WRITE), MODEL_SUMMARY];
    const t = await queuedTask(WRITE_POLICY);
    await runOneTask(loopDeps(t, fakeExecutor()));
    const headers = new Headers({
      'cf-access-jwt-assertion': await signer.sign({ email: 'owner@example.com' }),
    });
    const res = await handleRequest(
      new Request(`${HOST}/api/v1/tasks/${t.taskId}/export-report`, { headers }),
      testEnv as typeof env,
      deps(),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="rar-ai-task-report-[0-9a-f]{8}-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    const text = await res.text();
    const doc = JSON.parse(text) as { format: string; format_version: number; report: Report };
    expect(doc).toMatchObject({
      format: 'rar-ai.task-report',
      format_version: 1,
      report: { task_id: t.taskId },
    });
    const cred = await row(
      'SELECT credential_hash, credential_prefix FROM devices WHERE id = ?1',
      t.deviceId,
    );
    for (const secret of [
      t.token,
      String(cred?.credential_hash),
      'mock-key',
      'owner@example.com',
      OWNER_SUB,
      CSV,
      REPORT,
      'rard_',
    ])
      expect(text).not.toContain(secret);
  });
});
