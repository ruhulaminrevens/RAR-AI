/**
 * T30 — pairing, machine credentials and revocation against the real Worker and local D1
 * (docs/04_TRD.md "Machine identity and device protocol"). The companion code in
 * companion/src runs here unchanged, with fetch routed into handleRequest and an in-memory
 * credential store standing in for Windows Credential Manager. Synthetic data only.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  completePairing,
  DeviceRevoked,
  PairingError,
  sendHeartbeat,
  startPairing,
  type FetchLike,
  type StartedPairing,
} from '../../companion/src/pairing';
import type { CredentialStore } from '../../companion/src/credentials';
import { DEVICE_TOKEN_PREFIX, type DeviceManifest } from '../../shared/contracts/devices';
import { sha256Hex } from '../../shared/crypto';
import { AGENT_LIMITS } from '../../shared/limits';
import { canonicalJson } from '../../shared/validation/devices';
import { handleRequest as workerHandleRequest, type HandlerDeps } from '../../worker/src/index';
import { admitTaskStatements } from '../../worker/src/repositories/agent/tasks';
import { guardedBatch } from '../../worker/src/repositories/agent/guard';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, withEdge, type TestSigner } from './jwt';

const OWNER = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const MEMBER = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';
const MEMBER_SUB = 'member-one-access-sub';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';

const MANIFEST: DeviceManifest = {
  schema_version: 1,
  companion_version: '0.1.0',
  workspaces: [{ id: 'ws-accounts', label: 'হিসাবের ফাইল' }],
  tools: [{ id: 'files.read_text', schema_hash: 'a'.repeat(64) }],
};

let signer: TestSigner;
// T44a: machine routes are reached through the simulated Access edge (Service Auth JWT).
const handleRequest = withEdge(workerHandleRequest, () => signer);
let clock: number;
const logs: string[] = [];

function deps(): HandlerDeps {
  return { getKey: signer.getKey };
}

/** fetch for the companion: straight into the Worker, no Origin header (not a browser). */
const companionFetch: FetchLike = async (url, init) => handleRequest(new Request(url, init), env, deps());

function memoryStore(): CredentialStore & { value: string | null; writes: number } {
  const s = {
    value: null as string | null,
    writes: 0,
    async read() {
      return s.value;
    },
    async write(token: string) {
      s.writes += 1;
      s.value = token;
    },
    async remove() {
      s.value = null;
    },
  };
  return s;
}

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

async function machine(path: string, body: unknown, headers: Record<string, string> = {}) {
  const res = await handleRequest(
    new Request(`${HOST}${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify(body),
    }),
    env,
    deps(),
  );
  const json = (await res.json()) as { data?: Record<string, unknown>; error?: { code: string } };
  return { status: res.status, data: json.data, code: json.error?.code };
}

async function start(name = 'অফিস PC'): Promise<StartedPairing> {
  return startPairing(companionFetch, HOST, { deviceName: name, manifest: MANIFEST });
}

async function confirm(p: StartedPairing, name = 'অফিস PC', sub = OWNER_SUB) {
  return owner(
    'POST',
    `/api/v1/pairing/${p.displayHandle}/confirm`,
    {
      device_name: name,
      fingerprint: p.displayFingerprint,
    },
    sub,
  );
}

/** Starts, confirms and exchanges; returns the device ID and its credential store. */
async function pairDevice(name = 'অফিস PC') {
  const p = await start(name);
  expect((await confirm(p, name)).status).toBe(200);
  const store = memoryStore();
  const { deviceId } = await completePairing(companionFetch, HOST, p, store, {
    localPolicyRevision: 1,
    sleep: async () => undefined,
  });
  return { deviceId, store, pairing: p };
}

beforeAll(async () => {
  signer = await makeSigner();
});

beforeEach(async () => {
  clock = Date.now();
  vi.spyOn(Date, 'now').mockImplementation(() => clock);
  logs.length = 0;
  vi.spyOn(console, 'log').mockImplementation((line: unknown) => {
    logs.push(String(line));
  });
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

describe('pairing happy path (companion code against the Worker)', () => {
  it('start -> owner sees and confirms -> one token into the store -> heartbeat', async () => {
    const p = await start();
    expect(p.displayHandle).toMatch(/^[A-Z2-7]{5}(-[A-Z2-7]{1,5}){5}$/);
    expect(p.displayFingerprint).toMatch(/^[A-Z2-7]{4}-[A-Z2-7]{4}$/);

    // The owner types the handle (any case, spaces or hyphens) and compares the code.
    const view = await owner('GET', `/api/v1/pairing/${p.displayHandle.toLowerCase()}`);
    expect(view.data).toEqual({
      pairing_id: p.handle,
      device_name: 'অফিস PC',
      fingerprint: p.fingerprint,
      expires_at: p.expiresAt,
    });
    expect(JSON.stringify(view.data)).not.toContain(p.secret);

    // Before confirmation the companion is told to keep waiting.
    const early = await machine(`/api/v1/pairing/${p.handle}/exchange`, {
      pairing_secret: p.secret,
      manifest: MANIFEST,
      local_policy_revision: 1,
    });
    expect(early).toMatchObject({ status: 409, code: 'PAIRING_PENDING' });

    expect(await confirm(p)).toMatchObject({ status: 200, data: { confirmed: true } });
    const store = memoryStore();
    const { deviceId } = await completePairing(companionFetch, HOST, p, store, {
      localPolicyRevision: 1,
      sleep: async () => undefined,
    });
    expect(store.writes).toBe(1);
    expect(store.value?.startsWith(DEVICE_TOKEN_PREFIX)).toBe(true);

    // Only hashes are stored: neither the token nor the pairing secret appears in D1.
    const device = await env.DB.prepare('SELECT * FROM devices WHERE id = ?1')
      .bind(deviceId)
      .first<Record<string, unknown>>();
    expect(device).toMatchObject({
      owner_id: OWNER,
      name: 'অফিস PC',
      status: 'active',
      credential_hash: await sha256Hex(store.value ?? ''),
      manifest_json: canonicalJson(MANIFEST),
      local_policy_revision: 1,
    });
    const dump = JSON.stringify(
      await env.DB.batch([
        env.DB.prepare('SELECT * FROM devices'),
        env.DB.prepare('SELECT * FROM pairing_requests'),
        env.DB.prepare('SELECT * FROM device_policies'),
      ]),
    );
    expect(dump).not.toContain(store.value ?? 'x');
    expect(dump).not.toContain(p.secret);
    expect(
      await env.DB.prepare('SELECT rules_json FROM device_policies WHERE device_id = ?1')
        .bind(deviceId)
        .first(),
    ).toEqual({
      rules_json: '{}',
    });

    clock += 1000;
    const beat = await sendHeartbeat(companionFetch, HOST, store, {
      manifest: MANIFEST,
      localPolicyRevision: 2,
      localStop: true,
    });
    expect(beat).toEqual({ server_time: clock, revoked: false, policy_revision: 0 });
    expect(
      await env.DB.prepare(
        'SELECT last_seen_at, local_policy_revision, local_stop FROM devices WHERE id = ?1',
      )
        .bind(deviceId)
        .first(),
    ).toEqual({ last_seen_at: clock, local_policy_revision: 2, local_stop: 1 });

    const list = await owner('GET', '/api/v1/devices');
    expect(list.data).toEqual({
      items: [
        {
          id: deviceId,
          name: 'অফিস PC',
          platform: 'windows',
          status: 'active',
          revision: 0,
          workspaces: MANIFEST.workspaces,
          local_stop: true,
          last_seen_at: clock,
          created_at: clock - 1000,
          revoked_at: null,
        },
      ],
    });
    // Logs carry the route template, never the handle, secret or token.
    const all = logs.join('\n');
    expect(all).toContain('/api/v1/pairing/:handle/exchange');
    for (const secret of [p.handle, p.secret, store.value ?? 'x']) expect(all).not.toContain(secret);
  });
});

describe('pairing refusals', () => {
  it('rejects a wrong secret, another pairing’s secret, a changed manifest and replay', async () => {
    const p = await start();
    const q = await start('দ্বিতীয় PC');
    await confirm(p);
    const ex = (handle: string, body: Record<string, unknown>) =>
      machine(`/api/v1/pairing/${handle}/exchange`, {
        manifest: MANIFEST,
        local_policy_revision: 1,
        ...body,
      });

    expect(await ex(p.handle, { pairing_secret: `rarp_${'A'.repeat(43)}` })).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(await ex(p.handle, { pairing_secret: q.secret })).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(await ex(q.handle, { pairing_secret: p.secret })).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(
      await ex(p.handle, {
        pairing_secret: p.secret,
        manifest: { ...MANIFEST, workspaces: [{ id: 'ws-other', label: 'অন্য' }] },
      }),
    ).toMatchObject({ status: 409, code: 'POLICY_CHANGED' });
    expect(await ex(p.handle, { pairing_secret: 'short' })).toMatchObject({
      status: 400,
      code: 'VALIDATION',
    });

    const first = await ex(p.handle, { pairing_secret: p.secret });
    expect(first.status).toBe(201);
    // Replay of the same, correct request: no second token.
    expect(await ex(p.handle, { pairing_secret: p.secret })).toMatchObject({
      status: 404,
      code: 'NOT_FOUND',
    });
    expect(await env.DB.prepare('SELECT count(*) AS n FROM devices').first()).toEqual({ n: 1 });
  });

  it('issues exactly one token when the exchange races', async () => {
    const p = await start();
    await confirm(p);
    const body = { pairing_secret: p.secret, manifest: MANIFEST, local_policy_revision: 1 };
    const results = await Promise.all(
      Array.from({ length: 5 }, () => machine(`/api/v1/pairing/${p.handle}/exchange`, body)),
    );
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(results.filter((r) => r.status === 404)).toHaveLength(4);
    expect(await env.DB.prepare('SELECT count(*) AS n FROM devices').first()).toEqual({ n: 1 });
  });

  it('expires after 5 minutes for confirmation and exchange', async () => {
    const p = await start();
    clock += AGENT_LIMITS.pairingTtlMs;
    expect(await confirm(p)).toMatchObject({ status: 404, code: 'NOT_FOUND' });
    expect(await owner('GET', `/api/v1/pairing/${p.handle}`)).toMatchObject({ status: 404 });

    clock -= AGENT_LIMITS.pairingTtlMs;
    const q = await start();
    await confirm(q);
    clock += AGENT_LIMITS.pairingTtlMs;
    await expect(
      completePairing(companionFetch, HOST, q, memoryStore(), {
        localPolicyRevision: 1,
        sleep: async () => undefined,
      }),
    ).rejects.toThrow(PairingError);
    expect(
      await machine(`/api/v1/pairing/${q.handle}/exchange`, {
        pairing_secret: q.secret,
        manifest: MANIFEST,
        local_policy_revision: 1,
      }),
    ).toMatchObject({ status: 404 });
  });

  it('needs the exact name and comparison code; rejection ends the pairing', async () => {
    const p = await start();
    expect(
      await owner('POST', `/api/v1/pairing/${p.handle}/confirm`, {
        device_name: 'অফিস PC',
        fingerprint: 'AAAA-AAAA',
      }),
    ).toMatchObject({ status: 400, code: 'VALIDATION' });
    expect(
      await owner('POST', `/api/v1/pairing/${p.handle}/confirm`, {
        device_name: 'অন্য নাম',
        fingerprint: p.fingerprint,
      }),
    ).toMatchObject({ status: 400, code: 'VALIDATION' });
    expect(await owner('POST', `/api/v1/pairing/${p.handle}/reject`, {})).toMatchObject({ status: 200 });
    expect(await confirm(p)).toMatchObject({ status: 404 });
    await expect(
      completePairing(companionFetch, HOST, p, memoryStore(), {
        localPolicyRevision: 1,
        sleep: async () => undefined,
      }),
    ).rejects.toMatchObject({ reason: 'not_found_or_expired' });
  });

  it('keeps pairing confirmation and devices owner-only and requires Access for them', async () => {
    const p = await start();
    expect(await confirm(p, 'অফিস PC', MEMBER_SUB)).toMatchObject({ status: 403, code: 'FORBIDDEN' });
    expect(await owner('GET', '/api/v1/devices', undefined, MEMBER_SUB)).toMatchObject({ status: 403 });
    // No Access JWT -> 401, even with a device token in the Authorization header.
    const { store } = await pairDevice('আরেক PC');
    const res = await handleRequest(
      new Request(`${HOST}/api/v1/devices`, { headers: { authorization: `Bearer ${store.value ?? ''}` } }),
      env,
      deps(),
    );
    expect(res.status).toBe(401);
  });

  it('caps pending pairings at 3 and devices at 3 per user', async () => {
    await start();
    await start();
    await start();
    await expect(start()).rejects.toMatchObject({ reason: 'busy' });
    clock += AGENT_LIMITS.pairingTtlMs; // the three expire
    await pairDevice('PC ১');
    await pairDevice('PC ২');
    await pairDevice('PC ৩');
    const p = await start('PC ৪');
    expect(await confirm(p, 'PC ৪')).toMatchObject({ status: 409, code: 'DEVICE_LIMIT' });
  });

  it('refuses browser-originated machine requests and malformed bodies', async () => {
    const body = {
      device_name: 'PC',
      public_fingerprint: 'ABCD-EFGH',
      workspace_manifest_hash: 'b'.repeat(64),
    };
    expect(await machine('/api/v1/pairing/start', body, { origin: 'https://evil.example' })).toMatchObject({
      status: 403,
      code: 'FORBIDDEN',
    });
    expect(await machine('/api/v1/pairing/start', body, { 'sec-fetch-site': 'same-origin' })).toMatchObject({
      status: 403,
    });
    expect(await machine('/api/v1/pairing/start', { ...body, extra: 1 })).toMatchObject({ status: 400 });
    expect(
      await machine('/api/v1/pairing/start', { ...body, public_fingerprint: '0000-0000' }),
    ).toMatchObject({
      status: 400,
    });
    expect(await machine('/api/v1/pairing/start', { ...body, device_name: 'x'.repeat(61) })).toMatchObject({
      status: 400,
    });
    const big = await handleRequest(
      new Request(`${HOST}/api/v1/pairing/start`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ...body, device_name: 'x'.repeat(5000) }),
      }),
      env,
      deps(),
    );
    expect(big.status).toBe(413);
    // A manifest label that looks like a path never reaches the cloud.
    await expect(
      startPairing(companionFetch, HOST, {
        deviceName: 'PC',
        manifest: { ...MANIFEST, workspaces: [{ id: 'ws', label: 'C:\\Users\\owner' }] },
      }),
    ).rejects.toMatchObject({ reason: 'invalid_input' });
  });
});

describe('device credentials and revocation', () => {
  it('denies missing, malformed and unknown tokens; a JWT is not a device credential', async () => {
    const beat = (auth?: string) =>
      machine(
        '/api/v1/device/heartbeat',
        { manifest: MANIFEST, version: '0.1.0', local_policy_revision: 1, local_stop: false },
        auth ? { authorization: auth } : {},
      );
    expect(await beat()).toMatchObject({ status: 401, code: 'AUTH_REQUIRED' });
    expect(await beat('Bearer nonsense')).toMatchObject({ status: 401, code: 'AUTH_REQUIRED' });
    expect(await beat(`Bearer ${DEVICE_TOKEN_PREFIX}${'A'.repeat(43)}`)).toMatchObject({
      status: 401,
      code: 'AUTH_REQUIRED',
    });
    expect(await beat(`Bearer ${await signer.sign({})}`)).toMatchObject({
      status: 401,
      code: 'AUTH_REQUIRED',
    });
    const withJwt = await machine(
      '/api/v1/device/heartbeat',
      { manifest: MANIFEST, version: '0.1.0', local_policy_revision: 1, local_stop: false },
      { 'cf-access-jwt-assertion': await signer.sign({}) },
    );
    expect(withJwt).toMatchObject({ status: 401, code: 'AUTH_REQUIRED' });
  });

  it('refuses a changed manifest at heartbeat until it is reviewed', async () => {
    const { store } = await pairDevice();
    await expect(
      sendHeartbeat(companionFetch, HOST, store, {
        manifest: { ...MANIFEST, workspaces: [...MANIFEST.workspaces, { id: 'ws-2', label: 'নতুন' }] },
        localPolicyRevision: 1,
        localStop: false,
      }),
    ).rejects.toMatchObject({ reason: 'manifest_changed' });
    expect(store.value).not.toBeNull();
  });

  it('revocation blocks the token at once, ends unfinished tasks and wins races once', async () => {
    const { deviceId, store } = await pairDevice();
    const other = await pairDevice('দ্বিতীয় PC');
    // A waiting and an occupied task on the revoked device, one on the other device.
    const mk = async (dev: string) => {
      const id = crypto.randomUUID();
      const ok = await guardedBatch(
        env.DB,
        admitTaskStatements(env.DB, {
          id,
          ownerId: OWNER,
          deviceId: dev,
          requestId: crypto.randomUUID(),
          requestHash: 'c'.repeat(64),
          command: 'কাজ',
          workspaceId: 'ws-accounts',
          providerId: 'openrouter',
          modelId: 'm',
          scopeJson: '{}',
          title: 'কাজ',
          policyRevision: 0,
          now: clock,
        }),
      );
      expect(ok.ok).toBe(true);
      return id;
    };
    const waiting = await mk(deviceId);
    const running = await mk(deviceId);
    const elsewhere = await mk(other.deviceId);
    await env.DB.prepare(
      "UPDATE tasks SET status = 'running', phase = 'executing', fence = 1, lease_expires_at = ?2, started_at = ?3 WHERE id = ?1",
    )
      .bind(running, clock + 60_000, clock)
      .run();

    expect(await owner('DELETE', `/api/v1/devices/${deviceId}`, { expected_revision: 5 })).toMatchObject({
      status: 409,
      code: 'REVISION_CONFLICT',
    });
    const results = await Promise.all([
      owner('DELETE', `/api/v1/devices/${deviceId}`, { expected_revision: 0 }),
      owner('DELETE', `/api/v1/devices/${deviceId}`, { expected_revision: 0 }),
      sendHeartbeat(companionFetch, HOST, memoryStoreWith(store.value), {
        manifest: MANIFEST,
        localPolicyRevision: 1,
        localStop: false,
      }).catch((e: unknown) => e),
    ]);
    expect(results.slice(0, 2).filter((r) => (r as { status: number }).status === 200)).toHaveLength(1);

    // After revocation: the token is refused and the companion forgets it.
    await expect(
      sendHeartbeat(companionFetch, HOST, store, {
        manifest: MANIFEST,
        localPolicyRevision: 1,
        localStop: false,
      }),
    ).rejects.toBeInstanceOf(DeviceRevoked);
    expect(store.value).toBeNull();

    const rows = await env.DB.prepare(
      'SELECT id, status, error_code, reconciliation_required, lease_expires_at, event_seq FROM tasks ORDER BY created_at, id',
    ).all<Record<string, unknown>>();
    const byId = Object.fromEntries(rows.results.map((r) => [r.id, r]));
    expect(byId[waiting]).toMatchObject({ status: 'cancelled', error_code: 'DEVICE_REVOKED', event_seq: 2 });
    expect(byId[running]).toMatchObject({
      status: 'failed',
      error_code: 'DEVICE_REVOKED',
      reconciliation_required: 1,
      lease_expires_at: null,
      event_seq: 2,
    });
    expect(byId[elsewhere]).toMatchObject({ status: 'queued', event_seq: 1 });
    expect(
      (
        await env.DB.prepare(
          "SELECT count(*) AS n FROM task_events WHERE kind = 'task.device_revoked'",
        ).first()
      )?.n,
    ).toBe(2);
    // The revoked row stays for the tasks' references; the other device still works.
    expect(await owner('GET', '/api/v1/devices')).toMatchObject({ status: 200 });
    await sendHeartbeat(companionFetch, HOST, other.store, {
      manifest: MANIFEST,
      localPolicyRevision: 1,
      localStop: false,
    });
    expect(await owner('DELETE', `/api/v1/devices/${deviceId}`, { expected_revision: 1 })).toMatchObject({
      status: 404,
    });
  });

  it('suspending a member’s account also blocks a device token bound to them', async () => {
    const { store } = await pairDevice();
    const deviceId = (await env.DB.prepare('SELECT id FROM devices').first<{ id: string }>())?.id ?? '';
    // Simulate a device bound to a member (member Agent is T94) and the member suspended.
    await env.DB.batch([
      env.DB.prepare('DELETE FROM device_policies WHERE device_id = ?1').bind(deviceId),
      env.DB.prepare('UPDATE devices SET owner_id = ?2 WHERE id = ?1').bind(deviceId, MEMBER),
      env.DB.prepare(
        "INSERT INTO device_policies (device_id, owner_id, local_revision, rules_json, updated_at) VALUES (?1, ?2, 1, '{}', 1)",
      ).bind(deviceId, MEMBER),
    ]);
    await sendHeartbeat(companionFetch, HOST, store, {
      manifest: MANIFEST,
      localPolicyRevision: 1,
      localStop: false,
    });
    await env.DB.prepare("UPDATE owners SET status = 'suspended' WHERE id = ?1").bind(MEMBER).run();
    await expect(
      sendHeartbeat(companionFetch, HOST, store, {
        manifest: MANIFEST,
        localPolicyRevision: 1,
        localStop: false,
      }),
    ).rejects.toBeInstanceOf(DeviceRevoked);
  });
});

function memoryStoreWith(value: string | null): CredentialStore {
  let v = value;
  return {
    read: async () => v,
    write: async (t) => {
      v = t;
    },
    remove: async () => {
      v = null;
    },
  };
}
