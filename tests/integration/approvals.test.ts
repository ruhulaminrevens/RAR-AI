/**
 * T31 — device policy (narrowing only), manifest review, exact owner approvals and 30 s step
 * permits against the real Worker and local D1 (docs/04_TRD.md ADR06). Tasks and plan steps
 * are seeded directly because claim (T33) and plan persistence (T34) come later. Synthetic.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { actionHash, buildTaskScope, type PolicyRules } from '../../shared/agent/policy';
import { parseToolAction } from '../../shared/agent/tools';
import type { DeviceManifest } from '../../shared/contracts/devices';
import { randomBase64url, sha256Hex } from '../../shared/crypto';
import { AGENT_LIMITS } from '../../shared/limits';
import { canonicalJson } from '../../shared/validation/devices';
import { mintDeviceToken } from '../../worker/src/device-auth';
import { handleRequest as workerHandleRequest, type HandlerDeps } from '../../worker/src/index';
import { insertDevicePolicy } from '../../worker/src/repositories/agent/devices';
import { guardedBatch } from '../../worker/src/repositories/agent/guard';
import { admitTaskStatements } from '../../worker/src/repositories/agent/tasks';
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
  workspaces: [
    { id: 'ws-accounts', label: 'হিসাব' },
    { id: 'ws-other', label: 'অন্য' },
  ],
  tools: [
    { id: 'files.list', schema_hash: H },
    { id: 'files.read_text', schema_hash: H },
    { id: 'files.write_new', schema_hash: H },
  ],
};
const POLICY: PolicyRules = {
  schema_version: 1,
  workspaces: [{ id: 'ws-accounts', read: ['বিক্রি'], write_new: ['আউটপুট'] }],
  web_origins: [],
  recipes: [],
  providers: ['openrouter'],
  data_categories: ['file_names', 'file_text'],
};

let signer: TestSigner;
// T44a: machine routes are reached through the simulated Access edge (Service Auth JWT).
const handleRequest = withEdge(workerHandleRequest, () => signer);
let clock: number;

const deps = (): HandlerDeps => ({ getKey: signer.getKey });

async function owner(method: string, path: string, body?: unknown, sub = OWNER_SUB) {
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
    env,
    deps(),
  );
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

async function device(token: string, path: string, body: unknown) {
  const res = await handleRequest(
    new Request(`${HOST}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    }),
    env,
    deps(),
  );
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

/** An active paired device with a known token, the given manifest and policy. */
async function seedDevice(ownerId = OWNER, manifest = MANIFEST, policy: PolicyRules = POLICY) {
  const id = crypto.randomUUID();
  const minted = await mintDeviceToken(randomBase64url(32));
  await env.DB.prepare(
    `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, manifest_json,
                          local_policy_revision, created_at)
     VALUES (?1, ?2, 'অফিস PC', 'windows', ?3, ?4, ?5, 1, ?6)`,
  )
    .bind(id, ownerId, minted.hash, minted.prefix, canonicalJson(manifest), clock)
    .run();
  await insertDevicePolicy(env.DB, ownerId, id, 1, canonicalJson(policy), clock).run();
  return { deviceId: id, token: minted.token };
}

/** A claimed (running) task with one proposed step whose hash matches the current policy. */
async function seedTask(
  deviceId: string,
  tool: string,
  args: Record<string, unknown>,
  opts: { ownerId?: string; scopeOverride?: Record<string, unknown>; policyRevision?: number } = {},
) {
  const ownerId = opts.ownerId ?? OWNER;
  const taskId = crypto.randomUUID();
  const built = buildTaskScope(POLICY, MANIFEST, {
    workspace_id: 'ws-accounts',
    provider_id: 'openrouter',
    data_policy_version: '2026-11-07',
  });
  if (!built.ok) throw new Error('scope');
  const ok = await guardedBatch(
    env.DB,
    admitTaskStatements(env.DB, {
      id: taskId,
      ownerId,
      deviceId,
      requestId: crypto.randomUUID(),
      requestHash: H,
      command: 'বিক্রির ফাইল পড়ে মোট বের করো',
      workspaceId: 'ws-accounts',
      providerId: 'openrouter',
      modelId: 'm',
      scopeJson: canonicalJson({ ...built.scope, ...(opts.scopeOverride ?? {}) }),
      title: 'মোট',
      policyRevision: 0,
      now: clock,
    }),
  );
  expect(ok.ok).toBe(true);
  await env.DB.prepare(
    `UPDATE tasks SET status = 'running', phase = 'executing', fence = 1, lease_expires_at = ?2, started_at = ?3,
                      plan_revision = 1, active_interval_started_at = ?3 WHERE id = ?1`,
  )
    .bind(taskId, clock + AGENT_LIMITS.taskLeaseMs, clock)
    .run();
  const action = parseToolAction(tool, args);
  if (!action.ok) throw new Error('action');
  const stepId = crypto.randomUUID();
  const hash = await actionHash({
    taskId,
    planRevision: 1,
    deviceId,
    policyRevision: opts.policyRevision ?? 0,
    action: action.value,
  });
  await env.DB.prepare(
    `INSERT INTO task_steps (id, task_id, plan_revision, ordinal, tool_id, args_json, action_hash, checks_json, created_at, updated_at)
     VALUES (?1, ?2, 1, 1, ?3, ?4, ?5, '[]', ?6, ?6)`,
  )
    .bind(stepId, taskId, tool, canonicalJson(action.value.args), hash, clock)
    .run();
  return { taskId, stepId, hash };
}

const authorizeBody = (hash: string, extra: Record<string, unknown> = {}) => ({
  fence: 1,
  attempt_id: crypto.randomUUID(),
  action_hash: hash,
  policy_revision: 0,
  ...extra,
});

const authorizePath = (taskId: string, stepId: string) =>
  `/api/v1/device/tasks/${taskId}/steps/${stepId}/authorize`;

async function approve(taskId: string, stepId: string, hash: string, extra: Record<string, unknown> = {}) {
  return owner('POST', `/api/v1/tasks/${taskId}/approvals`, {
    step_id: stepId,
    action_hash: hash,
    plan_revision: 1,
    policy_revision: 0,
    decision: 'approved',
    ...extra,
  });
}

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

describe('device policy: narrowing only, revisioned', () => {
  it('reads and updates the policy; refuses grants the computer does not offer', async () => {
    const { deviceId } = await seedDevice();
    const read = await owner('GET', `/api/v1/devices/${deviceId}/policy`);
    expect(read.data).toMatchObject({ revision: 0, rules: POLICY, pending_manifest: null });
    expect(read.data?.manifest).toEqual({
      workspaces: MANIFEST.workspaces,
      tools: ['files.list', 'files.read_text', 'files.write_new'],
    });

    const wider = {
      ...POLICY,
      workspaces: [...POLICY.workspaces, { id: 'ws-unknown', read: [''], write_new: [] }],
    };
    expect(
      await owner('PATCH', `/api/v1/devices/${deviceId}/policy`, { rules: wider, expected_revision: 0 }),
    ).toMatchObject({ status: 400 });
    const withWeb = { ...POLICY, web_origins: ['https://www.bb.org.bd'] }; // no web tool offered
    expect(
      await owner('PATCH', `/api/v1/devices/${deviceId}/policy`, { rules: withWeb, expected_revision: 0 }),
    ).toMatchObject({ status: 400 });
    expect(
      await owner('PATCH', `/api/v1/devices/${deviceId}/policy`, { rules: {}, expected_revision: 0 }),
    ).toMatchObject({ status: 400 });

    const narrower = { ...POLICY, workspaces: [{ id: 'ws-accounts', read: ['বিক্রি'], write_new: [] }] };
    expect(
      await owner('PATCH', `/api/v1/devices/${deviceId}/policy`, { rules: narrower, expected_revision: 0 }),
    ).toMatchObject({
      status: 200,
      data: { revision: 1 },
    });
    expect(
      await owner('PATCH', `/api/v1/devices/${deviceId}/policy`, { rules: POLICY, expected_revision: 0 }),
    ).toMatchObject({
      status: 409,
      code: 'REVISION_CONFLICT',
    });
    expect(await owner('GET', `/api/v1/devices/${deviceId}/policy`, undefined, MEMBER_SUB)).toMatchObject({
      status: 403,
    });
  });

  it('a changed manifest waits for review; accepting it narrows the policy', async () => {
    const { deviceId, token } = await seedDevice();
    const smaller: DeviceManifest = { ...MANIFEST, workspaces: [{ id: 'ws-other', label: 'অন্য' }] };
    const beat = await device(token, '/api/v1/device/heartbeat', {
      manifest: smaller,
      version: '0.1.0',
      local_policy_revision: 1,
      local_stop: false,
    });
    expect(beat).toMatchObject({ status: 409, code: 'POLICY_CHANGED' });
    const read = await owner('GET', `/api/v1/devices/${deviceId}/policy`);
    const pending = read.data?.pending_manifest as { manifest_hash: string; workspaces: unknown };
    expect(pending.workspaces).toEqual(smaller.workspaces);
    expect(pending.manifest_hash).toBe(await sha256Hex(canonicalJson(smaller)));
    // The reviewed manifest is still the one in force.
    expect((read.data?.manifest as { workspaces: unknown }).workspaces).toEqual(MANIFEST.workspaces);

    expect(
      await owner('POST', `/api/v1/devices/${deviceId}/manifest/accept`, {
        expected_revision: 0,
        manifest_hash: H,
      }),
    ).toMatchObject({ status: 409 });
    expect(
      await owner('POST', `/api/v1/devices/${deviceId}/manifest/accept`, {
        expected_revision: 0,
        manifest_hash: pending.manifest_hash,
      }),
    ).toMatchObject({ status: 200, data: { accepted: true, policy_revision: 1 } });
    const after = await owner('GET', `/api/v1/devices/${deviceId}/policy`);
    expect(after.data).toMatchObject({ revision: 1, device_revision: 1, pending_manifest: null });
    expect((after.data?.rules as PolicyRules).workspaces).toEqual([]); // ws-accounts is no longer offered
    // The heartbeat with the accepted manifest now succeeds.
    expect(
      await device(token, '/api/v1/device/heartbeat', {
        manifest: smaller,
        version: '0.1.0',
        local_policy_revision: 1,
        local_stop: false,
      }),
    ).toMatchObject({ status: 200, data: { policy_revision: 1 } });
  });
});

describe('owner approvals', () => {
  it('binds an approval to the current plan, policy and exact action; repeats return the same grant', async () => {
    const { deviceId, token } = await seedDevice();
    const { taskId, stepId, hash } = await seedTask(deviceId, 'files.read_text', {
      workspace_id: 'ws-accounts',
      path: 'বেতন/গোপন.csv',
    });
    expect(await approve(taskId, stepId, H)).toMatchObject({ status: 409, code: 'REVISION_CONFLICT' }); // wrong hash
    expect(await approve(taskId, stepId, hash, { plan_revision: 2 })).toMatchObject({ status: 409 });
    expect(await approve(taskId, stepId, hash, { policy_revision: 1 })).toMatchObject({ status: 409 });
    expect(await approve(taskId, stepId, hash, {})).toMatchObject({ status: 201 });
    const again = await approve(taskId, stepId, hash);
    expect(again.status).toBe(200);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM approvals').first()).toEqual({ n: 1 });
    // Members cannot approve; a device token is not an owner identity.
    expect(
      await owner(
        'POST',
        `/api/v1/tasks/${taskId}/approvals`,
        { step_id: stepId, action_hash: hash, plan_revision: 1, policy_revision: 0, decision: 'approved' },
        MEMBER_SUB,
      ),
    ).toMatchObject({ status: 403 });
    const viaDevice = await handleRequest(
      new Request(`${HOST}/api/v1/tasks/${taskId}/approvals`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}`, origin: APP_ORIGIN },
        body: JSON.stringify({
          step_id: stepId,
          action_hash: hash,
          plan_revision: 1,
          policy_revision: 0,
          decision: 'approved',
        }),
      }),
      env,
      deps(),
    );
    expect(viaDevice.status).toBe(401);
    // There is no device route that creates approvals.
    expect(await device(token, `/api/v1/device/tasks/${taskId}/approvals`, {})).toMatchObject({
      status: 404,
    });
    const events = await env.DB.prepare(
      "SELECT payload_json FROM task_events WHERE kind = 'approval.decided'",
    ).all<{ payload_json: string }>();
    expect(events.results.map((e) => JSON.parse(e.payload_json))).toEqual([
      { step_id: stepId, decision: 'approved' },
    ]);
  });
});

describe('step permits', () => {
  it('permits a standing action once for 30 s and counts the attempt', async () => {
    const { deviceId, token } = await seedDevice();
    const { taskId, stepId, hash } = await seedTask(deviceId, 'files.read_text', {
      workspace_id: 'ws-accounts',
      path: 'বিক্রি/অক্টোবর.csv',
    });
    const body = authorizeBody(hash);
    const res = await device(token, authorizePath(taskId, stepId), body);
    expect(res).toMatchObject({
      status: 201,
      data: { attempt_id: body.attempt_id, approval_used: false, permit_expires_at: clock + 30_000 },
    });
    expect(
      await env.DB.prepare('SELECT tool_attempts, event_seq FROM tasks WHERE id = ?1').bind(taskId).first(),
    ).toEqual({ tool_attempts: 1, event_seq: 2 });
    expect(await env.DB.prepare('SELECT status FROM task_steps WHERE id = ?1').bind(stepId).first()).toEqual({
      status: 'permitted',
    });
    // Resending the same attempt returns the stored permit and authorizes nothing new.
    expect(await device(token, authorizePath(taskId, stepId), body)).toMatchObject({
      status: 200,
      data: { attempt_id: body.attempt_id },
    });
    // A second attempt for the same step is refused.
    expect(await device(token, authorizePath(taskId, stepId), authorizeBody(hash))).toMatchObject({
      status: 409,
      code: 'IDEMPOTENCY_CONFLICT',
    });
    expect(
      await env.DB.prepare('SELECT tool_attempts FROM tasks WHERE id = ?1').bind(taskId).first(),
    ).toEqual({ tool_attempts: 1 });
  });

  it('needs an approval outside the standing grant and consumes it exactly once', async () => {
    const { deviceId, token } = await seedDevice();
    const { taskId, stepId, hash } = await seedTask(deviceId, 'files.read_text', {
      workspace_id: 'ws-accounts',
      path: 'বেতন/গোপন.csv',
    });
    expect(await device(token, authorizePath(taskId, stepId), authorizeBody(hash))).toMatchObject({
      status: 409,
      code: 'APPROVAL_REQUIRED',
    });
    await approve(taskId, stepId, hash);
    const racers = await Promise.all(
      Array.from({ length: 4 }, () => device(token, authorizePath(taskId, stepId), authorizeBody(hash))),
    );
    expect(racers.filter((r) => r.status === 201)).toHaveLength(1);
    expect(racers.find((r) => r.status === 201)?.data).toMatchObject({ approval_used: true });
    expect(
      await env.DB.prepare('SELECT count(*) AS n FROM approvals WHERE consumed_at IS NOT NULL').first(),
    ).toEqual({ n: 1 });
    expect(await env.DB.prepare('SELECT count(*) AS n FROM step_attempts').first()).toEqual({ n: 1 });
  });

  it('a policy change invalidates older approvals and action hashes', async () => {
    const { deviceId, token } = await seedDevice();
    const { taskId, stepId, hash } = await seedTask(deviceId, 'files.read_text', {
      workspace_id: 'ws-accounts',
      path: 'বেতন/গোপন.csv',
    });
    await approve(taskId, stepId, hash);
    // Even a policy edit that changes nothing visible bumps the revision.
    expect(
      (await owner('PATCH', `/api/v1/devices/${deviceId}/policy`, { rules: POLICY, expected_revision: 0 }))
        .status,
    ).toBe(200);
    expect(await device(token, authorizePath(taskId, stepId), authorizeBody(hash))).toMatchObject({
      status: 409,
      code: 'POLICY_CHANGED',
    });
    expect(
      await device(token, authorizePath(taskId, stepId), authorizeBody(hash, { policy_revision: 1 })),
    ).toMatchObject({ status: 409, code: 'POLICY_CHANGED' });
    expect(await approve(taskId, stepId, hash, { policy_revision: 1 })).toMatchObject({ status: 409 }); // step hash is stale
    expect(
      await env.DB.prepare(
        "SELECT count(*) AS n FROM task_events WHERE kind = 'task.policy_changed'",
      ).first(),
    ).toEqual({ n: 1 });
    expect(await env.DB.prepare('SELECT count(*) AS n FROM step_attempts').first()).toEqual({ n: 0 });
  });

  it('refuses outside the local ceiling or the task scope, whatever the policy says', async () => {
    const { deviceId, token } = await seedDevice();
    const other = await seedTask(deviceId, 'files.read_text', { workspace_id: 'ws-other', path: 'a.txt' });
    expect(
      await device(token, authorizePath(other.taskId, other.stepId), authorizeBody(other.hash)),
    ).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    await env.DB.prepare(
      "UPDATE tasks SET status = 'failed', error_code = 'X', phase = NULL, lease_expires_at = NULL, active_interval_started_at = NULL, finished_at = ?2 WHERE id = ?1",
    )
      .bind(other.taskId, clock)
      .run();

    const recipe = await seedTask(deviceId, 'project.run_recipe', {
      workspace_id: 'ws-accounts',
      recipe_id: 'build',
    });
    expect(
      await device(token, authorizePath(recipe.taskId, recipe.stepId), authorizeBody(recipe.hash)),
    ).toMatchObject({ status: 422, code: 'UNSUPPORTED_TOOL' });
    await env.DB.prepare(
      "UPDATE tasks SET status = 'failed', error_code = 'X', phase = NULL, lease_expires_at = NULL, active_interval_started_at = NULL, finished_at = ?2 WHERE id = ?1",
    )
      .bind(recipe.taskId, clock)
      .run();

    const narrow = await seedTask(
      deviceId,
      'files.read_text',
      { workspace_id: 'ws-accounts', path: 'বিক্রি/a.csv' },
      { scopeOverride: { data_categories: ['file_names'] } },
    );
    expect(
      await device(token, authorizePath(narrow.taskId, narrow.stepId), authorizeBody(narrow.hash)),
    ).toMatchObject({ status: 403 });
  });

  it('checks claim, stop, reconciliation, budget and device identity before any permit', async () => {
    const { deviceId, token } = await seedDevice();
    const otherDevice = await seedDevice();
    const { taskId, stepId, hash } = await seedTask(deviceId, 'files.list', {
      workspace_id: 'ws-accounts',
      path: 'বিক্রি',
    });
    const path = authorizePath(taskId, stepId);
    expect(await device(otherDevice.token, path, authorizeBody(hash))).toMatchObject({ status: 404 });
    expect(await device(token, path, authorizeBody(hash, { fence: 2 }))).toMatchObject({
      status: 409,
      code: 'STALE_FENCE',
    });
    const set = (sql: string) => env.DB.prepare(`UPDATE tasks SET ${sql} WHERE id = ?1`).bind(taskId).run();

    clock += AGENT_LIMITS.taskLeaseMs;
    expect(await device(token, path, authorizeBody(hash))).toMatchObject({ code: 'STALE_FENCE' }); // lease expired
    clock -= AGENT_LIMITS.taskLeaseMs;

    await env.DB.prepare('UPDATE devices SET local_stop = 1 WHERE id = ?1').bind(deviceId).run();
    expect(await device(token, path, authorizeBody(hash))).toMatchObject({ status: 403 });
    await env.DB.prepare('UPDATE devices SET local_stop = 0 WHERE id = ?1').bind(deviceId).run();

    await set('reconciliation_required = 1');
    expect(await device(token, path, authorizeBody(hash))).toMatchObject({ code: 'OUTCOME_UNKNOWN' });
    await set('reconciliation_required = 0');

    await set(`tool_attempts = ${AGENT_LIMITS.maxToolAttemptsPerTask}`);
    expect(await device(token, path, authorizeBody(hash))).toMatchObject({ code: 'BUDGET_EXHAUSTED' });
    await set('tool_attempts = 0');

    await set(`active_ms = ${AGENT_LIMITS.maxActiveMsPerTask}, active_interval_started_at = ${clock}`);
    expect(await device(token, path, authorizeBody(hash))).toMatchObject({ code: 'BUDGET_EXHAUSTED' });

    // 10 s of active time left: the permit is cut to it, never 30 s.
    await set(`active_ms = ${AGENT_LIMITS.maxActiveMsPerTask - 10_000}`);
    const res = await device(token, path, authorizeBody(hash));
    expect(res).toMatchObject({ status: 201, data: { permit_expires_at: clock + 10_000 } });
    expect(await env.DB.prepare('SELECT count(*) AS n FROM step_attempts').first()).toEqual({ n: 1 });
  });
});
