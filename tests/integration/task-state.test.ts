/**
 * T33 — durable task API, fenced claim, lease renewal/expiry and owner cancel/resume/delete
 * against the real Worker and local D1 (docs/02_AppFlow.md F08/F09, docs/04_TRD.md machine
 * protocol). Synthetic data only.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PolicyRules } from '../../shared/agent/policy';
import type { DeviceManifest } from '../../shared/contracts/devices';
import { randomBase64url } from '../../shared/crypto';
import { AGENT_LIMITS } from '../../shared/limits';
import { canonicalJson } from '../../shared/validation/devices';
import { mintDeviceToken } from '../../worker/src/device-auth';
import { handleRequest as workerHandleRequest, type HandlerDeps } from '../../worker/src/index';
import { insertDevicePolicy } from '../../worker/src/repositories/agent/devices';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, withEdge, type TestSigner } from './jwt';

const OWNER = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const MEMBER = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const MEMBER_SUB = 'member-one-access-sub';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const H = 'a'.repeat(64);

const MANIFEST: DeviceManifest = {
  schema_version: 1,
  companion_version: '0.1.0',
  workspaces: [{ id: 'ws-accounts', label: 'হিসাব' }],
  tools: [
    { id: 'files.list', schema_hash: H },
    { id: 'files.read_text', schema_hash: H },
  ],
};
const POLICY: PolicyRules = {
  schema_version: 1,
  workspaces: [{ id: 'ws-accounts', read: [''], write_new: [] }],
  web_origins: [],
  recipes: [],
  providers: ['openrouter'],
  data_categories: ['file_names', 'file_text'],
};

let signer: TestSigner;
// T44a: machine routes are reached through the simulated Access edge (Service Auth JWT).
const handleRequest = withEdge(workerHandleRequest, () => signer);
let clock: number;
const TODAY = new Date().toISOString().slice(0, 10);
const REGISTRY = {
  data: [
    {
      id: 'vendor/planner:free',
      name: 'Planner',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0', completion: '0' },
    },
  ],
};
// T32: an Agent-eligible free model (mocked registry, no real key or quota).
const testEnv = {
  ...env,
  OPENROUTER_API_KEY: 'mock-key',
  FREE_MODEL_ALLOWLIST: 'vendor/planner:free',
  AGENT_MODEL_POLICY: `openrouter:vendor/planner:free@${TODAY}`,
  AGENT_DATA_POLICY: `openrouter@${TODAY}`,
};
const deps = (): HandlerDeps => ({
  getKey: signer.getKey,
  registry: new ModelRegistry(async () => new Response(JSON.stringify(REGISTRY))),
});

type Res = { status: number; data?: Record<string, unknown> | undefined; code?: string | undefined };

async function owner(method: string, path: string, body?: unknown, sub = OWNER_SUB): Promise<Res> {
  const headers = new Headers({
    'cf-access-jwt-assertion': await signer.sign({ email: `${sub}@example.com` }, { subject: sub }),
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
    testEnv,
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
    testEnv,
    deps(),
  );
  if (res.status === 204) return { status: 204 };
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

async function seedDevice(ownerId = OWNER) {
  const id = crypto.randomUUID();
  const minted = await mintDeviceToken(randomBase64url(32));
  await env.DB.prepare(
    `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, manifest_json,
                          local_policy_revision, created_at)
     VALUES (?1, ?2, 'অফিস PC', 'windows', ?3, ?4, ?5, 1, ?6)`,
  )
    .bind(id, ownerId, minted.hash, minted.prefix, canonicalJson(MANIFEST), clock)
    .run();
  await insertDevicePolicy(env.DB, ownerId, id, 1, canonicalJson(POLICY), clock).run();
  return { deviceId: id, token: minted.token };
}

const heartbeat = (token: string) =>
  device(token, '/api/v1/device/heartbeat', {
    manifest: MANIFEST,
    version: '0.1.0',
    local_policy_revision: 1,
    local_stop: false,
  });

function taskBody(deviceId: string, extra: Record<string, unknown> = {}) {
  return {
    request_id: crypto.randomUUID(),
    command: 'বিক্রি ফোল্ডারের ফাইলগুলোর তালিকা দাও\nতারপর মোট বের করো',
    device_id: deviceId,
    workspace_id: 'ws-accounts',
    provider_id: 'openrouter',
    model_id: 'vendor/planner:free',
    expected_policy_revision: 0,
    ...extra,
  };
}

const claim = (token: string, claimId = crypto.randomUUID()) =>
  device(token, '/api/v1/device/claim', { claim_id: claimId });
const renew = (token: string, taskId: string, fence: number, revision = 0) =>
  device(token, `/api/v1/device/tasks/${taskId}/renew`, { fence, expected_revision: revision });
const getTask = async (id: string) => (await owner('GET', `/api/v1/tasks/${id}`)).data ?? {};

beforeAll(async () => {
  signer = await makeSigner();
});

beforeEach(async () => {
  clock = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
    env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, ?2, 'member.one@example.com', 'member', 1)",
    ).bind(MEMBER, MEMBER_SUB),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(MEMBER),
  ]);
});

describe('task creation', () => {
  it('creates idempotently with a derived title and the scope snapshot', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    const body = taskBody(deviceId);
    const created = await owner('POST', '/api/v1/tasks', body);
    expect(created).toMatchObject({
      status: 201,
      data: { status: 'queued', title: 'বিক্রি ফোল্ডারের ফাইলগুলোর তালিকা দাও', revision: 0 },
    });
    const replay = await owner('POST', '/api/v1/tasks', body);
    expect(replay).toMatchObject({ status: 200, data: { id: created.data?.id } });
    expect(await owner('POST', '/api/v1/tasks', { ...body, command: 'অন্য কাজ' })).toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_CONFLICT',
    });
    const detail = await getTask(String(created.data?.id));
    expect(detail.scope).toEqual({
      schema_version: 1,
      workspace_id: 'ws-accounts',
      tools: ['files.list', 'files.read_text'],
      providers: ['openrouter'],
      data_categories: ['file_names', 'file_text'],
      web_origins: [],
      data_policy_versions: { openrouter: TODAY },
    });
    expect(detail.device).toMatchObject({ connectivity: 'online' });
    // Concurrent identical requests create one task.
    const twin = taskBody(deviceId);
    const racers = await Promise.all([
      owner('POST', '/api/v1/tasks', twin),
      owner('POST', '/api/v1/tasks', twin),
    ]);
    expect(new Set(racers.map((r) => r.data?.id)).size).toBe(1);
    // The longest allowed command (6,000 Bengali characters, ~18 KB) is accepted.
    expect(
      await owner('POST', '/api/v1/tasks', taskBody(deviceId, { command: 'ক'.repeat(6000) })),
    ).toMatchObject({ status: 201 });
    expect(await env.DB.prepare('SELECT count(*) AS n FROM tasks').first()).toEqual({ n: 3 });
  });

  it('refuses stale policy, ungranted scope, unknown or revoked devices, members and a full queue', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    // T32: only Agent-verified free models: not the free router, not an unverified or paid model.
    for (const model_id of ['openrouter/free', 'vendor/other:free', 'vendor/paid-model']) {
      expect(await owner('POST', '/api/v1/tasks', taskBody(deviceId, { model_id }))).toMatchObject({
        status: 503,
        code: 'MODEL_UNAVAILABLE',
      });
    }
    expect(
      await owner('POST', '/api/v1/tasks', taskBody(deviceId, { expected_policy_revision: 3 })),
    ).toMatchObject({ code: 'POLICY_CHANGED' });
    expect(
      await owner('POST', '/api/v1/tasks', taskBody(deviceId, { workspace_id: 'ws-other' })),
    ).toMatchObject({ status: 403 });
    expect(await owner('POST', '/api/v1/tasks', taskBody(deviceId, { provider_id: 'groq' }))).toMatchObject({
      status: 403,
    });
    expect(await owner('POST', '/api/v1/tasks', taskBody(crypto.randomUUID()))).toMatchObject({
      status: 404,
    });
    expect(
      await owner('POST', '/api/v1/tasks', taskBody(deviceId, { command: 'ক'.repeat(6001) })),
    ).toMatchObject({ status: 400 });
    expect(await owner('POST', '/api/v1/tasks', taskBody(deviceId), MEMBER_SUB)).toMatchObject({
      status: 403,
    });
    const memberDevice = await seedDevice(MEMBER);
    expect(await owner('POST', '/api/v1/tasks', taskBody(memberDevice.deviceId))).toMatchObject({
      status: 404,
    });
    for (let i = 0; i < AGENT_LIMITS.maxQueuedTasksPerUser; i++) {
      expect((await owner('POST', '/api/v1/tasks', taskBody(deviceId))).status).toBe(201);
    }
    expect(await owner('POST', '/api/v1/tasks', taskBody(deviceId))).toMatchObject({
      status: 409,
      code: 'TASK_BUSY',
    });
    await env.DB.prepare("UPDATE devices SET status = 'revoked', revoked_at = ?2 WHERE id = ?1")
      .bind(deviceId, clock)
      .run();
    expect(await owner('POST', '/api/v1/tasks', taskBody(deviceId))).toMatchObject({ status: 404 });
  });

  it('marks tasks for an offline computer waiting_device until it is back', async () => {
    const { deviceId, token } = await seedDevice(); // never seen
    const created = await owner('POST', '/api/v1/tasks', taskBody(deviceId));
    expect(created.data).toMatchObject({ status: 'waiting_device' });
    expect(await claim(token)).toMatchObject({ status: 204 });
    await heartbeat(token);
    expect(await getTask(String(created.data?.id))).toMatchObject({ status: 'queued', revision: 1 });
    expect((await claim(token)).status).toBe(200);
  });

  it('pages newest first with a bound cursor and a status filter', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    const ids: string[] = [];
    for (let i = 0; i < 12; i++) {
      clock += 1;
      const r = await owner('POST', '/api/v1/tasks', taskBody(deviceId));
      ids.push(String(r.data?.id));
      await owner('POST', `/api/v1/tasks/${ids[i]}/cancel`, { expected_revision: 0 });
    }
    const p1 = await owner('GET', '/api/v1/tasks?limit=5');
    const items1 = p1.data?.items as { id: string }[];
    expect(items1.map((t) => t.id)).toEqual(ids.slice(-5).reverse());
    const p2 = await owner('GET', `/api/v1/tasks?limit=5&cursor=${String(p1.data?.next_cursor)}`);
    expect((p2.data?.items as { id: string }[]).map((t) => t.id)).toEqual(ids.slice(-10, -5).reverse());
    expect(
      await owner('GET', `/api/v1/tasks?limit=5&status=queued&cursor=${String(p1.data?.next_cursor)}`),
    ).toMatchObject({ status: 400 });
    expect(await owner('GET', '/api/v1/tasks?limit=31')).toMatchObject({ status: 400 });
    expect(((await owner('GET', '/api/v1/tasks?status=queued')).data?.items as unknown[]).length).toBe(0);
    expect(
      ((await owner('GET', '/api/v1/tasks?status=cancelled&limit=30')).data?.items as unknown[]).length,
    ).toBe(12);
  });
});

describe('claim and lease fencing', () => {
  it('lets exactly one claim win, replays the same claim, and never hands a task to another computer', async () => {
    const a = await seedDevice();
    const b = await seedDevice();
    await heartbeat(a.token);
    const created = await owner('POST', '/api/v1/tasks', taskBody(a.deviceId));
    const taskId = String(created.data?.id);
    expect(await claim(b.token)).toMatchObject({ status: 204 }); // pinned to device A
    const claimId = crypto.randomUUID();
    const racers = await Promise.all([claim(a.token, claimId), claim(a.token), claim(a.token)]);
    const winners = racers.filter((r) => r.status === 200);
    expect(winners).toHaveLength(1);
    expect(racers.filter((r) => r.status === 204)).toHaveLength(2);
    const won = winners[0]?.data as {
      task: { id: string; status: string };
      fence: number;
      lease_expires_at: number;
    };
    expect(won).toMatchObject({
      task: { id: taskId, status: 'running' },
      fence: 1,
      lease_expires_at: clock + AGENT_LIMITS.taskLeaseMs,
    });
    // The winning claim_id replays the same lease; no second fence.
    const winnerId = racers[0]?.status === 200 ? claimId : undefined;
    if (winnerId) expect(await claim(a.token, winnerId)).toMatchObject({ status: 200, data: { fence: 1 } });
    expect(await getTask(taskId)).toMatchObject({ status: 'running', phase: 'planning', revision: 1 });
    const events = (await owner('GET', `/api/v1/tasks/${taskId}/events?after_seq=0`)).data?.items as {
      kind: string;
    }[];
    expect(events.map((e) => e.kind)).toEqual(['task.created', 'task.claimed']);
  });

  it('keeps one occupied task per user and respects the local stop', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    await owner('POST', '/api/v1/tasks', taskBody(deviceId));
    await owner('POST', '/api/v1/tasks', taskBody(deviceId));
    expect((await claim(token)).status).toBe(200);
    expect(await claim(token)).toMatchObject({ status: 204 }); // the user's slot is occupied
    const other = await seedDevice();
    await heartbeat(other.token);
    await env.DB.prepare('UPDATE devices SET local_stop = 1 WHERE id = ?1').bind(other.deviceId).run();
    await owner('POST', '/api/v1/tasks', taskBody(other.deviceId));
    expect(await claim(other.token)).toMatchObject({ status: 204 });
  });

  it('renews only with the live fence, counts active time, and pauses at 15 minutes', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    const taskId = String((await owner('POST', '/api/v1/tasks', taskBody(deviceId))).data?.id);
    await claim(token);
    expect(await renew(token, taskId, 2)).toMatchObject({ status: 409, code: 'STALE_FENCE' });
    clock += 20_000;
    expect(await renew(token, taskId, 1)).toMatchObject({
      status: 200,
      data: { active_ms: 20_000, cancel_requested: false, lease_expires_at: clock + 60_000 },
    });
    clock += 20_000;
    expect(await renew(token, taskId, 1)).toMatchObject({ data: { active_ms: 40_000 } });
    await env.DB.prepare('UPDATE tasks SET active_ms = ?2 WHERE id = ?1')
      .bind(taskId, AGENT_LIMITS.maxActiveMsPerTask - 5_000)
      .run();
    clock += 10_000;
    expect(await renew(token, taskId, 1)).toMatchObject({ status: 409, code: 'BUDGET_EXHAUSTED' });
    expect(await getTask(taskId)).toMatchObject({
      status: 'paused_budget',
      budget: { active_ms: AGENT_LIMITS.maxActiveMsPerTask },
    });
    // A used-up budget cannot be resumed.
    const rev = Number((await getTask(taskId)).revision);
    expect(await owner('POST', `/api/v1/tasks/${taskId}/resume`, { expected_revision: rev })).toMatchObject({
      code: 'BUDGET_EXHAUSTED',
    });
  });

  it('a silent computer ends in needs_input with reconciliation; resume needs the owner’s acknowledgement', async () => {
    const a = await seedDevice();
    const b = await seedDevice();
    await heartbeat(a.token);
    const taskId = String((await owner('POST', '/api/v1/tasks', taskBody(a.deviceId))).data?.id);
    await claim(a.token);
    clock += AGENT_LIMITS.taskLeaseMs + 1;
    const after = await getTask(taskId);
    expect(after).toMatchObject({
      status: 'needs_input',
      reconciliation_required: true,
      budget: { active_ms: AGENT_LIMITS.taskLeaseMs },
    });
    expect(await renew(a.token, taskId, 1)).toMatchObject({ code: 'STALE_FENCE' });
    const rev = Number(after.revision);
    expect(await owner('POST', `/api/v1/tasks/${taskId}/resume`, { expected_revision: rev })).toMatchObject({
      code: 'OUTCOME_UNKNOWN',
    });
    expect(
      await owner('POST', `/api/v1/tasks/${taskId}/resume`, {
        expected_revision: rev,
        reconciliation_ack: true,
      }),
    ).toMatchObject({
      status: 200,
      data: { status: 'queued' },
    });
    // The task stays on its computer: the other device cannot take it.
    await heartbeat(b.token);
    expect(await claim(b.token)).toMatchObject({ status: 204 });
    await heartbeat(a.token);
    expect(await claim(a.token)).toMatchObject({ status: 200, data: { fence: 2 } });
    expect(await renew(a.token, taskId, 1)).toMatchObject({ code: 'STALE_FENCE' }); // the old run is fenced out
    expect(await renew(a.token, taskId, 2)).toMatchObject({ status: 200 });
    expect(await env.DB.prepare('SELECT device_id FROM tasks WHERE id = ?1').bind(taskId).first()).toEqual({
      device_id: a.deviceId,
    });
  });
});

describe('owner cancel, resume and delete', () => {
  it('cancels waiting tasks at once and running ones through cancelling', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    const waiting = String((await owner('POST', '/api/v1/tasks', taskBody(deviceId))).data?.id);
    expect(await owner('POST', `/api/v1/tasks/${waiting}/cancel`, { expected_revision: 5 })).toMatchObject({
      code: 'REVISION_CONFLICT',
    });
    expect(await owner('POST', `/api/v1/tasks/${waiting}/cancel`, { expected_revision: 0 })).toMatchObject({
      data: { status: 'cancelled', revision: 1 },
    });
    expect(await owner('POST', `/api/v1/tasks/${waiting}/cancel`, { expected_revision: 0 })).toMatchObject({
      status: 200,
      data: { status: 'cancelled' },
    });

    const running = String((await owner('POST', '/api/v1/tasks', taskBody(deviceId))).data?.id);
    await claim(token);
    expect(await owner('POST', `/api/v1/tasks/${running}/cancel`, { expected_revision: 1 })).toMatchObject({
      data: { status: 'cancelling' },
    });
    expect(await renew(token, running, 1)).toMatchObject({ status: 200, data: { cancel_requested: true } });
    // No acknowledgement before the lease ends -> cancelled, with the uncertainty flagged.
    clock += AGENT_LIMITS.taskLeaseMs + 1;
    expect(await getTask(running)).toMatchObject({ status: 'cancelled', reconciliation_required: true });
    expect(await owner('DELETE', `/api/v1/tasks/${running}`, { expected_revision: 0 })).toMatchObject({
      code: 'REVISION_CONFLICT',
    });
    const rev = Number((await getTask(running)).revision);
    expect(await owner('DELETE', `/api/v1/tasks/${running}`, { expected_revision: rev })).toMatchObject({
      status: 200,
    });
    expect(await owner('GET', `/api/v1/tasks/${running}`)).toMatchObject({ status: 404 });
  });

  it('races cancel against claim with one winner', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    const taskId = String((await owner('POST', '/api/v1/tasks', taskBody(deviceId))).data?.id);
    const [c, k] = await Promise.all([
      owner('POST', `/api/v1/tasks/${taskId}/cancel`, { expected_revision: 0 }),
      claim(token),
    ]);
    const final = await getTask(taskId);
    if (k.status === 200) {
      expect(c).toMatchObject({ code: 'REVISION_CONFLICT' });
      expect(final.status).toBe('running');
    } else {
      expect(c.data).toMatchObject({ status: 'cancelled' });
      expect(final.status).toBe('cancelled');
    }
  });

  it('refuses to resume or delete in the wrong state and hides other people’s tasks', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    const taskId = String((await owner('POST', '/api/v1/tasks', taskBody(deviceId))).data?.id);
    expect(await owner('POST', `/api/v1/tasks/${taskId}/resume`, { expected_revision: 0 })).toMatchObject({
      code: 'REVISION_CONFLICT',
    });
    expect(await owner('DELETE', `/api/v1/tasks/${taskId}`, { expected_revision: 0 })).toMatchObject({
      code: 'REVISION_CONFLICT',
    });
    expect(await owner('GET', `/api/v1/tasks/${taskId}`, undefined, MEMBER_SUB)).toMatchObject({
      status: 403,
    });
    expect(await owner('GET', `/api/v1/tasks/${crypto.randomUUID()}`)).toMatchObject({ status: 404 });
    expect(await owner('GET', `/api/v1/tasks/${taskId}/events?after_seq=0&limit=101`)).toMatchObject({
      status: 400,
    });
  });

  it('reports connectivity honestly from the last heartbeat', async () => {
    const { deviceId, token } = await seedDevice();
    await heartbeat(token);
    const taskId = String((await owner('POST', '/api/v1/tasks', taskBody(deviceId))).data?.id);
    expect((await getTask(taskId)).device).toMatchObject({ connectivity: 'online' });
    clock += 90_000;
    expect((await getTask(taskId)).device).toMatchObject({ connectivity: 'stale' });
    clock += 60_000;
    expect((await getTask(taskId)).device).toMatchObject({ connectivity: 'offline' });
  });
});
