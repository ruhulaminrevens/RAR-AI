/**
 * T44 — the installed companion's whole life against the real Worker and local D1:
 * setup -> pair (owner confirms from the codes the screen shows) -> service heartbeat with
 * the local emergency stop -> changed offer waits for review -> the owner removes the
 * computer -> the service ends and the key is gone -> unpair/uninstall. T44a: the per-PC Access
 * service token is stored with `access-token set` and every machine request passes a strict
 * simulated Access edge (Service Auth), so the routes are proven unreachable without it. The command line
 * (companion/src/cli.ts) and the service wiring (wiring.ts, service.ts) run unchanged; only
 * the computer's effects (files, Credential Manager, clock) are in-memory. Synthetic data.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { EXIT, runCli, type CliEnv } from '../../companion/src/cli';
import type { CompanionConfig } from '../../companion/src/config';
import type { CredentialStore } from '../../companion/src/credentials';
import { runService, type ServiceEvent } from '../../companion/src/service';
import { buildServiceDeps } from '../../companion/src/wiring';
import type { FetchLike } from '../../companion/src/pairing';
import type { RecoverySource } from '../../companion/src/recovery';
import { encodeServiceToken, withServiceToken } from '../../companion/src/serviceToken';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { resetDb } from './helpers';
import {
  makeSigner,
  OWNER_SUB,
  SERVICE_TOKEN_ID,
  SERVICE_TOKEN_SECRET,
  withEdge,
  type TestSigner,
} from './jwt';

const OWNER = '0e0e0e0e-0e0e-4e0e-8e0e-0e0e0e0e0e0e';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';

let signer: TestSigner;
const deps = (): HandlerDeps => ({ getKey: signer.getKey });
// Strict: a machine request without the service-token headers is refused at the "edge".
const viaEdge = withEdge(handleRequest, () => signer, { strict: true });
const companionFetch: FetchLike = async (url, init) => viaEdge(new Request(url, init), env, deps());
const SERVICE_TOKEN = { id: SERVICE_TOKEN_ID, secret: SERVICE_TOKEN_SECRET };

async function owner(method: string, path: string, body?: unknown) {
  const headers = new Headers({
    'cf-access-jwt-assertion': await signer.sign({ email: 'owner@example.com' }, { subject: OWNER_SUB }),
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

function computer() {
  const out: string[] = [];
  let token: string | null = null;
  let accessToken: string | null = null;
  let config: CompanionConfig | null = null;
  const answers: string[] = [];
  const flags = { stop: false };
  const store: CredentialStore = {
    read: async () => token,
    write: async (t) => {
      token = t;
    },
    remove: async () => {
      token = null;
    },
  };
  const cli: CliEnv = {
    platform: 'win32',
    nodeVersion: 'v24.18.0',
    lang: 'en',
    dataDir: 'C:\\Users\\x\\AppData\\Local\\RAR-AI\\companion',
    out: (l) => out.push(l),
    fetch: companionFetch,
    hasSqlite: async () => true,
    isElevated: async () => false,
    openStore: async () => store,
    openAccessStore: async () => ({
      read: async () => accessToken,
      write: async (v) => {
        accessToken = v;
      },
      remove: async () => {
        accessToken = null;
      },
    }),
    ask: async () => answers.shift() ?? null,
    storeLoadable: async () => true,
    loadConfig: () => config,
    saveConfig: (c) => {
      config = c;
    },
    folderOnDisk: () => 'ok',
    stopFlag: {
      isOn: () => flags.stop,
      set: () => {
        flags.stop = true;
      },
      clear: () => {
        flags.stop = false;
      },
    },
    journalSummary: async () => null,
    removeOwnFiles: () => {
      config = null;
    },
    serve: async () => 0,
    // The pairing wait: the first time the companion waits, the owner has read the two codes
    // off the screen, typed the handle and compared the code in the app.
    sleep: async () => {
      if (confirmed) return;
      confirmed = true;
      const shown = out.join('\n');
      const handle = [...shown.matchAll(/Pairing code for this computer: (\S+)/g)].at(-1)?.[1];
      const code = [...shown.matchAll(/Comparison code: (\S+)/g)].at(-1)?.[1];
      expect(handle && code).toBeTruthy();
      const r = await owner('POST', `/api/v1/pairing/${handle}/confirm`, {
        device_name: 'অফিস PC',
        fingerprint: code,
      });
      expect(r.status).toBe(200);
    },
  };
  let confirmed = false;
  return {
    out,
    store,
    flags,
    cli,
    get config() {
      return config;
    },
    get token() {
      return token;
    },
    get accessToken() {
      return accessToken;
    },
    typeServiceToken: (id = SERVICE_TOKEN_ID, secret = SERVICE_TOKEN_SECRET) => {
      answers.push(id, secret);
    },
    resetConfirm: () => {
      confirmed = false;
    },
  };
}

function service(
  pc: ReturnType<typeof computer>,
  events: ServiceEvent[],
  opts: { quit?: () => boolean } = {},
) {
  const recoverySource: RecoverySource = {
    pending: () => [],
    reconcile: () => null,
    acknowledge: () => undefined,
  };
  return buildServiceDeps({
    config: pc.config as CompanionConfig,
    store: pc.store,
    fetch: withServiceToken(companionFetch, HOST, SERVICE_TOKEN), // as `run` wires it
    executor: {
      run: async () => {
        throw new Error('no step expected');
      },
    },
    recoverySource,
    isStopped: () => pc.flags.stop,
    isQuit: opts.quit ?? (() => false),
    now: () => Date.now(),
    newId: () => crypto.randomUUID(),
    sleep: async () => undefined,
    log: (e) => events.push(e),
  });
}

beforeAll(async () => {
  signer = await makeSigner();
});

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
  ]);
});

async function install() {
  const pc = computer();
  expect(await runCli(['setup', '--origin', HOST, '--name', 'অফিস PC'], pc.cli)).toBe(EXIT.ok);
  expect(
    await runCli(
      ['folders', 'add', '--id', 'ws-accounts', '--label', 'হিসাবের ফাইল', '--path', 'C:\\Work\\Accounts'],
      pc.cli,
    ),
  ).toBe(EXIT.ok);
  pc.typeServiceToken();
  expect(await runCli(['access-token', 'set'], pc.cli)).toBe(EXIT.ok);
  expect(pc.accessToken).toBe(encodeServiceToken(SERVICE_TOKEN));
  expect(await runCli(['pair'], pc.cli)).toBe(EXIT.ok);
  return pc;
}

describe('installed companion against the Worker', () => {
  it('pairs from the shown codes; the key is only in the credential store', async () => {
    const pc = await install();
    expect(pc.token?.startsWith('rard_')).toBe(true);
    expect(pc.config?.deviceId).toBeTruthy();
    expect(pc.out.join('\n')).not.toContain(pc.token as string);
    const row = await env.DB.prepare('SELECT name, status, platform FROM devices').first<
      Record<string, unknown>
    >();
    expect(row).toEqual({ name: 'অফিস PC', status: 'active', platform: 'windows' });
    const view = await owner('GET', '/api/v1/devices');
    expect(JSON.stringify(view.data)).not.toContain('Work');
    expect(JSON.stringify(view.data)).not.toContain('C:');
  });

  it('the service heartbeats, reports the local emergency stop and starts nothing while it is on', async () => {
    const pc = await install();
    const events: ServiceEvent[] = [];
    expect(await runService(service(pc, events), { once: true })).toBe(0);
    let row = await env.DB.prepare(
      'SELECT local_stop, last_seen_at, local_policy_revision FROM devices',
    ).first<Record<string, number>>();
    expect(row?.local_stop).toBe(0);
    expect(row?.last_seen_at).toBeGreaterThan(0);
    expect(row?.local_policy_revision).toBe(2); // setup (1) + one folder (2)

    expect(await runCli(['stop'], pc.cli)).toBe(EXIT.ok);
    const stopped: ServiceEvent[] = [];
    expect(await runService(service(pc, stopped), { once: true })).toBe(0);
    row = await env.DB.prepare('SELECT local_stop FROM devices').first<Record<string, number>>();
    expect(row?.local_stop).toBe(1); // the app sees the stop
    expect(stopped.some((e) => e.kind === 'stopped')).toBe(true);
    expect(await runCli(['resume'], pc.cli)).toBe(EXIT.ok);
  });

  it('a changed folder offer waits for review and the unchanged offer keeps working', async () => {
    const pc = await install();
    expect(
      await runCli(['folders', 'add', '--id', 'ws-2', '--label', 'নতুন', '--path', 'C:\\Work\\Two'], pc.cli),
    ).toBe(EXIT.ok);
    const events: ServiceEvent[] = [];
    expect(await runService(service(pc, events), { once: true })).toBe(0);
    expect(events).toContainEqual({ kind: 'review' });
    expect(events.some((e) => e.kind === 'task')).toBe(false);
    expect(pc.token).not.toBeNull(); // waiting for review never deletes the key
  });

  it('the owner removes the computer: the service ends, the key is deleted, pair works again', async () => {
    const pc = await install();
    const id = pc.config?.deviceId as string;
    const list = await owner('GET', '/api/v1/devices');
    const device = (list.data as { items?: { id: string; revision: number }[] }).items?.find(
      (d) => d.id === id,
    );
    expect(device).toBeTruthy();
    expect(
      await owner('DELETE', `/api/v1/devices/${id}`, { expected_revision: device?.revision }),
    ).toMatchObject({
      status: 200,
    });
    const events: ServiceEvent[] = [];
    expect(await runService(service(pc, events), { once: false })).toBe(3);
    expect(events).toContainEqual({ kind: 'revoked' });
    expect(pc.token).toBeNull();

    // Run again: the stored key is gone, so the command refuses before any network call.
    pc.out.length = 0;
    expect(await runCli(['run'], pc.cli)).toBe(EXIT.fail);
    // The old device is revoked in the app; a fresh pairing makes a new device.
    await runCli(['unpair'], pc.cli);
    expect(pc.accessToken).toBeNull(); // unpair deletes the service token too
    pc.resetConfirm();
    pc.typeServiceToken();
    expect(await runCli(['access-token', 'set'], pc.cli)).toBe(EXIT.ok);
    expect(await runCli(['pair'], pc.cli)).toBe(EXIT.ok);
    expect(pc.config?.deviceId).not.toBe(id);
    expect(pc.token).not.toBeNull();
  });

  it('unpair and uninstall delete the key; the app keeps listing the computer until the owner removes it', async () => {
    const pc = await install();
    expect(await runCli(['unpair'], pc.cli)).toBe(EXIT.ok);
    expect(pc.token).toBeNull();
    const rows = await env.DB.prepare("SELECT status FROM devices WHERE status = 'active'").all();
    expect(rows.results.length).toBe(1); // the cloud cannot know; the message tells the owner so
    expect(pc.out.join('\n')).toContain('remove this computer in the app');
    expect(pc.accessToken).toBeNull();
    pc.resetConfirm();
    pc.typeServiceToken();
    await runCli(['access-token', 'set'], pc.cli);
    await runCli(['pair'], pc.cli);
    expect(await runCli(['uninstall', '--yes'], pc.cli)).toBe(EXIT.ok);
    expect(pc.token).toBeNull();
    expect(pc.accessToken).toBeNull();
    expect(pc.config).toBeNull();
  });

  it('T44a: a wrong or missing service token is refused at the edge and nothing reaches the app', async () => {
    const pc = computer();
    expect(await runCli(['setup', '--origin', HOST, '--name', 'অফিস PC'], pc.cli)).toBe(EXIT.ok);
    expect(await runCli(['pair'], pc.cli)).toBe(EXIT.fail); // no token stored: no request at all
    pc.typeServiceToken(SERVICE_TOKEN_ID, 'wrong-synthetic-secret-0123456789');
    expect(await runCli(['access-token', 'set'], pc.cli)).toBe(EXIT.ok);
    pc.out.length = 0;
    expect(await runCli(['pair'], pc.cli)).toBe(EXIT.fail);
    expect(pc.out.join('\n')).toContain('refused this computer');
    const n = await env.DB.prepare('SELECT COUNT(*) AS n FROM pairing_requests').first<{ n: number }>();
    expect(n?.n).toBe(0);
  });

  it('T44a: a service token removed from the allowlist stops a paired computer at the Worker', async () => {
    const pc = await install();
    const closed = { ...env, MACHINE_SERVICE_TOKEN_IDS: 'another-token.access' };
    const events: ServiceEvent[] = [];
    const deps2 = buildServiceDeps({
      ...{
        config: pc.config as CompanionConfig,
        store: pc.store,
        executor: { run: async () => ({ kind: 'failed' }) as never },
        recoverySource: { pending: () => [], reconcile: () => null, acknowledge: () => undefined },
        isStopped: () => false,
        isQuit: () => true,
        now: () => Date.now(),
        newId: () => crypto.randomUUID(),
        sleep: async () => undefined,
        log: (e: ServiceEvent) => events.push(e),
      },
      fetch: withServiceToken(
        async (url, init) =>
          withEdge(handleRequest, () => signer, { strict: true })(new Request(url, init), closed, deps()),
        HOST,
        SERVICE_TOKEN,
      ),
    });
    const seen = () =>
      env.DB.prepare('SELECT last_seen_at FROM devices').first<{ last_seen_at: number | null }>();
    const before = (await seen())?.last_seen_at ?? null;
    await runService(deps2, { once: true });
    // The heartbeat was refused (401 AUTH_REQUIRED at the Worker), so the app's last-seen time did
    // not move, and the device key was NOT deleted (only the owner's revocation deletes it).
    expect((await seen())?.last_seen_at ?? null).toBe(before);
    expect(events.some((e) => e.kind === 'revoked')).toBe(false);
    expect(pc.token).not.toBeNull();
  });
});
