/**
 * T39 — restart recovery, unknown-outcome reconciliation and cancellation against the real
 * Worker and local D1 (mocked provider). The companion "dies" at each crash boundary of a
 * step (after the permit, after intent, after the write is published, after the journal
 * finished, after the result was sent but its acknowledgement was lost); recovery
 * (companion/src/recovery.ts) then reports what an in-memory journal and folder prove,
 * never running anything again. The real Node journal and file reconciliation are in
 * tests/unit/agent-recovery.test.ts. docs/04_TRD.md "Durable execution". Synthetic data.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { deviceApi, type DeviceApi } from '../../companion/src/api';
import type { JournalEntry, JournalState } from '../../companion/src/journal-types';
import {
  runOneTask,
  type ExecOutcome,
  type LocalProfile,
  type LoopDeps,
  type StepExecution,
} from '../../companion/src/loop';
import { recoverPending, type RecoverySource } from '../../companion/src/recovery';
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
const OUT_PATH = 'রিপোর্ট/সারাংশ.txt';

type CrashPoint =
  'after_permit' | 'after_intent' | 'after_publish' | 'after_finish' | 'after_result' | 'none';

class Crash extends Error {}

/**
 * The computer's side in memory: a journal with the same states as companion/src/journal.ts
 * and one folder. `crashAt` makes the process "die" at that boundary of the first write.
 */
function computer(crashAt: CrashPoint) {
  const journal = new Map<string, JournalEntry>();
  const disk = new Map<string, string>();
  const runs: StepExecution[] = [];
  let crashed = false;
  const k = (e: { taskId: string; stepId: string; attemptId: string }) =>
    `${e.taskId}/${e.stepId}/${e.attemptId}`;
  const set = (s: StepExecution, state: JournalState, receipt: Record<string, unknown> | null = null) => {
    const prev = journal.get(k(s));
    journal.set(k(s), {
      taskId: s.taskId,
      stepId: s.stepId,
      attemptId: s.attemptId,
      actionHash: s.actionHash,
      fence: s.fence,
      state,
      relativeArtifactPath: null,
      receipt: receipt ?? prev?.receipt ?? null,
      action: { tool_id: s.action.tool_id, args: s.action.args as unknown as Record<string, unknown> },
      acknowledgedAt: null,
      updatedAt: clock,
    });
  };
  const die = (point: CrashPoint) => {
    if (!crashed && crashAt === point) {
      crashed = true;
      throw new Crash(point);
    }
  };
  const writeReceipt = async (args: Record<string, unknown>, reconciled: boolean) => ({
    tool: 'files.write_new',
    workspace_id: args.workspace_id,
    path: args.path,
    bytes: args.content_bytes,
    sha256: args.content_sha256,
    reconciled,
  });
  const executor = {
    runs,
    async run(s: StepExecution): Promise<ExecOutcome> {
      runs.push(s);
      set(s, 'authorized');
      die('after_permit');
      set(s, 'intent');
      die('after_intent');
      const a = s.action;
      let receipt: Record<string, unknown>;
      if (a.tool_id === 'files.write_new') {
        if (disk.has(a.args.path)) {
          set(s, 'unknown', { tool: a.tool_id, error: 'WRITE_CONFLICT' });
          return { state: 'unknown', receipt: { tool: a.tool_id, error: 'WRITE_CONFLICT' } };
        }
        disk.set(a.args.path, s.content ?? '');
        die('after_publish');
        receipt = await writeReceipt(a.args as unknown as Record<string, unknown>, false);
      } else if (a.tool_id === 'files.list') {
        receipt = {
          tool: a.tool_id,
          workspace_id: a.args.workspace_id,
          path: a.args.path,
          entries: [],
          truncated: false,
        };
      } else {
        receipt = { tool: a.tool_id, error: 'CAPABILITY_UNAVAILABLE' };
      }
      set(s, 'finished', receipt);
      die('after_finish');
      return { state: 'succeeded', receipt };
    },
    acknowledge(key: { taskId: string; stepId: string; attemptId: string }) {
      const e = journal.get(k(key));
      if (e) journal.set(k(key), { ...e, acknowledgedAt: clock });
    },
  };
  /** Same proofs as nodeRecoverySource, on the in-memory folder. */
  const source: RecoverySource = {
    pending: () => [...journal.values()].filter((e) => e.acknowledgedAt === null),
    acknowledge: (e) => executor.acknowledge(e),
    reconcile(e) {
      const tool = e.action?.tool_id ?? '';
      const args = e.action?.args ?? {};
      const close = (state: JournalState, receipt: Record<string, unknown>) =>
        journal.set(k(e), { ...e, state, receipt });
      if (e.state === 'authorized') {
        close('unknown', { tool, reconciliation: 'not_started' });
        return { state: 'failed', receipt: { tool, reconciliation: 'not_started' } };
      }
      if (e.state === 'intent' && tool === 'files.write_new') {
        const onDisk = disk.get(String(args.path));
        if (onDisk === undefined) {
          close('unknown', { tool, reconciliation: 'not_done' });
          return { state: 'failed', receipt: { tool, reconciliation: 'not_done' } };
        }
        return { state: 'unknown', receipt: { tool, reconciliation: 'conflict' } }; // filled below
      }
      if (e.state === 'finished' && e.receipt) return { state: 'succeeded', receipt: e.receipt };
      if (e.state === 'unknown' && e.receipt) return { state: 'unknown', receipt: e.receipt };
      return null;
    },
  };
  // An exact file after an interrupted write reconciles as done (needs the async hash).
  const reconcileExact = async (e: JournalEntry) => {
    const args = e.action?.args ?? {};
    const onDisk = disk.get(String(args.path));
    if (e.state === 'intent' && onDisk !== undefined && (await sha256Hex(onDisk)) === args.content_sha256) {
      const receipt = await writeReceipt(args, true);
      journal.set(k(e), { ...e, state: 'finished', receipt });
    }
  };
  return {
    executor,
    disk,
    journal,
    source,
    async recover(api: DeviceApi) {
      for (const e of source.pending()) await reconcileExact(e);
      return recoverPending(source, api);
    },
  };
}

function apiFor(t: { token: string }): DeviceApi {
  return deviceApi(
    async (url, init) => handleRequest(new Request(url, init), testEnv as typeof env, deps()),
    HOST,
    async () => t.token,
  );
}

/** Runs the task until the process dies at `crashAt`, then lets the lease run out. */
async function crashRun(crashAt: CrashPoint, steps: unknown[] = [WRITE], over: Partial<LoopDeps> = {}) {
  answers = [plan(...steps), FINAL];
  const t = await queuedTask(WRITE_POLICY);
  const pc = computer(crashAt);
  const d = loopDeps(t, pc.executor, over);
  if (crashAt === 'after_result') {
    const api = d.api;
    let lost = false;
    d.api = {
      ...api,
      result: async (...a) => {
        const r = await api.result(...a);
        if (!lost) {
          lost = true;
          throw new Crash('ack lost');
        }
        return r;
      },
    };
  }
  const out = await runOneTask(d);
  return { t, pc, out, api: apiFor(t) };
}

const expireLease = () => {
  clock += AGENT_LIMITS.taskLeaseMs + 1;
};
/** The owner's next read runs the coordinator tick (no always-on process). */
const ownerLooks = async (id: string) => expect((await owner('GET', `/api/v1/tasks/${id}`)).status).toBe(200);
const taskRow = (id: string) =>
  row('SELECT status, reconciliation_required, fence, revision FROM tasks WHERE id = ?1', id);
const attempts = (id: string) =>
  all('SELECT state, receipt_json FROM step_attempts WHERE task_id = ?1 ORDER BY created_at', id);
const kinds = async (id: string) =>
  (await all('SELECT kind FROM task_events WHERE task_id = ?1 ORDER BY seq', id)).map((e) => e.kind);

describe('restart recovery at each crash boundary (no replay)', () => {
  it('died after the permit, before intent: reported not started; exact evidence clears the reconciliation', async () => {
    const { t, pc, out, api } = await crashRun('after_permit');
    expect(out).toMatchObject({ outcome: 'error', code: 'NETWORK' });
    expireLease();
    const rec = await pc.recover(api);
    expect(rec.items).toEqual([
      expect.objectContaining({ state: 'failed', outcome: 'reconciled', reconciliation_required: false }),
    ]);
    expect(pc.executor.runs).toHaveLength(1); // recovery ran nothing
    expect(pc.disk.size).toBe(0);
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'needs_input', reconciliation_required: 0 });
    expect(await attempts(t.taskId)).toEqual([
      { state: 'failed', receipt_json: '{"reconciliation":"not_started","tool":"files.write_new"}' },
    ]);
    expect(await kinds(t.taskId)).toEqual(
      expect.arrayContaining(['task.lease_expired', 'step.reconciled', 'task.reconciled']),
    );
    // Nothing is left to check: a plain resume (no acknowledgement) is accepted.
    const task = await taskRow(t.taskId);
    expect(
      (await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, { expected_revision: task?.revision })).status,
    ).toBe(200);
  });

  it('died after intent, before the write: nothing on disk, reported not done', async () => {
    const { t, pc, api } = await crashRun('after_intent');
    expireLease();
    const rec = await pc.recover(api);
    expect(rec.items[0]).toMatchObject({ state: 'failed', outcome: 'reconciled' });
    expect(pc.disk.has(OUT_PATH)).toBe(false);
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'needs_input', reconciliation_required: 0 });
    expect(await row('SELECT status, error_code FROM task_steps WHERE task_id = ?1', t.taskId)).toEqual({
      status: 'failed',
      error_code: 'not_done',
    });
  });

  it('died after publishing: the exact file reconciles as written once, without writing again', async () => {
    const { t, pc, api } = await crashRun('after_publish');
    expireLease();
    const rec = await pc.recover(api);
    expect(rec.items[0]).toMatchObject({
      state: 'succeeded',
      outcome: 'reconciled',
      reconciliation_required: false,
    });
    expect(pc.executor.runs).toHaveLength(1);
    const a = await attempts(t.taskId);
    expect(JSON.parse(String(a[0]?.receipt_json))).toMatchObject({
      reconciled: true,
      sha256: await sha256Hex(REPORT),
    });
    const ev = await row(
      "SELECT payload_json FROM task_events WHERE task_id = ?1 AND kind = 'step.reconciled'",
      t.taskId,
    );
    expect(JSON.parse(String(ev?.payload_json)).checks).toEqual([{ type: 'file_created', result: 'passed' }]);
  });

  it('died after the journal finished, before the result was sent: the stored receipt is sent', async () => {
    const { t, pc, api } = await crashRun('after_finish');
    expireLease();
    const rec = await pc.recover(api);
    expect(rec.items[0]).toMatchObject({ state: 'succeeded', outcome: 'reconciled' });
    expect(await taskRow(t.taskId)).toMatchObject({ reconciliation_required: 0 });
  });

  it('the result arrived but its acknowledgement was lost: the resend is acknowledged and changes nothing', async () => {
    const { t, pc, api } = await crashRun('after_result');
    expireLease();
    await ownerLooks(t.taskId);
    const before = await row('SELECT revision, event_seq FROM tasks WHERE id = ?1', t.taskId);
    const rec = await pc.recover(api);
    expect(rec.items[0]).toMatchObject({ state: 'succeeded', outcome: 'replayed' });
    expect(pc.source.pending()).toEqual([]);
    expect(await row('SELECT revision, event_seq FROM tasks WHERE id = ?1', t.taskId)).toEqual(before);
    // The run was interrupted (lease ran out) with no attempt open: the owner still confirms.
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'needs_input', reconciliation_required: 1 });
  });

  it('a quick restart while the lease is still live records the result normally', async () => {
    const { t, pc, api } = await crashRun('after_finish');
    const rec = await pc.recover(api);
    expect(rec.items[0]).toMatchObject({ state: 'succeeded', outcome: 'recorded' });
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'running', reconciliation_required: 0 });
  });

  it('a network failure during recovery keeps the attempt for the next start', async () => {
    const { t, pc, api } = await crashRun('after_finish');
    expireLease();
    const flaky: DeviceApi = {
      ...api,
      result: async () => {
        throw new TypeError('fetch failed');
      },
    };
    expect((await pc.recover(flaky)).items[0]).toMatchObject({ outcome: 'kept', code: 'NETWORK' });
    expect(pc.source.pending()).toHaveLength(1);
    expect((await pc.recover(api)).items[0]).toMatchObject({ outcome: 'reconciled' });
    expect(await taskRow(t.taskId)).toMatchObject({ reconciliation_required: 0 });
  });
});

describe('ambiguous effects need the owner', () => {
  it('a different file at the path stays unknown: resume needs the owner’s acknowledgement and nothing is replayed', async () => {
    answers = [plan(WRITE), FINAL];
    const t = await queuedTask(WRITE_POLICY);
    const pc = computer('after_intent');
    await runOneTask(loopDeps(t, pc.executor));
    pc.disk.set(OUT_PATH, 'অন্য কেউ লিখেছে'); // appeared while the companion was down
    expireLease();
    const rec = await pc.recover(apiFor(t));
    expect(rec.items[0]).toMatchObject({
      state: 'unknown',
      outcome: 'reconciled',
      reconciliation_required: true,
    });
    expect(pc.disk.get(OUT_PATH)).toBe('অন্য কেউ লিখেছে');
    const task = await taskRow(t.taskId);
    expect(task).toMatchObject({ status: 'needs_input', reconciliation_required: 1 });
    const plain = await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, {
      expected_revision: task?.revision,
    });
    expect(plain.status).toBe(409);
    const acked = await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, {
      expected_revision: task?.revision,
      reconciliation_ack: true,
    });
    expect(acked.status).toBe(200);
    expect(await attempts(t.taskId)).toEqual([
      { state: 'unknown', receipt_json: '{"reconciliation":"conflict","tool":"files.write_new"}' },
    ]);
  });

  it('once the owner has checked, late evidence is refused and the attempt stays unknown for good', async () => {
    const { t, pc, api } = await crashRun('after_publish');
    expireLease();
    await ownerLooks(t.taskId);
    const task = await taskRow(t.taskId);
    const acked = await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, {
      expected_revision: task?.revision,
      reconciliation_ack: true,
    });
    expect(acked.status).toBe(200);
    expect(await row('SELECT status, error_code FROM task_steps WHERE task_id = ?1', t.taskId)).toEqual({
      status: 'unknown',
      error_code: 'OWNER_CHECKED',
    });
    const rec = await pc.recover(api);
    expect(rec.items[0]).toMatchObject({ outcome: 'refused', code: 'STALE_FENCE' });
    expect(pc.source.pending()).toEqual([]);
    expect(await attempts(t.taskId)).toEqual([{ state: 'unknown', receipt_json: null }]);
    // The next claim gets a new fence; the old run's calls stay refused.
    const claim = await apiFor(t).claim(crypto.randomUUID());
    expect(claim?.fence).toBe(2);
  });

  it('evidence after a newer claim is refused (stale fence) without changing anything', async () => {
    const { t, pc, api } = await crashRun('after_permit');
    expireLease();
    await ownerLooks(t.taskId);
    const task = await taskRow(t.taskId);
    await owner('POST', `/api/v1/tasks/${t.taskId}/resume`, {
      expected_revision: task?.revision,
      reconciliation_ack: true,
    });
    await api.claim(crypto.randomUUID());
    const before = await row('SELECT revision, event_seq FROM tasks WHERE id = ?1', t.taskId);
    expect((await pc.recover(api)).items[0]).toMatchObject({ outcome: 'refused', code: 'STALE_FENCE' });
    expect(await row('SELECT revision, event_seq FROM tasks WHERE id = ?1', t.taskId)).toEqual(before);
  });
});

describe('cancellation', () => {
  it('cancel while a step is in flight: the computer dies, the lease ends as cancelled, evidence closes it', async () => {
    answers = [plan(WRITE), FINAL];
    const t = await queuedTask(WRITE_POLICY);
    const pc = computer('after_publish');
    const d = loopDeps(t, pc.executor);
    const api = d.api;
    d.api = {
      ...api,
      authorize: async (...a) => {
        const r = await api.authorize(...a);
        const task = await taskRow(t.taskId);
        expect(
          (await owner('POST', `/api/v1/tasks/${t.taskId}/cancel`, { expected_revision: task?.revision }))
            .status,
        ).toBe(200);
        return r;
      },
    };
    await runOneTask(d);
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'cancelling' });
    expireLease();
    // The owner's view settles the expired cancel; the effect is flagged until evidence comes.
    expect((await owner('GET', `/api/v1/tasks/${t.taskId}`)).status).toBe(200);
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'cancelled', reconciliation_required: 1 });
    const rec = await pc.recover(apiFor(t));
    expect(rec.items[0]).toMatchObject({
      state: 'succeeded',
      outcome: 'reconciled',
      reconciliation_required: false,
    });
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'cancelled', reconciliation_required: 0 });
    // A cancelled task never runs again: its later claim gets nothing.
    expect(await apiFor(t).claim(crypto.randomUUID())).toBeNull();
  });

  it('cancel seen at the next renew: the loop stops before the next action and starts nothing', async () => {
    answers = [plan(WRITE, LIST), FINAL];
    const t = await queuedTask(WRITE_POLICY);
    const pc = computer('none');
    const d = loopDeps(t, pc.executor, { renewEveryMs: 0 });
    const api = d.api;
    let cancelled = false;
    d.api = {
      ...api,
      result: async (...a) => {
        const r = await api.result(...a);
        if (!cancelled) {
          cancelled = true;
          const task = await taskRow(t.taskId);
          await owner('POST', `/api/v1/tasks/${t.taskId}/cancel`, { expected_revision: task?.revision });
        }
        return r;
      },
    };
    const out = await runOneTask(d);
    expect(out.outcome).toBe('cancel_requested');
    expect(pc.executor.runs).toHaveLength(1);
    expect(pc.source.pending()).toEqual([]); // the finished step was acknowledged
    expireLease();
    expect((await owner('GET', `/api/v1/tasks/${t.taskId}`)).status).toBe(200);
    expect(await taskRow(t.taskId)).toMatchObject({ status: 'cancelled' });
  });
});
