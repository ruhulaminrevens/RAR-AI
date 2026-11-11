/**
 * T41b — owner input (POST /api/v1/tasks/:id/input, owner decision 2026-11-07: its own
 * column, up to 6,000 characters). Real Worker and local D1, mocked provider, fake executor,
 * synthetic data. The instruction reaches the model with the command on the next run, moves
 * the plan revision on (an older plan and its approvals can never be released) and never
 * runs anything by itself.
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

const input = (id: string, body: Record<string, unknown>) => owner('POST', `/api/v1/tasks/${id}/input`, body);
const rev = async (id: string) =>
  Number((await row('SELECT revision FROM tasks WHERE id = ?1', id))?.revision);
const INSTRUCTION = 'শুধু অক্টোবরের ফাইল দেখো, সেপ্টেম্বরের নয়।';

describe('owner input', () => {
  it('validates the body: text required, at most 6,000 characters (Bengali included), no extra keys', async () => {
    const t = await queuedTask();
    const r = await rev(t.taskId);
    expect((await input(t.taskId, { expected_revision: r, text: '   ' })).code).toBe('VALIDATION');
    expect((await input(t.taskId, { expected_revision: r, text: 'ক'.repeat(6001) })).code).toBe('VALIDATION');
    expect((await input(t.taskId, { expected_revision: r, text: 'x', extra: 1 })).code).toBe('VALIDATION');
    expect((await input(t.taskId, { text: 'x' })).code).toBe('VALIDATION');
    const ok = await input(t.taskId, { expected_revision: r, text: 'ক'.repeat(6000) });
    expect(ok).toMatchObject({ status: 200, data: { status: 'queued', revision: r + 1 } });
    // The column itself refuses more than 6,000 characters.
    await expect(
      env.DB.prepare('UPDATE tasks SET owner_input = ?1 WHERE id = ?2')
        .bind('ক'.repeat(6001), t.taskId)
        .run(),
    ).rejects.toThrow();
  });

  it('a queued task keeps the instruction; the next run sends it to the model with the command', async () => {
    const t = await queuedTask();
    const r = await rev(t.taskId);
    const res = await input(t.taskId, { expected_revision: r, text: INSTRUCTION });
    expect(res.status).toBe(200);
    const task = await row('SELECT plan_revision, revision, owner_input FROM tasks WHERE id = ?1', t.taskId);
    expect(task).toEqual({ plan_revision: 1, revision: r + 1, owner_input: INSTRUCTION });
    const ev = await row(
      "SELECT payload_json FROM task_events WHERE task_id = ?1 AND kind = 'task.owner_input'",
      t.taskId,
    );
    expect(JSON.parse(String(ev?.payload_json))).toEqual({ chars: [...INSTRUCTION].length });
    expect(String(ev?.payload_json)).not.toContain('অক্টোবর'); // the text is not copied into events
    const detail = await owner('GET', `/api/v1/tasks/${t.taskId}`);
    expect(detail.data).toMatchObject({ owner_input: INSTRUCTION, owner_input_at: clock });
    answers = [FINAL];
    await runOneTask(loopDeps(t, fakeExecutor()));
    const first = upstreamBodies[0]?.messages.find((m) => m.role === 'user')?.content ?? '';
    expect(first).toContain('বিক্রি ফোল্ডারের অক্টোবরের ফাইল দেখে সারাংশ লেখো');
    expect(first).toContain(`Added instruction from the owner:\n${INSTRUCTION}`);
  });

  it('only while the task is not running and not final; stale revision refused; a later one replaces it', async () => {
    const t = await queuedTask();
    expect((await input(t.taskId, { expected_revision: 99, text: 'x' })).code).toBe('REVISION_CONFLICT');
    await device(t.token, '/api/v1/device/claim', { claim_id: crypto.randomUUID() });
    expect((await input(t.taskId, { expected_revision: await rev(t.taskId), text: 'x' })).code).toBe(
      'REVISION_CONFLICT',
    );
    expect(await row('SELECT owner_input FROM tasks WHERE id = ?1', t.taskId)).toEqual({ owner_input: null });
    const other = await queuedTask();
    await input(other.taskId, { expected_revision: await rev(other.taskId), text: 'প্রথম' });
    await input(other.taskId, { expected_revision: await rev(other.taskId), text: 'দ্বিতীয়' });
    expect(await row('SELECT owner_input FROM tasks WHERE id = ?1', other.taskId)).toEqual({
      owner_input: 'দ্বিতীয়',
    });
    expect(
      await input('0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e01', { expected_revision: 0, text: 'x' }),
    ).toMatchObject({
      status: 404,
    });
  });

  it('refused while an outcome is unknown; after the owner checked, it is accepted', async () => {
    answers = [plan(WRITE), FINAL];
    const t = await queuedTask({
      ...POLICY,
      workspaces: [{ id: 'ws-accounts', read: ['বিক্রি'], write_new: ['রিপোর্ট'] }],
    });
    const ex = fakeExecutor({
      'files.write_new': () => ({
        state: 'unknown',
        receipt: { tool: 'files.write_new', reconciliation: 'conflict' },
      }),
    });
    expect((await runOneTask(loopDeps(t, ex))).outcome).toBe('outcome_unknown');
    expect((await input(t.taskId, { expected_revision: await rev(t.taskId), text: 'x' })).code).toBe(
      'OUTCOME_UNKNOWN',
    );
    await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, {
      expected_revision: await rev(t.taskId),
      reconciliation_ack: true,
    });
    expect(
      (await input(t.taskId, { expected_revision: await rev(t.taskId), text: INSTRUCTION })).status,
    ).toBe(200);
  });

  it('a plan waiting for approval is dropped: its approval and permit can never be used', async () => {
    answers = [plan(WRITE)];
    const t = await queuedTask();
    let step: Record<string, unknown> | null = null;
    // Stop the loop at the approval wait (the computer goes away); the lease then ends.
    await runOneTask(
      loopDeps(t, fakeExecutor(), {
        wait: async () => {
          step = await row(
            'SELECT s.id, s.action_hash, t.plan_revision, t.fence FROM task_steps s JOIN tasks t ON t.id = s.task_id WHERE s.task_id = ?1',
            t.taskId,
          );
          throw new TypeError('offline');
        },
      }),
    );
    clock += AGENT_LIMITS.taskLeaseMs + 1;
    expect((await owner('GET', `/api/v1/tasks/${t.taskId}`)).status).toBe(200);
    // Lease expired mid-run: needs_input with reconciliation; the owner checks, then adds input.
    await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, {
      expected_revision: await rev(t.taskId),
      reconciliation_ack: true,
    });
    const s = step as unknown as { id: string; action_hash: string; plan_revision: number };
    expect(
      (await input(t.taskId, { expected_revision: await rev(t.taskId), text: INSTRUCTION })).status,
    ).toBe(200);
    const detail = await owner('GET', `/api/v1/tasks/${t.taskId}`);
    expect(detail.data?.steps).toEqual([]);
    expect(detail.data?.plan_revision).toBe(s.plan_revision + 1);
    const approve = await owner('POST', `/api/v1/tasks/${t.taskId}/approvals`, {
      step_id: s.id,
      action_hash: s.action_hash,
      plan_revision: s.plan_revision,
      policy_revision: await policyRevision(),
      decision: 'approved',
    });
    expect(approve.status).toBe(409);
    // The next run re-plans with the instruction; the old step never runs.
    answers = [FINAL];
    const ex = fakeExecutor();
    const out = await runOneTask(loopDeps(t, ex));
    expect(out.outcome).toBe('final_answer');
    expect(ex.runs).toHaveLength(0);
  });
});
