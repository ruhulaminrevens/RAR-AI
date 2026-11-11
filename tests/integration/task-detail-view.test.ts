/**
 * T41 — the owner task view behind the Agent UI (GET /api/v1/tasks/:id step views): the
 * approval state of each waiting step under the current policy revision, the exact text of
 * a file write, and a stale state once the permissions changed after the plan. Real Worker
 * and local D1, mocked provider, fake executor, synthetic data.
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
const policyRevision = async () =>
  Number((await row('SELECT revision FROM device_policies LIMIT 1'))?.revision);

async function approveOrReject(taskId: string, decision: 'approved' | 'rejected') {
  const s = await row(
    `SELECT s.id, s.action_hash, t.plan_revision, p.revision AS policy_revision FROM task_steps s
       JOIN tasks t ON t.id = s.task_id JOIN device_policies p ON p.device_id = t.device_id
      WHERE s.task_id = ?1 AND s.plan_revision = t.plan_revision AND s.status = 'proposed' ORDER BY s.ordinal LIMIT 1`,
    taskId,
  );
  const res = await owner('POST', `/api/v1/tasks/${taskId}/approvals`, {
    step_id: s?.id,
    action_hash: s?.action_hash,
    plan_revision: s?.plan_revision,
    policy_revision: s?.policy_revision,
    decision,
  });
  expect(res.status).toBe(201);
}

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

type View = {
  device_policy_revision: number;
  steps: {
    id: string;
    tool_id: string;
    content?: string;
    status: string;
    approval: null | {
      state: string;
      action_hash: string;
      policy_revision: number;
      plan_revision: number;
      expires_at: number | null;
    };
  }[];
};
const view = async (id: string) => {
  const r = await owner('GET', `/api/v1/tasks/${id}`);
  expect(r.status).toBe(200);
  return r.data as unknown as View;
};

describe('task detail step views', () => {
  it('a waiting write shows its exact text and needs approval; a step in the standing grant does not', async () => {
    answers = [plan(LIST, WRITE), FINAL];
    const t = await queuedTask();
    let seen: View | null = null;
    await runOneTask(
      loopDeps(t, fakeExecutor(), {
        wait: async (ms) => {
          clock += ms;
          seen ??= await view(t.taskId);
          await approveOrReject(t.taskId, 'approved');
        },
      }),
    );
    const v = seen as unknown as View;
    expect(v.device_policy_revision).toBe(await policyRevision());
    const [list, write] = v.steps;
    expect(list).toMatchObject({ tool_id: 'files.list', status: 'succeeded', approval: null });
    expect(list?.content).toBeUndefined();
    expect(write).toMatchObject({ tool_id: 'files.write_new', status: 'proposed', content: REPORT });
    expect(write?.approval).toMatchObject({
      state: 'needed',
      policy_revision: await policyRevision(),
      expires_at: null,
    });
    const stored = await row('SELECT action_hash FROM task_steps WHERE id = ?1', write?.id);
    expect(write?.approval?.action_hash).toBe(stored?.action_hash);
  });

  it('after a decision the step shows approved (with its expiry) or rejected', async () => {
    answers = [plan(WRITE)];
    const t = await queuedTask();
    const states: (string | undefined)[] = [];
    let n = 0;
    await runOneTask(
      loopDeps(t, fakeExecutor(), {
        wait: async (ms) => {
          clock += ms;
          n += 1;
          if (n === 1) {
            await approveOrReject(t.taskId, 'rejected');
            const v = await view(t.taskId);
            states.push(v.steps[0]?.approval?.state);
          }
        },
      }),
    );
    expect(states).toEqual(['rejected']);

    await env.DB.prepare('DELETE FROM tasks').run();
    answers = [plan(WRITE)];
    const t2 = await queuedTask();
    const before = await (async () => {
      // Plan only: claim, model, plan — then approve and read the view before any permit.
      const claim = await device(t2.token, '/api/v1/device/claim', { claim_id: crypto.randomUUID() });
      const fence = Number(claim.data?.fence);
      const callId = crypto.randomUUID();
      await device(t2.token, `/api/v1/device/tasks/${t2.taskId}/model`, {
        call_id: callId,
        fence,
        expected_revision: 1,
        provider_id: 'openrouter',
        model_id: MODEL,
        messages: [{ role: 'user', content: 'লেখো' }],
      });
      await device(t2.token, `/api/v1/device/tasks/${t2.taskId}/plan`, {
        fence,
        expected_revision: 1,
        call_id: callId,
      });
      await approveOrReject(t2.taskId, 'approved');
      return view(t2.taskId);
    })();
    expect(before.steps[0]?.approval).toMatchObject({
      state: 'approved',
      expires_at: clock + AGENT_LIMITS.approvalTtlMs,
    });
  });

  it('a permission change after the plan makes a waiting step stale (not approvable)', async () => {
    answers = [plan(WRITE)];
    const t = await queuedTask();
    const claim = await device(t.token, '/api/v1/device/claim', { claim_id: crypto.randomUUID() });
    const fence = Number(claim.data?.fence);
    const callId = crypto.randomUUID();
    await device(t.token, `/api/v1/device/tasks/${t.taskId}/model`, {
      call_id: callId,
      fence,
      expected_revision: 1,
      provider_id: 'openrouter',
      model_id: MODEL,
      messages: [{ role: 'user', content: 'লেখো' }],
    });
    await device(t.token, `/api/v1/device/tasks/${t.taskId}/plan`, {
      fence,
      expected_revision: 1,
      call_id: callId,
    });
    expect((await view(t.taskId)).steps[0]?.approval?.state).toBe('needed');
    // Text that no longer matches the approved hash is never shown for approval.
    expect((await view(t.taskId)).steps[0]?.content).toBe(REPORT);
    await env.DB.prepare('UPDATE task_model_calls SET result_json = replace(result_json, ?1, ?2)')
      .bind(REPORT, 'অন্য লেখা')
      .run();
    expect((await view(t.taskId)).steps[0]?.content).toBeUndefined();
    const rev = await policyRevision();
    const patched = await owner('PATCH', `/api/v1/devices/${t.deviceId}/policy`, {
      expected_revision: rev,
      rules: { ...POLICY, web_origins: [] },
    });
    expect(patched.status).toBe(200);
    const v = await view(t.taskId);
    expect(v.device_policy_revision).toBe(rev + 1);
    expect(v.steps[0]?.approval).toMatchObject({ state: 'stale', policy_revision: rev + 1 });
  });

  it('an approval that has expired is no longer valid: the step needs the owner again and gets no permit', async () => {
    answers = [plan(WRITE)];
    const t = await queuedTask();
    const claim = await device(t.token, '/api/v1/device/claim', { claim_id: crypto.randomUUID() });
    const fence = Number(claim.data?.fence);
    const callId = crypto.randomUUID();
    await device(t.token, `/api/v1/device/tasks/${t.taskId}/model`, {
      call_id: callId,
      fence,
      expected_revision: 1,
      provider_id: 'openrouter',
      model_id: MODEL,
      messages: [{ role: 'user', content: 'লেখো' }],
    });
    const p = await device(t.token, `/api/v1/device/tasks/${t.taskId}/plan`, {
      fence,
      expected_revision: 1,
      call_id: callId,
    });
    await approveOrReject(t.taskId, 'approved');
    expect((await view(t.taskId)).steps[0]?.approval?.state).toBe('approved');
    clock += AGENT_LIMITS.approvalTtlMs + 1;
    expect((await view(t.taskId)).steps[0]?.approval?.state).toBe('needed');
    const step = (p.data?.steps as { id: string; action_hash: string }[])[0];
    const r = await device(t.token, `/api/v1/device/tasks/${t.taskId}/steps/${String(step?.id)}/authorize`, {
      fence,
      attempt_id: crypto.randomUUID(),
      action_hash: step?.action_hash,
      policy_revision: await policyRevision(),
    });
    expect(r.status).toBe(409);
    expect(await row('SELECT count(*) AS n FROM step_attempts WHERE task_id = ?1', t.taskId)).toEqual({
      n: 0,
    });
  });
});
