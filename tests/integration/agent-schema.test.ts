import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { AGENT_LIMITS } from '../../shared/limits';
import {
  activeDeviceByCredentialHash,
  insertDevicePolicy,
  insertDeviceUnderCap,
  insertPairingUnderCap,
  listOwnedDevices,
  readOwnedDevice,
  revokeDevice,
} from '../../worker/src/repositories/agent/devices';
import { abortUnless, guardedBatch } from '../../worker/src/repositories/agent/guard';
import {
  admissionBlocker,
  admitTaskStatements,
  appendEventStatements,
  callIdUnused,
  consumeApproval,
  listOwnedEvents,
  readOwnedTask,
  type NewTask,
} from '../../worker/src/repositories/agent/tasks';
import { CONV_ID, OWNER_ID, seedConversation, seedOwner, uuid } from './helpers';

// T29: Agent schema (migrations 0012-0015) and repository primitives against the local D1
// binding. Fixture content is synthetic.

const db = env.DB;
const MEMBER_ID = '33333333-3333-4333-8333-333333333333';
const NOW = 1_000_000;

const hex = (seed: string) => seed.repeat(64).slice(0, 64);
let hashCounter = 0;
const nextHash = () => (++hashCounter).toString(16).padStart(64, '0');

async function seedMember(): Promise<void> {
  await db
    .prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, 'member-sub', 'member@example.com', 'member', 1)",
    )
    .bind(MEMBER_ID)
    .run();
  await db.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(MEMBER_ID).run();
}

async function addDevice(ownerId = OWNER_ID, name = 'অফিস PC'): Promise<string> {
  const id = uuid();
  const res = await insertDeviceUnderCap(db, {
    id,
    ownerId,
    name,
    credentialHash: nextHash(),
    credentialPrefix: 'abcd1234',
    manifestJson: '{"workspaces":[{"id":"ws-1","label":"হিসাব"}]}',
    localPolicyRevision: 1,
    now: NOW,
  }).run();
  expect(res.meta.changes).toBe(1);
  return id;
}

function newTask(deviceId: string, ownerId = OWNER_ID, extra: Partial<NewTask> = {}): NewTask {
  return {
    id: uuid(),
    ownerId,
    deviceId,
    requestId: uuid(),
    requestHash: nextHash(),
    command: 'বিক্রির ফাইল থেকে মাসের মোট বের করো',
    workspaceId: 'ws-1',
    providerId: 'openrouter',
    modelId: 'openrouter/free-test',
    scopeJson: '{"tools":["files.read_text"]}',
    title: 'মাসের মোট',
    policyRevision: 0,
    now: NOW,
    ...extra,
  };
}

async function admit(t: NewTask) {
  return guardedBatch(db, admitTaskStatements(db, t));
}

async function insertStep(taskId: string, fields: Record<string, unknown> = {}): Promise<string> {
  const row: Record<string, unknown> = {
    id: uuid(),
    task_id: taskId,
    plan_revision: 1,
    ordinal: 1,
    tool_id: 'files.read_text',
    args_json: '{"workspace_id":"ws-1","path":"বিক্রি.csv"}',
    action_hash: hex('a'),
    checks_json: '[]',
    created_at: NOW,
    updated_at: NOW,
    ...fields,
  };
  await insertRow('task_steps', row);
  return row.id as string;
}

async function insertRow(table: string, row: Record<string, unknown>) {
  const cols = Object.keys(row);
  return db
    .prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map((_, i) => `?${i + 1}`).join(',')})`)
    .bind(...Object.values(row))
    .run();
}

async function count(sql: string, ...binds: unknown[]): Promise<number> {
  const row = await db
    .prepare(sql)
    .bind(...binds)
    .first<{ n: number }>();
  return row?.n ?? -1;
}

/** Puts a task into the claimed state a later task (T33) will produce. */
async function markRunning(taskId: string, plan = 1) {
  await db
    .prepare(
      `UPDATE tasks SET status = 'running', phase = 'executing', fence = 1, lease_expires_at = ?2,
              started_at = ?3, plan_revision = ?4, active_interval_started_at = ?3 WHERE id = ?1`,
    )
    .bind(taskId, NOW + AGENT_LIMITS.taskLeaseMs, NOW, plan)
    .run();
}

beforeEach(async () => {
  await seedOwner(db);
  await seedMember();
});

describe('agent schema: tables, indexes and foreign keys (0012-0015)', () => {
  it('creates every revision2 table and index', async () => {
    const rows = (
      await db
        .prepare("SELECT type, name FROM sqlite_master WHERE type IN ('table', 'index') AND sql IS NOT NULL")
        .all<{ type: string; name: string }>()
    ).results.map((r) => r.name);
    for (const name of [
      'devices',
      'pairing_requests',
      'device_policies',
      'tasks',
      'task_steps',
      'step_attempts',
      'approvals',
      'task_events',
      'task_reports',
      'task_model_calls',
      'idx_devices_owner_status',
      'idx_pairing_state_expires',
      'idx_tasks_owner_recent',
      'idx_tasks_device_status_created',
      'ux_tasks_one_occupied_per_owner',
      'idx_step_attempts_task_state',
      'idx_approvals_step_action_expires',
      'idx_task_model_calls_task_created',
    ]) {
      expect(rows).toContain(name);
    }
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });
});

describe('devices and pairing', () => {
  it('enforces device constraints and never returns the credential hash', async () => {
    const id = await addDevice(OWNER_ID, 'ক'.repeat(60));
    const row = await readOwnedDevice(db, OWNER_ID, id);
    expect(row).toMatchObject({ name: 'ক'.repeat(60), status: 'active', revision: 0, local_stop: 0 });
    expect(row).not.toHaveProperty('credential_hash');
    const base = {
      owner_id: OWNER_ID,
      name: 'PC',
      platform: 'windows',
      credential_prefix: 'abcd1234',
      manifest_json: '{}',
      created_at: NOW,
    };
    const bad: Record<string, unknown>[] = [
      { name: 'ক'.repeat(61) },
      { name: ' padded ' },
      { platform: 'android' },
      { credential_hash: 'A'.repeat(64) },
      { credential_hash: 'a'.repeat(63) },
      { credential_prefix: 'short' },
      { manifest_json: '[1]' },
      { manifest_json: 'not json' },
      { manifest_json: JSON.stringify({ x: 'ক'.repeat(5_500) }) }, // > 16 KiB in UTF-8
      { status: 'revoked' }, // revoked without revoked_at
      { revoked_at: NOW }, // active with revoked_at
      { local_stop: 2 },
    ];
    for (const fields of bad) {
      await expect(
        insertRow('devices', { id: uuid(), credential_hash: nextHash(), ...base, ...fields }),
      ).rejects.toThrow(/constraint/i);
    }
  });

  it('caps active devices at 3 per user, also under concurrent pairing', async () => {
    const attempts = Array.from({ length: 5 }, () =>
      insertDeviceUnderCap(db, {
        id: uuid(),
        ownerId: OWNER_ID,
        name: 'PC',
        credentialHash: nextHash(),
        credentialPrefix: 'abcd1234',
        manifestJson: '{}',
        localPolicyRevision: 0,
        now: NOW,
      }).run(),
    );
    const results = await Promise.all(attempts);
    expect(results.map((r) => r.meta.changes).reduce((a, b) => a + b, 0)).toBe(3);
    expect(
      await count("SELECT count(*) AS n FROM devices WHERE owner_id = ?1 AND status = 'active'", OWNER_ID),
    ).toBe(3);
    // A member has their own slots.
    await addDevice(MEMBER_ID);
    // Revoking one frees a slot; the revoked row stays.
    const firstId = (await listOwnedDevices(db, OWNER_ID))[0]?.id ?? '';
    expect((await revokeDevice(db, OWNER_ID, firstId, 0, NOW + 1).run()).meta.changes).toBe(1);
    expect((await revokeDevice(db, OWNER_ID, firstId, 0, NOW + 2).run()).meta.changes).toBe(0); // stale revision
    await addDevice(OWNER_ID);
    expect(await count('SELECT count(*) AS n FROM devices WHERE owner_id = ?1', OWNER_ID)).toBe(4);
  });

  it('resolves a machine only from an active credential hash', async () => {
    const hash = nextHash();
    const id = uuid();
    await insertDeviceUnderCap(db, {
      id,
      ownerId: OWNER_ID,
      name: 'PC',
      credentialHash: hash,
      credentialPrefix: 'abcd1234',
      manifestJson: '{}',
      localPolicyRevision: 0,
      now: NOW,
    }).run();
    expect(await activeDeviceByCredentialHash(db, hash)).toMatchObject({ id, owner_id: OWNER_ID });
    await revokeDevice(db, OWNER_ID, id, 0, NOW + 1).run();
    expect(await activeDeviceByCredentialHash(db, hash)).toBeNull();
    // Another person cannot read or revoke it.
    expect(await readOwnedDevice(db, MEMBER_ID, id)).toBeNull();
  });

  it('caps unexpired pending pairings at 3 overall and checks state shape', async () => {
    const start = (now: number) =>
      insertPairingUnderCap(db, {
        id: uuid().replaceAll('-', ''),
        secretHash: nextHash(),
        deviceName: 'নতুন PC',
        fingerprint: 'AB12-CD34',
        manifestHash: hex('b'),
        now,
      }).run();
    expect((await start(NOW)).meta.changes).toBe(1);
    expect((await start(NOW)).meta.changes).toBe(1);
    expect((await start(NOW)).meta.changes).toBe(1);
    expect((await start(NOW)).meta.changes).toBe(0);
    // After the 5-minute TTL the old ones no longer count.
    expect((await start(NOW + AGENT_LIMITS.pairingTtlMs)).meta.changes).toBe(1);

    const base = {
      secret_hash: nextHash(),
      device_name: 'PC',
      fingerprint: 'F',
      manifest_hash: hex('c'),
      created_at: NOW,
      expires_at: NOW + 1000,
    };
    const deviceId = await addDevice();
    const bad: Record<string, unknown>[] = [
      { id: 'short' },
      { expires_at: NOW + 300_001 },
      { owner_id: OWNER_ID }, // pending with an owner
      { state: 'confirmed' }, // confirmed without owner/time
      { state: 'exchanged', owner_id: OWNER_ID, confirmed_at: NOW }, // no device/time
      { state: 'pending', device_id: deviceId },
      { state: 'opened' },
    ];
    for (const fields of bad) {
      await expect(
        insertRow('pairing_requests', {
          id: uuid().replaceAll('-', ''),
          ...base,
          ...fields,
          secret_hash: nextHash(),
        }),
      ).rejects.toThrow(/constraint/i);
    }
    await insertRow('pairing_requests', {
      id: uuid().replaceAll('-', ''),
      ...base,
      secret_hash: nextHash(),
      state: 'exchanged',
      owner_id: OWNER_ID,
      confirmed_at: NOW,
      exchanged_at: NOW + 5,
      device_id: deviceId,
    });
  });

  it('binds a device policy to the device owner (composite foreign key)', async () => {
    const deviceId = await addDevice();
    await expect(insertDevicePolicy(db, MEMBER_ID, deviceId, 1, '{}', NOW).run()).rejects.toThrow(
      /FOREIGN KEY/i,
    );
    await expect(insertDevicePolicy(db, OWNER_ID, deviceId, 1, '[]', NOW).run()).rejects.toThrow(/CHECK/i);
    await insertDevicePolicy(db, OWNER_ID, deviceId, 1, '{"workspaces":["ws-1"]}', NOW).run();
    await expect(insertDevicePolicy(db, OWNER_ID, deviceId, 1, '{}', NOW).run()).rejects.toThrow(
      /UNIQUE|PRIMARY/i,
    );
  });
});

describe('tasks: admission, constraints and ownership', () => {
  it('admits a task with event 1 and replays a duplicate request_id as a constraint error', async () => {
    const deviceId = await addDevice();
    const t = newTask(deviceId);
    expect((await admit(t)).ok).toBe(true);
    const row = await readOwnedTask(db, OWNER_ID, t.id);
    expect(row).toMatchObject({ status: 'queued', fence: 0, event_seq: 1, revision: 0, phase: null });
    expect(await listOwnedEvents(db, OWNER_ID, t.id, 0, 10)).toEqual([
      { seq: 1, kind: 'task.created', payload_json: '{}', created_at: NOW },
    ]);
    await expect(admit({ ...newTask(deviceId), requestId: t.requestId })).rejects.toThrow(/UNIQUE/i);
    expect(await count('SELECT count(*) AS n FROM tasks')).toBe(1);
  });

  it('refuses another person’s device, a revoked device, and a full queue or store', async () => {
    const mine = await addDevice();
    const theirs = await addDevice(MEMBER_ID);
    expect((await admit(newTask(theirs))).ok).toBe(false);
    expect(await admissionBlocker(db, OWNER_ID, theirs)).toBe('DEVICE_UNAVAILABLE');
    // A forged batch that skipped the guard still fails on the composite foreign key.
    await expect(guardedBatch(db, admitTaskStatements(db, newTask(theirs)).slice(1))).rejects.toThrow(
      /FOREIGN KEY/i,
    );

    for (let i = 0; i < AGENT_LIMITS.maxQueuedTasksPerUser; i++) {
      expect((await admit(newTask(mine))).ok).toBe(true);
    }
    expect((await admit(newTask(mine))).ok).toBe(false);
    expect(await admissionBlocker(db, OWNER_ID, mine)).toBe('QUEUE_FULL');
    // The member's queue is separate.
    expect((await admit(newTask(theirs, MEMBER_ID))).ok).toBe(true);

    // Terminal tasks free the queue but still count toward the 50 stored.
    await db
      .prepare(
        "UPDATE tasks SET status = 'cancelled', finished_at = created_at WHERE owner_id = ?1 AND status = 'queued'",
      )
      .bind(OWNER_ID)
      .run();
    for (let i = AGENT_LIMITS.maxQueuedTasksPerUser; i < AGENT_LIMITS.maxStoredTasksPerUser; i++) {
      const t = newTask(mine);
      expect((await admit(t)).ok).toBe(true);
      await db
        .prepare("UPDATE tasks SET status = 'cancelled', finished_at = created_at WHERE id = ?1")
        .bind(t.id)
        .run();
    }
    expect((await admit(newTask(mine))).ok).toBe(false);
    expect(await admissionBlocker(db, OWNER_ID, mine)).toBe('STORAGE_LIMIT');

    await revokeDevice(db, MEMBER_ID, theirs, 0, NOW + 1).run();
    expect((await admit(newTask(theirs, MEMBER_ID))).ok).toBe(false);
    expect(await admissionBlocker(db, MEMBER_ID, theirs)).toBe('DEVICE_UNAVAILABLE');
  });

  it('enforces task row invariants', async () => {
    const deviceId = await addDevice();
    const base = {
      owner_id: OWNER_ID,
      device_id: deviceId,
      request_hash: hex('d'),
      command: 'কাজ',
      workspace_id: 'ws-1',
      provider_id: 'openrouter',
      model_id: 'm',
      scope_json: '{}',
      title: 'কাজ',
      policy_revision: 0,
      created_at: NOW,
      updated_at: NOW,
    };
    const ok = (fields: Record<string, unknown>) =>
      insertRow('tasks', { id: uuid(), request_id: uuid(), ...base, ...fields });
    await ok({ command: 'ক'.repeat(6000) });
    const bad: Record<string, unknown>[] = [
      { command: 'ক'.repeat(6001) },
      { command: ' \n\t ' },
      { provider_id: 'anthropic' },
      { scope_json: '[]' },
      { title: '' },
      { status: 'paused' },
      { phase: 'planning' }, // phase while queued
      { status: 'running', fence: 1 }, // running without lease
      { status: 'running', lease_expires_at: NOW + 1 }, // running without a claim fence
      { lease_expires_at: NOW + 1 }, // lease while queued
      { status: 'completed', fence: 1, started_at: NOW }, // terminal without finished_at
      { status: 'completed', fence: 1, finished_at: NOW }, // completed never started
      { status: 'failed', finished_at: NOW }, // failed without error code
      { finished_at: NOW }, // finished while queued
      { model_attempts: 9 },
      { tool_attempts: 13 },
      { active_ms: 900_001 },
      { reconciliation_required: 2 },
      { request_hash: 'x'.repeat(64) },
      { active_interval_started_at: NOW }, // active interval while queued
    ];
    for (const fields of bad) {
      await expect(ok(fields)).rejects.toThrow(/constraint/i);
    }
  });

  it('allows one occupied task per user across devices', async () => {
    const a = await addDevice();
    const b = await addDevice();
    const t1 = newTask(a);
    const t2 = newTask(b);
    const t3 = newTask(await addDevice(MEMBER_ID), MEMBER_ID);
    for (const t of [t1, t2, t3]) expect((await admit(t)).ok).toBe(true);
    await markRunning(t1.id);
    await expect(markRunning(t2.id)).rejects.toThrow(/UNIQUE/i);
    await markRunning(t3.id); // another person's slot is independent
    await db
      .prepare(
        "UPDATE tasks SET status = 'completed', phase = NULL, lease_expires_at = NULL, active_interval_started_at = NULL, finished_at = ?2 WHERE id = ?1",
      )
      .bind(t1.id, NOW + 10)
      .run();
    await markRunning(t2.id);
  });

  it('keeps events, reads and writes inside the owner boundary', async () => {
    const deviceId = await addDevice();
    const t = newTask(deviceId);
    await admit(t);
    // A wrong owner allocates nothing and inserts nothing.
    await guardedBatch(db, appendEventStatements(db, MEMBER_ID, t.id, 'owner.input', '{}', NOW + 1));
    expect(await count('SELECT count(*) AS n FROM task_events WHERE task_id = ?1', t.id)).toBe(1);
    expect(await readOwnedTask(db, MEMBER_ID, t.id)).toBeNull();
    expect(await listOwnedEvents(db, MEMBER_ID, t.id, 0, 10)).toEqual([]);
    await guardedBatch(db, appendEventStatements(db, OWNER_ID, t.id, 'owner.input', '{"chars":12}', NOW + 2));
    expect((await listOwnedEvents(db, OWNER_ID, t.id, 1, 10)).map((e) => e.seq)).toEqual([2]);
    const bad: Record<string, unknown>[] = [
      { kind: 'Task Created' },
      { kind: '' },
      { payload_json: '[]' },
      { payload_json: JSON.stringify({ x: 'ক'.repeat(2_800) }) }, // > 8 KiB
      { seq: 0 },
      { seq: 1 }, // duplicate (task_id, seq)
    ];
    for (const fields of bad) {
      await expect(
        insertRow('task_events', {
          task_id: t.id,
          seq: 99,
          kind: 'x',
          payload_json: '{}',
          created_at: NOW,
          ...fields,
        }),
      ).rejects.toThrow(/constraint/i);
    }
  });
});

describe('batch rollback (D1 binding)', () => {
  it('rolls back earlier writes when an abortUnless guard fails', async () => {
    const deviceId = await addDevice();
    const t = newTask(deviceId);
    await admit(t);
    const outcome = await guardedBatch(db, [
      db.prepare("UPDATE tasks SET title = 'বদলানো' WHERE id = ?1").bind(t.id),
      ...appendEventStatements(db, OWNER_ID, t.id, 'task.renamed', '{}', NOW + 1),
      abortUnless(db, 'EXISTS (SELECT 1 FROM tasks WHERE id = ?1 AND revision = ?2)', t.id, 7),
      db.prepare("UPDATE tasks SET command = 'never' WHERE id = ?1").bind(t.id),
    ]);
    expect(outcome.ok).toBe(false);
    expect(await readOwnedTask(db, OWNER_ID, t.id)).toMatchObject({ title: 'মাসের মোট', event_seq: 1 });
    expect(await count('SELECT count(*) AS n FROM task_events WHERE task_id = ?1', t.id)).toBe(1);

    const passed = await guardedBatch(db, [
      abortUnless(db, 'EXISTS (SELECT 1 FROM tasks WHERE id = ?1 AND revision = ?2)', t.id, 0),
      db.prepare("UPDATE tasks SET title = 'বদলানো', revision = revision + 1 WHERE id = ?1").bind(t.id),
    ]);
    expect(passed.ok).toBe(true);
    expect(await readOwnedTask(db, OWNER_ID, t.id)).toMatchObject({ title: 'বদলানো', revision: 1 });
  });

  it('rolls back the whole admission when a later statement violates a constraint', async () => {
    const deviceId = await addDevice();
    const t = newTask(deviceId);
    const statements = admitTaskStatements(db, t);
    statements[statements.length - 1] = db
      .prepare(
        "INSERT INTO task_events (task_id, seq, kind, payload_json, created_at) VALUES (?1, 1, 'x', 'not json', 1)",
      )
      .bind(t.id);
    await expect(guardedBatch(db, statements)).rejects.toThrow(/CHECK/i);
    expect(await count('SELECT count(*) AS n FROM tasks')).toBe(0);
  });
});

describe('steps, attempts and approvals', () => {
  async function runningTask() {
    const deviceId = await addDevice();
    // Approvals are checked against the device's current policy revision (0 here).
    await insertDevicePolicy(db, OWNER_ID, deviceId, 1, '{}', NOW).run();
    const t = newTask(deviceId);
    await admit(t);
    await markRunning(t.id);
    return { taskId: t.id, deviceId };
  }

  it('bounds plan steps to the tool registry and 12 ordinals per plan revision', async () => {
    const { taskId } = await runningTask();
    await insertStep(taskId, { ordinal: 12 });
    for (const fields of [
      { ordinal: 13 },
      { ordinal: 0 },
      { plan_revision: 0 },
      { tool_id: 'shell.run' },
      { args_json: '[]' },
      { checks_json: '{}' },
      { status: 'done' },
      { ordinal: 12 }, // duplicate (task, plan_revision, ordinal)
    ]) {
      await expect(insertStep(taskId, fields)).rejects.toThrow(/constraint/i);
    }
    await insertStep(taskId, { ordinal: 12, plan_revision: 2 }); // a new plan revision may reuse ordinals
  });

  it('ties attempts to their own task and step and keeps permits short', async () => {
    const { taskId } = await runningTask();
    const stepId = await insertStep(taskId);
    const other = await runningTaskForMember();
    const otherStep = await insertStep(other);
    const base = { task_id: taskId, step_id: stepId, fence: 1, action_hash: hex('a'), created_at: NOW };
    await insertRow('step_attempts', { id: uuid(), ...base, permit_expires_at: NOW + 30_000 });
    for (const fields of [
      { step_id: otherStep }, // step of another task
      { permit_expires_at: NOW + 30_001 },
      { permit_expires_at: NOW },
      { fence: 0 },
      { state: 'succeeded', finished_at: NOW }, // success without a receipt
      { state: 'started', finished_at: NOW },
      { receipt_json: '{}' }, // receipt without hash
      { receipt_json: JSON.stringify({ x: 'ক'.repeat(22_000) }), receipt_hash: hex('e') }, // > 64 KiB
    ]) {
      await expect(
        insertRow('step_attempts', { id: uuid(), permit_expires_at: NOW + 1000, ...base, ...fields }),
      ).rejects.toThrow(/constraint/i);
    }
    await insertRow('step_attempts', {
      id: uuid(),
      ...base,
      permit_expires_at: NOW + 1000,
      state: 'succeeded',
      receipt_json: '{"sha256":"abc","relative_path":"আউটপুট/মোট.csv"}',
      receipt_hash: hex('f'),
      finished_at: NOW + 500,
    });
  });

  async function runningTaskForMember(): Promise<string> {
    const deviceId = await addDevice(MEMBER_ID);
    const t = newTask(deviceId, MEMBER_ID);
    await admit(t);
    await markRunning(t.id);
    return t.id;
  }

  it('consumes an exact, current, unexpired approval once and only for its owner', async () => {
    const { taskId, deviceId } = await runningTask();
    const stepId = await insertStep(taskId);
    const grant = (fields: Record<string, unknown> = {}) =>
      insertRow('approvals', {
        id: uuid(),
        task_id: taskId,
        step_id: stepId,
        device_id: deviceId,
        action_hash: hex('a'),
        plan_revision: 1,
        policy_revision: 0,
        decision: 'approved',
        created_at: NOW,
        expires_at: NOW + AGENT_LIMITS.approvalTtlMs,
        ...fields,
      });
    await expect(grant({ expires_at: NOW + AGENT_LIMITS.approvalTtlMs + 1 })).rejects.toThrow(/CHECK/i);
    await expect(grant({ decision: 'rejected', consumed_at: NOW })).rejects.toThrow(/CHECK/i);
    await expect(grant({ decision: 'maybe' })).rejects.toThrow(/CHECK/i);

    await grant({ plan_revision: 0 }); // stale plan revision
    await grant({ policy_revision: 5 }); // not the device's current policy revision
    await grant({ action_hash: hex('b') }); // different action
    await grant({ device_id: await addDevice() }); // other device of the same owner
    await grant({ decision: 'rejected' });
    await grant({ expires_at: NOW + 10 }); // will be expired at consumption
    expect((await consumeApproval(db, OWNER_ID, taskId, stepId, hex('a'), NOW + 20).run()).meta.changes).toBe(
      0,
    );

    await grant();
    expect(
      (await consumeApproval(db, MEMBER_ID, taskId, stepId, hex('a'), NOW + 20).run()).meta.changes,
    ).toBe(0);
    const racers = await Promise.all(
      Array.from({ length: 4 }, () =>
        consumeApproval(db, OWNER_ID, taskId, stepId, hex('a'), NOW + 20).run(),
      ),
    );
    expect(racers.map((r) => r.meta.changes).reduce((a, b) => a + b, 0)).toBe(1);
    expect(await count('SELECT count(*) AS n FROM approvals WHERE consumed_at IS NOT NULL')).toBe(1);
  });
});

describe('reports, model calls and deletion', () => {
  it('bounds reports and model-call rows, and keeps call IDs disjoint from Chat request IDs', async () => {
    const deviceId = await addDevice();
    const t = newTask(deviceId);
    await admit(t);
    await expect(
      insertRow('task_reports', { task_id: t.id, outcome: 'done', report_json: '{}', created_at: NOW }),
    ).rejects.toThrow(/CHECK/i);
    await expect(
      insertRow('task_reports', {
        task_id: t.id,
        outcome: 'partial',
        report_json: '{}',
        evidence_bytes: 262_145,
        created_at: NOW,
      }),
    ).rejects.toThrow(/CHECK/i);
    await insertRow('task_reports', {
      task_id: t.id,
      outcome: 'partial',
      report_json: '{"summary":"আংশিক"}',
      evidence_bytes: 100,
      created_at: NOW,
    });

    const call = {
      task_id: t.id,
      body_hash: hex('c'),
      fence: 1,
      provider_id: 'groq',
      model_id: 'm',
      created_at: NOW,
    };
    for (const fields of [
      { state: 'completed', finished_at: NOW }, // no result
      { state: 'failed', finished_at: NOW }, // no error code
      { state: 'dispatching', finished_at: NOW },
      { provider_id: 'openai' },
      { result_json: JSON.stringify({ x: 'ক'.repeat(11_000) }) }, // > 32 KiB
    ]) {
      await expect(insertRow('task_model_calls', { id: uuid(), ...call, ...fields })).rejects.toThrow(
        /constraint/i,
      );
    }

    await seedConversation(db);
    const chatRequest = uuid();
    await insertRow('turns', {
      id: uuid(),
      request_id: chatRequest,
      owner_id: OWNER_ID,
      conversation_id: CONV_ID,
      ordinal: 1,
      input_text: 'প্রশ্ন',
      requested_model: 'm',
      created_at: NOW,
    });
    const free = (id: string) => count(`SELECT (${callIdUnused(1)}) AS n`, id);
    expect(await free(chatRequest)).toBe(0);
    const fresh = uuid();
    expect(await free(fresh)).toBe(1);
    await insertRow('task_model_calls', { id: fresh, ...call });
    expect(await free(fresh)).toBe(0);
  });

  it('refuses to delete a device a task still references', async () => {
    const deviceId = await addDevice();
    await admit(newTask(deviceId));
    await expect(db.prepare('DELETE FROM devices WHERE id = ?1').bind(deviceId).run()).rejects.toThrow(
      /FOREIGN KEY/i,
    );
  });

  it('removes all of a deleted member’s Agent rows and nothing of the owner’s', async () => {
    const ownerDevice = await addDevice();
    const ownerTask = newTask(ownerDevice);
    await admit(ownerTask);

    const deviceId = await addDevice(MEMBER_ID);
    await insertDevicePolicy(db, MEMBER_ID, deviceId, 1, '{}', NOW).run();
    const t = newTask(deviceId, MEMBER_ID);
    await admit(t);
    await markRunning(t.id);
    const stepId = await insertStep(t.id);
    await insertRow('step_attempts', {
      id: uuid(),
      task_id: t.id,
      step_id: stepId,
      fence: 1,
      action_hash: hex('a'),
      permit_expires_at: NOW + 1000,
      created_at: NOW,
    });
    await insertRow('approvals', {
      id: uuid(),
      task_id: t.id,
      step_id: stepId,
      device_id: deviceId,
      action_hash: hex('a'),
      plan_revision: 1,
      policy_revision: 0,
      decision: 'approved',
      created_at: NOW,
      expires_at: NOW + 1000,
    });
    await insertRow('task_reports', {
      task_id: t.id,
      outcome: 'unknown',
      report_json: '{}',
      created_at: NOW,
    });
    await insertRow('task_model_calls', {
      id: uuid(),
      task_id: t.id,
      body_hash: hex('c'),
      fence: 1,
      provider_id: 'openrouter',
      model_id: 'm',
      created_at: NOW,
    });
    await insertRow('pairing_requests', {
      id: uuid().replaceAll('-', ''),
      secret_hash: nextHash(),
      device_name: 'PC',
      fingerprint: 'F',
      manifest_hash: hex('c'),
      created_at: NOW,
      expires_at: NOW + 1000,
      state: 'exchanged',
      owner_id: MEMBER_ID,
      confirmed_at: NOW,
      exchanged_at: NOW,
      device_id: deviceId,
    });

    // Same statement as the member deletion with data (worker/src/repositories/members.ts).
    const deleted = await db
      .prepare("DELETE FROM owners WHERE id = ?1 AND role = 'member' RETURNING id")
      .bind(MEMBER_ID)
      .all();
    expect(deleted.results).toHaveLength(1);
    const left = {
      devices: await count('SELECT count(*) AS n FROM devices WHERE id = ?1', deviceId),
      pairing_requests: await count(
        'SELECT count(*) AS n FROM pairing_requests WHERE device_id = ?1',
        deviceId,
      ),
      device_policies: await count(
        'SELECT count(*) AS n FROM device_policies WHERE device_id = ?1',
        deviceId,
      ),
      tasks: await count('SELECT count(*) AS n FROM tasks WHERE id = ?1', t.id),
      ...Object.fromEntries(
        await Promise.all(
          ['task_steps', 'step_attempts', 'approvals', 'task_events', 'task_reports', 'task_model_calls'].map(
            async (table) => [
              table,
              await count(`SELECT count(*) AS n FROM ${table} WHERE task_id = ?1`, t.id),
            ],
          ),
        ),
      ),
    };
    expect(
      Object.values(left).every((n) => n === 0),
      JSON.stringify(left),
    ).toBe(true);
    expect(await readOwnedTask(db, OWNER_ID, ownerTask.id)).not.toBeNull();
    expect(await count('SELECT count(*) AS n FROM devices WHERE owner_id = ?1', OWNER_ID)).toBe(1);
    expect((await db.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
  });
});
