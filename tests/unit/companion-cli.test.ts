import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { EXIT, parseArgs, runCli, type CliEnv } from '../../companion/src/cli';
import {
  addFolder,
  allowWeb,
  checkFolder,
  ConfigError,
  denyWeb,
  newConfig,
  parseConfig,
  parseWebOrigin,
  removeFolder,
  type CompanionConfig,
} from '../../companion/src/config';
import { CredentialStoreUnavailable, type CredentialStore } from '../../companion/src/credentials';
import { localFiles } from '../../companion/src/localfiles';
import { MESSAGES } from '../../companion/src/messages';
import { encodeServiceToken } from '../../companion/src/serviceToken';

// T44 unit checks: the companion's setup file rules, every command of the command line with
// an in-memory computer, the local files module on a real temporary folder, and message
// parity. No network, no Windows, no real Credential Manager.

const ORIGIN = 'https://rar-ai.example.workers.dev';
const HANDLE = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.slice(0, 26).replace(/[01]/g, 'A'); // 26 base32 letters
const SECRET = `rarp_${'a'.repeat(43)}`;
const TOKEN = `rard_${'b'.repeat(43)}`;
// T44a: synthetic per-PC Access service token (never a real credential).
const ST_ID = '0123456789abcdef0123456789abcdef.access';
const ST_SECRET = 'synthetic-service-token-secret-0123456789abcdef';

function memoryStore(failWrite = false) {
  let token: string | null = null;
  const store: CredentialStore & { current(): string | null } = {
    async read() {
      return token;
    },
    async write(t) {
      if (failWrite) throw new CredentialStoreUnavailable();
      token = t;
    },
    async remove() {
      token = null;
    },
    current: () => token,
  };
  return store;
}

interface Harness {
  env: CliEnv;
  out: string[];
  store: ReturnType<typeof memoryStore>;
  access: ReturnType<typeof memoryStore>;
  answers: string[];
  saved: { config: CompanionConfig | null };
  flags: { stop: boolean };
  served: { once: boolean }[];
  removed: { journal: boolean }[];
  calls: string[];
}

function harness(
  over: Partial<CliEnv> = {},
  opts: {
    fetch?: (url: string, init: RequestInit) => Response | Promise<Response>;
    failWrite?: boolean;
    /** T44a: start without a stored service token. */
    noServiceToken?: boolean;
    answers?: string[];
  } = {},
): Harness {
  const out: string[] = [];
  const store = memoryStore(opts.failWrite);
  const access = memoryStore();
  if (!opts.noServiceToken) void access.write(encodeServiceToken({ id: ST_ID, secret: ST_SECRET }));
  const answers = [...(opts.answers ?? [])];
  const saved: Harness['saved'] = { config: null };
  const flags = { stop: false };
  const served: { once: boolean }[] = [];
  const removed: { journal: boolean }[] = [];
  const calls: string[] = [];
  const env: CliEnv = {
    platform: 'win32',
    nodeVersion: 'v24.18.0',
    lang: 'en',
    dataDir: 'C:\\Users\\x\\AppData\\Local\\RAR-AI\\companion',
    out: (l) => out.push(l),
    fetch: async (url, init) => {
      calls.push(`${init.method} ${url}`);
      return opts.fetch ? opts.fetch(url, init) : new Response('{}', { status: 302 });
    },
    hasSqlite: async () => true,
    isElevated: async () => false,
    openStore: async () => store,
    openAccessStore: async () => access,
    ask: async () => answers.shift() ?? null,
    storeLoadable: async () => true,
    loadConfig: () => saved.config,
    saveConfig: (c) => {
      saved.config = c;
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
    journalSummary: async () => ({ open: 2, unknown: 1 }),
    removeOwnFiles: (o) => {
      removed.push(o);
      saved.config = null;
    },
    serve: async (_c, _s, o) => {
      served.push({ once: o.once });
      return 0;
    },
    sleep: async () => undefined,
    ...over,
  };
  return { env, out, store, access, answers, saved, flags, served, removed, calls };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

function pairingFetch(pending = 1) {
  let left = pending;
  return (url: string): Response => {
    if (url.endsWith('/api/v1/pairing/start'))
      return json(201, {
        data: { pairing_id: HANDLE, pairing_secret: SECRET, expires_at: Date.now() + 300_000 },
      });
    if (left > 0) {
      left -= 1;
      return json(409, { error: { code: 'PAIRING_PENDING' } });
    }
    return json(201, { data: { device_token: TOKEN, device_id: 'dev-1' } });
  };
}

async function ready(h: Harness, folder = true) {
  expect(await runCli(['setup', '--origin', ORIGIN, '--name', 'অফিস PC'], h.env)).toBe(EXIT.ok);
  if (folder)
    expect(
      await runCli(
        ['folders', 'add', '--id', 'ws1', '--label', 'হিসাব', '--path', 'C:\\Work\\Accounts'],
        h.env,
      ),
    ).toBe(EXIT.ok);
}

describe('setup file rules', () => {
  it('needs an https origin and a one-line name', () => {
    expect(newConfig({ origin: ORIGIN, deviceName: 'অফিস PC' }).localPolicyRevision).toBe(1);
    for (const bad of [
      'http://example.org',
      'ftp://x.org',
      'https://u:p@x.org',
      'https://x.org/path',
      'nope',
    ])
      expect(() => newConfig({ origin: bad, deviceName: 'PC' })).toThrow(ConfigError);
    expect(() => newConfig({ origin: ORIGIN, deviceName: '' })).toThrow(ConfigError);
    expect(() => newConfig({ origin: ORIGIN, deviceName: 'a\nb' })).toThrow(ConfigError);
  });

  it('refuses unsafe folders and keeps the rest', () => {
    const ok = { id: 'ws1', label: 'হিসাব', root: 'C:\\Work\\Accounts' };
    expect(checkFolder(ok)).toEqual(ok);
    const bad = [
      { ...ok, root: 'C:\\' },
      { ...ok, root: 'C:' },
      { ...ok, root: '\\\\server\\share' },
      { ...ok, root: 'relative\\dir' },
      { ...ok, root: 'C:\\Work\\..\\Windows' },
      { ...ok, root: 'C:\\Users\\x\\.ssh' },
      { ...ok, root: 'C:\\Users\\x\\AppData\\Local\\RAR-AI' },
      { ...ok, root: 'C:\\Work\\.git' },
      { ...ok, root: 'C:\\Work\\file.txt:stream' },
      { ...ok, root: 'C:\\Work\\.env' },
      { ...ok, root: 'C:\\Work\\id_rsa' },
      { ...ok, id: '../x' },
      { ...ok, id: '' },
      { ...ok, label: '' },
    ];
    for (const b of bad) expect(() => checkFolder(b), JSON.stringify(b)).toThrow(ConfigError);
  });

  it('bumps the local revision on every change and enforces limits', () => {
    let c = newConfig({ origin: ORIGIN, deviceName: 'PC' });
    c = addFolder(c, { id: 'a', label: 'A', root: 'C:\\A' });
    expect(c.localPolicyRevision).toBe(2);
    expect(() => addFolder(c, { id: 'a', label: 'A2', root: 'C:\\B' })).toThrow(ConfigError);
    c = removeFolder(c, 'a');
    expect(c.localPolicyRevision).toBe(3);
    expect(() => removeFolder(c, 'a')).toThrow(ConfigError);
    c = allowWeb(c, 'https://example.org/');
    expect(c.webOrigins).toEqual(['https://example.org']);
    expect(allowWeb(c, 'https://example.org')).toBe(c); // no change, no new revision
    c = denyWeb(c, 'https://example.org');
    expect(c.webOrigins).toEqual([]);
    let many = newConfig({ origin: ORIGIN, deviceName: 'PC' });
    for (let i = 0; i < 20; i += 1)
      many = addFolder(many, { id: `f${i}`, label: `F${i}`, root: `C:\\F${i}` });
    expect(() => addFolder(many, { id: 'x', label: 'X', root: 'C:\\X' })).toThrow(ConfigError);
  });

  it('allows only public https site origins', () => {
    expect(parseWebOrigin('https://example.org')).toBe('https://example.org');
    for (const bad of [
      'http://example.org',
      'https://example.org/a',
      'https://example.org?q=1',
      'https://u:p@example.org',
      'https://localhost',
      'https://intranet',
      'https://10.0.0.1',
      'https://[::1]',
      'https://host.local',
      'https://example.org:8443',
      'not a url',
    ])
      expect(() => parseWebOrigin(bad), bad).toThrow(ConfigError);
  });

  it('reads a stored file strictly', () => {
    const c = addFolder(newConfig({ origin: ORIGIN, deviceName: 'PC' }), {
      id: 'a',
      label: 'A',
      root: 'C:\\A',
    });
    expect(parseConfig(JSON.parse(JSON.stringify(c)))).toEqual(c);
    const mutated = (patch: Record<string, unknown>) => ({ ...JSON.parse(JSON.stringify(c)), ...patch });
    for (const bad of [
      null,
      [],
      mutated({ version: 2 }),
      mutated({ extra: 1 }),
      mutated({ localPolicyRevision: 0 }),
      mutated({ deviceId: 5 }),
      mutated({ folders: [{ id: 'a', label: 'A', root: 'C:\\' }] }),
      mutated({ folders: [c.folders[0], c.folders[0]] }),
      mutated({ webOrigins: ['http://x.org'] }),
      mutated({ origin: 'http://evil.example' }),
    ])
      expect(() => parseConfig(bad)).toThrow(ConfigError);
  });
});

describe('command line', () => {
  it('parses flags strictly', () => {
    expect(parseArgs(['folders', 'add', '--id', 'a'])?.flags.get('id')).toBe('a');
    expect(parseArgs(['run', '--once'])?.flags.get('once')).toBe(true);
    expect(parseArgs(['setup', '--bogus', 'x'])).toBeNull();
    expect(parseArgs(['setup', '--origin'])).toBeNull();
    expect(parseArgs(['setup', '--origin', '--name'])).toBeNull();
  });

  it('shows usage, version and refuses unknown commands', async () => {
    const h = harness();
    expect(await runCli([], h.env)).toBe(EXIT.ok);
    expect(h.out.join('\n')).toContain('doctor');
    expect(await runCli(['version'], h.env)).toBe(EXIT.ok);
    expect(h.out.join('\n')).toContain('0.1.0');
    expect(await runCli(['frobnicate'], h.env)).toBe(EXIT.usage);
    expect(await runCli(['setup', '--nope', 'x'], h.env)).toBe(EXIT.usage);
  });

  it('doctor names each problem and passes a good computer', async () => {
    const good = harness({}, { fetch: () => new Response('', { status: 302 }) });
    await ready(good);
    good.out.length = 0;
    expect(await runCli(['doctor'], good.env)).toBe(EXIT.ok);
    expect(good.out.join('\n')).toContain('Everything needed is in place');

    const bad = harness({
      platform: 'linux',
      nodeVersion: 'v22.22.0',
      hasSqlite: async () => false,
      storeLoadable: async () => false,
      isElevated: async () => true,
    });
    expect(await runCli(['doctor'], bad.env)).toBe(EXIT.fail);
    const text = bad.out.join('\n');
    expect(text.match(/\[PROBLEM\]/g)?.length).toBe(6); // platform, node, sqlite, store, admin, setup file
    expect(text).toContain('6 problem(s)');

    const offline = harness({}, { fetch: () => Promise.reject(new Error('down')) });
    await ready(offline);
    offline.out.length = 0;
    expect(await runCli(['doctor'], offline.env)).toBe(EXIT.fail);
    expect(offline.out.join('\n')).toContain('no answer');
  });

  it('setup saves, updates and refuses to change a paired computer', async () => {
    const h = harness();
    expect(await runCli(['setup', '--origin', 'http://x.org', '--name', 'PC'], h.env)).toBe(EXIT.usage);
    expect(await runCli(['setup', '--origin', ORIGIN, '--name', ''], h.env)).toBe(EXIT.usage);
    expect(await runCli(['setup', '--origin', ORIGIN], h.env)).toBe(EXIT.usage); // no name, no host name
    h.env.deviceNameForHost = () => 'Host PC';
    expect(await runCli(['setup', '--origin', ORIGIN], h.env)).toBe(EXIT.ok); // host name fallback
    expect(h.saved.config?.deviceName).toBe('Host PC');
    await runCli(['setup', '--origin', ORIGIN, '--name', 'Office'], h.env);
    expect(h.saved.config?.deviceName).toBe('Office');
    h.saved.config = { ...(h.saved.config as CompanionConfig), deviceId: 'dev-1' };
    expect(await runCli(['setup', '--origin', ORIGIN, '--name', 'Other'], h.env)).toBe(EXIT.fail);
    expect(h.saved.config.deviceName).toBe('Office');
  });

  it('adds folders only when they are real, plain directories', async () => {
    const h = harness();
    expect(await runCli(['folders', 'add', '--id', 'a', '--label', 'A', '--path', 'C:\\A'], h.env)).toBe(
      EXIT.fail,
    ); // no setup yet
    await ready(h, false);
    const add = (p: string, id = 'a') =>
      runCli(['folders', 'add', '--id', id, '--label', 'A', '--path', p], h.env);
    for (const [disk, text] of [
      ['missing', 'does not exist'],
      ['not_directory', 'not a folder'],
      ['link', 'link or junction'],
    ] as const) {
      h.env.folderOnDisk = () => disk;
      h.out.length = 0;
      expect(await add('C:\\A')).toBe(EXIT.fail);
      expect(h.out.join('\n')).toContain(text);
    }
    h.env.folderOnDisk = () => 'ok';
    expect(await add('C:\\')).toBe(EXIT.fail);
    expect(await add('C:\\Users\\x\\.ssh')).toBe(EXIT.fail);
    expect(h.saved.config?.folders).toEqual([]);
    expect(await add('C:\\A')).toBe(EXIT.ok);
    expect(await add('C:\\B')).toBe(EXIT.fail); // same id
    expect(await runCli(['folders', 'remove', 'zz'], h.env)).toBe(EXIT.fail);
    h.out.length = 0;
    expect(await runCli(['folders', 'list'], h.env)).toBe(EXIT.ok);
    expect(h.out[0]).toContain('C:\\A');
    expect(await runCli(['folders', 'remove', 'a'], h.env)).toBe(EXIT.ok);
    expect(h.saved.config?.folders).toEqual([]);
    expect(await runCli(['folders'], h.env)).toBe(EXIT.usage);
  });

  it('allows and removes web addresses', async () => {
    const h = harness();
    await ready(h, false);
    expect(await runCli(['web', 'allow', 'https://example.org'], h.env)).toBe(EXIT.ok);
    expect(h.saved.config?.webOrigins).toEqual(['https://example.org']);
    expect(await runCli(['web', 'allow', 'http://example.org'], h.env)).toBe(EXIT.fail);
    expect(await runCli(['web', 'allow', 'https://127.0.0.1'], h.env)).toBe(EXIT.fail);
    h.out.length = 0;
    await runCli(['web', 'list'], h.env);
    expect(h.out).toEqual(['https://example.org']);
    expect(await runCli(['web', 'deny', 'https://example.org'], h.env)).toBe(EXIT.ok);
    expect(h.saved.config?.webOrigins).toEqual([]);
    expect(await runCli(['web', 'allow'], h.env)).toBe(EXIT.usage);
  });

  it('pairs: shows the codes, stores the key only in the credential store, never prints it', async () => {
    const h = harness({}, { fetch: pairingFetch(2) });
    await ready(h);
    h.out.length = 0;
    expect(await runCli(['pair'], h.env)).toBe(EXIT.ok);
    expect(h.store.current()).toBe(TOKEN);
    expect(h.saved.config?.deviceId).toBe('dev-1');
    const all = h.out.join('\n');
    expect(all).toContain('Pairing code for this computer');
    expect(all).toContain('Paired.');
    expect(all).not.toContain(TOKEN);
    expect(all).not.toContain(SECRET);
    expect(JSON.stringify(h.saved.config)).not.toContain('rard_');
    expect(await runCli(['pair'], h.env)).toBe(EXIT.fail); // already paired
    expect(h.out.join('\n')).toContain('already paired');
    expect(h.calls.filter((c) => c.endsWith('/exchange')).length).toBe(3); // 2 pending + 1
  });

  it('pair refuses on unsupported or elevated computers and reports each failure plainly', async () => {
    const linux = harness({ platform: 'linux' });
    await ready(linux);
    expect(await runCli(['pair'], linux.env)).toBe(EXIT.fail);
    expect(linux.out.join('\n')).toContain('needs Windows');
    expect(linux.calls).toEqual([]); // nothing was sent

    const admin = harness({ isElevated: async () => true });
    await ready(admin);
    expect(await runCli(['pair'], admin.env)).toBe(EXIT.fail);
    expect(admin.out.join('\n')).toContain('normal user');
    expect(admin.calls).toEqual([]);

    const nostore = harness({
      openStore: async () => {
        throw new CredentialStoreUnavailable();
      },
    });
    await ready(nostore);
    expect(await runCli(['pair'], nostore.env)).toBe(EXIT.fail);
    expect(nostore.calls).toEqual([]);

    const edge = harness({}, { fetch: () => new Response('', { status: 302 }) });
    await ready(edge);
    edge.out.length = 0;
    expect(await runCli(['pair'], edge.env)).toBe(EXIT.fail);
    expect(edge.out.join('\n')).toContain('refused this computer');

    const full = harness(
      {},
      {
        fetch: (u) =>
          u.endsWith('/start')
            ? json(201, {
                data: { pairing_id: HANDLE, pairing_secret: SECRET, expires_at: Date.now() + 300000 },
              })
            : json(409, { error: { code: 'DEVICE_LIMIT' } }),
      },
    );
    await ready(full);
    full.out.length = 0;
    expect(await runCli(['pair'], full.env)).toBe(EXIT.fail);
    expect(full.out.join('\n')).toContain('most computers allowed');

    const failing = harness({}, { fetch: pairingFetch(0), failWrite: true });
    await ready(failing);
    failing.out.length = 0;
    expect(await runCli(['pair'], failing.env)).toBe(EXIT.fail);
    expect(failing.out.join('\n')).toContain('could not be stored safely');
    expect(failing.saved.config?.deviceId).toBeNull();
    expect(failing.store.current()).toBeNull();
  });

  it('run needs a pairing and a stored key, then hands over to the service', async () => {
    const h = harness({}, { fetch: pairingFetch(0) });
    expect(await runCli(['run'], h.env)).toBe(EXIT.fail);
    await ready(h);
    expect(await runCli(['run'], h.env)).toBe(EXIT.fail); // not paired
    await runCli(['pair'], h.env);
    expect(await runCli(['run', '--once'], h.env)).toBe(EXIT.ok);
    expect(h.served).toEqual([{ once: true }]);
    await h.store.remove(); // key gone (for example removed by hand)
    h.out.length = 0;
    expect(await runCli(['run'], h.env)).toBe(EXIT.fail);
    expect(h.served.length).toBe(1);
    const admin = harness({ isElevated: async () => true });
    admin.saved.config = { ...newConfig({ origin: ORIGIN, deviceName: 'PC' }), deviceId: 'd' };
    expect(await runCli(['run'], admin.env)).toBe(EXIT.fail);
    expect(admin.served).toEqual([]);
  });

  it('stop and resume work with no network and no setup; status shows no secret', async () => {
    const h = harness();
    expect(await runCli(['stop'], h.env)).toBe(EXIT.ok);
    expect(h.flags.stop).toBe(true);
    expect(h.calls).toEqual([]);
    expect(await runCli(['status'], h.env)).toBe(EXIT.ok);
    expect(h.out.join('\n')).toContain('Not set up');
    await ready(h);
    h.out.length = 0;
    await runCli(['status'], h.env);
    const text = h.out.join('\n');
    expect(text).toContain('Emergency stop: on');
    expect(text).toContain('Paired: no');
    expect(text).toContain('2 step(s) not yet settled, 1 with an unknown result');
    expect(text).not.toContain('C:\\Work'); // folder paths are not in status output
    expect(await runCli(['resume'], h.env)).toBe(EXIT.ok);
    expect(h.flags.stop).toBe(false);
  });

  it('unpair deletes the key and the service token; uninstall asks first and keeps the journal by default', async () => {
    const h = harness({}, { fetch: pairingFetch(0) });
    await ready(h);
    await runCli(['pair'], h.env);
    expect(h.store.current()).toBe(TOKEN);
    expect(await runCli(['unpair'], h.env)).toBe(EXIT.ok);
    expect(h.store.current()).toBeNull();
    expect(h.access.current()).toBeNull(); // T44a: the service token goes too
    expect(h.saved.config?.deviceId).toBeNull();
    expect(h.saved.config?.folders.length).toBe(1); // setup kept
    expect(h.removed).toEqual([]);
    expect(h.out.join('\n')).toContain('remove this computer in the app');

    await h.access.write(encodeServiceToken({ id: ST_ID, secret: ST_SECRET }));
    await runCli(['pair'], h.env);
    expect(await runCli(['uninstall'], h.env)).toBe(EXIT.usage);
    expect(h.store.current()).toBe(TOKEN); // nothing removed without --yes
    expect(h.removed).toEqual([]);
    h.out.length = 0;
    expect(await runCli(['uninstall', '--yes'], h.env)).toBe(EXIT.ok);
    expect(h.store.current()).toBeNull();
    expect(h.access.current()).toBeNull();
    expect(h.removed).toEqual([{ journal: false }]);
    expect(h.out.join('\n')).toContain('journal was kept');
    expect(await runCli(['uninstall', '--yes', '--delete-journal'], h.env)).toBe(EXIT.ok);
    expect(h.removed[1]).toEqual({ journal: true });
  });

  it('an unreadable setup file blocks work commands but not doctor, setup or uninstall', async () => {
    const h = harness({
      loadConfig: () => {
        throw new ConfigError('invalid_file');
      },
    });
    for (const c of ['pair', 'run', 'status', 'folders']) expect(await runCli([c], h.env)).not.toBe(EXIT.ok);
    expect(await runCli(['doctor'], h.env)).toBe(EXIT.fail);
    expect(h.out.join('\n')).toContain('unreadable or invalid');
    expect(await runCli(['uninstall', '--yes'], h.env)).toBe(EXIT.ok);
    expect(await runCli(['version'], h.env)).toBe(EXIT.ok);
  });

  it('never prints a token, pairing secret or bearer value in any command', async () => {
    const h = harness({}, { fetch: pairingFetch(1) });
    await ready(h);
    for (const a of [
      ['pair'],
      ['status'],
      ['doctor'],
      ['folders', 'list'],
      ['unpair'],
      ['uninstall', '--yes'],
    ])
      await runCli(a, h.env);
    const all = h.out.join('\n');
    expect(all).not.toMatch(/rar[dp]_/);
    expect(all).not.toMatch(/bearer/i);
  });
});

describe('messages', () => {
  it('English and Bangla have the same keys and placeholders', () => {
    const keys = (l: 'en' | 'bn') => Object.keys(MESSAGES[l]).sort();
    expect(keys('bn')).toEqual(keys('en'));
    const holes = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    for (const k of keys('en') as (keyof typeof MESSAGES.en)[])
      expect(holes(MESSAGES.bn[k]), k).toEqual(holes(MESSAGES.en[k]));
  });

  it('prints Bangla when asked', async () => {
    const h = harness({ lang: 'bn' });
    await runCli(['stop'], h.env);
    expect(h.out[0]).toContain('জরুরি থামানো চালু');
  });
});

describe('local files', () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rar-companion-'));
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('round-trips the setup file atomically and refuses a damaged one', () => {
    const files = localFiles(path.join(dir, 'data'));
    expect(files.loadConfig()).toBeNull();
    const c = addFolder(newConfig({ origin: ORIGIN, deviceName: 'অফিস' }), {
      id: 'a',
      label: 'হিসাব',
      root: path.join(dir, 'work'),
    });
    files.saveConfig(c);
    expect(files.loadConfig()).toEqual(c);
    expect(fs.readdirSync(path.join(dir, 'data'))).toEqual(['config.json']); // no temp file left
    fs.writeFileSync(path.join(dir, 'data', 'config.json'), '{ not json');
    expect(() => files.loadConfig()).toThrow(ConfigError);
    fs.writeFileSync(path.join(dir, 'data', 'config.json'), JSON.stringify({ ...c, extra: true }));
    expect(() => files.loadConfig()).toThrow(ConfigError);
  });

  it('keeps the emergency-stop flag on disk', () => {
    const files = localFiles(path.join(dir, 'data'));
    expect(files.stopFlag.isOn()).toBe(false);
    files.stopFlag.set();
    expect(localFiles(path.join(dir, 'data')).stopFlag.isOn()).toBe(true); // a new process sees it
    files.stopFlag.clear();
    expect(files.stopFlag.isOn()).toBe(false);
    files.stopFlag.clear(); // clearing twice is fine
  });

  it('tells a real folder from a missing path, a file and a link', () => {
    const files = localFiles(path.join(dir, 'data'));
    fs.mkdirSync(path.join(dir, 'real'));
    fs.writeFileSync(path.join(dir, 'file.txt'), 'x');
    fs.symlinkSync(path.join(dir, 'real'), path.join(dir, 'link'), 'dir');
    expect(files.folderOnDisk(path.join(dir, 'real'))).toBe('ok');
    expect(files.folderOnDisk(path.join(dir, 'missing'))).toBe('missing');
    expect(files.folderOnDisk(path.join(dir, 'file.txt'))).toBe('not_directory');
    expect(files.folderOnDisk(path.join(dir, 'link'))).toBe('link');
  });

  it('uninstall removes only the companion files and keeps the journal unless told', () => {
    const data = path.join(dir, 'data');
    const files = localFiles(data);
    files.saveConfig(newConfig({ origin: ORIGIN, deviceName: 'PC' }));
    files.stopFlag.set();
    fs.writeFileSync(path.join(data, 'journal.sqlite'), 'j');
    fs.writeFileSync(path.join(data, 'journal.sqlite-wal'), 'w');
    fs.writeFileSync(path.join(data, 'owner-notes.txt'), 'mine');
    files.removeOwnFiles({ journal: false });
    expect(fs.readdirSync(data).sort()).toEqual(['journal.sqlite', 'journal.sqlite-wal', 'owner-notes.txt']);
    files.removeOwnFiles({ journal: true });
    expect(fs.readdirSync(data)).toEqual(['owner-notes.txt']); // a foreign file and the folder stay
    fs.rmSync(path.join(data, 'owner-notes.txt'));
    files.removeOwnFiles({ journal: true });
    expect(fs.existsSync(data)).toBe(false); // empty folder removed
  });
});

describe('T44a — Access service token on the command line', () => {
  it('access-token set reads the secret only from the hidden prompt, stores it, and never prints it', async () => {
    const asked: { prompt: string; hidden: boolean }[] = [];
    const h = harness({}, { noServiceToken: true, answers: [ST_ID, ST_SECRET] });
    h.env.ask = async (prompt, o) => {
      asked.push({ prompt, hidden: o.hidden });
      return h.answers.shift() ?? null;
    };
    await ready(h);
    expect(await runCli(['access-token', 'set'], h.env)).toBe(EXIT.ok);
    expect(asked.map((a) => a.hidden)).toEqual([false, true]);
    expect(h.access.current()).toBe(encodeServiceToken({ id: ST_ID, secret: ST_SECRET }));
    const printed = h.out.join('\n');
    expect(printed).not.toContain(ST_SECRET);
    expect(printed).not.toContain(ST_ID); // only the last four characters
    expect(printed).toContain('cdef');
    h.out.length = 0;
    expect(await runCli(['access-token', 'show'], h.env)).toBe(EXIT.ok);
    expect(h.out.join('\n')).toMatch(/present \(Client ID ending cdef\)/);
    expect(h.out.join('\n')).not.toContain(ST_SECRET);
    expect(await runCli(['access-token', 'clear'], h.env)).toBe(EXIT.ok);
    expect(h.access.current()).toBeNull();
  });

  it('refuses a malformed token, empty input, no setup and a non-Windows computer, saving nothing', async () => {
    const bad = harness({}, { noServiceToken: true, answers: ['short', 'x'] });
    await ready(bad);
    expect(await runCli(['access-token', 'set'], bad.env)).toBe(EXIT.fail);
    expect(bad.access.current()).toBeNull();
    const none = harness({}, { noServiceToken: true, answers: [] });
    await ready(none);
    expect(await runCli(['access-token', 'set'], none.env)).toBe(EXIT.fail);
    expect(none.access.current()).toBeNull();
    const nosetup = harness({}, { noServiceToken: true, answers: [ST_ID, ST_SECRET] });
    expect(await runCli(['access-token', 'set'], nosetup.env)).toBe(EXIT.fail);
    const linux = harness({ platform: 'linux' }, { noServiceToken: true, answers: [ST_ID, ST_SECRET] });
    await ready(linux);
    expect(await runCli(['access-token', 'set'], linux.env)).toBe(EXIT.fail);
    expect(linux.access.current()).toBeNull();
    expect(await runCli(['access-token'], linux.env)).toBe(EXIT.usage);
  });

  it('pair and run need the service token and send it only to the app origin', async () => {
    const missing = harness({}, { noServiceToken: true, fetch: pairingFetch(0) });
    await ready(missing);
    expect(await runCli(['pair'], missing.env)).toBe(EXIT.fail);
    expect(missing.calls).toEqual([]); // nothing sent without the token
    expect(missing.out.join('\n')).toContain('access-token set');

    const seen: Headers[] = [];
    const pf = pairingFetch(0);
    const h = harness(
      {},
      {
        fetch: (url, init) => {
          seen.push(new Headers(init.headers));
          return pf(url);
        },
      },
    );
    await ready(h);
    expect(await runCli(['pair'], h.env)).toBe(EXIT.ok);
    expect(seen.length).toBeGreaterThan(0);
    for (const hd of seen) {
      expect(hd.get('cf-access-client-id')).toBe(ST_ID);
      expect(hd.get('cf-access-client-secret')).toBe(ST_SECRET);
    }
    expect(h.out.join('\n')).not.toContain(ST_SECRET);

    let runFetch: ((url: string, init: RequestInit) => Promise<Response>) | null = null;
    h.env.serve = async (_c, _s, o) => {
      runFetch = o.fetch;
      return 0;
    };
    expect(await runCli(['run', '--once'], h.env)).toBe(EXIT.ok);
    seen.length = 0;
    await (runFetch as unknown as (u: string, i: RequestInit) => Promise<Response>)(
      `${ORIGIN}/api/v1/device/heartbeat`,
      { method: 'POST' },
    );
    await (runFetch as unknown as (u: string, i: RequestInit) => Promise<Response>)(
      'https://example.org/page',
      { method: 'GET' },
    );
    expect(seen[0]?.get('cf-access-client-secret')).toBe(ST_SECRET);
    expect(seen[1]?.get('cf-access-client-secret')).toBeNull(); // another origin never gets it

    const runMissing = harness({}, { fetch: pairingFetch(0) });
    await ready(runMissing);
    await runCli(['pair'], runMissing.env);
    await runMissing.access.remove();
    expect(await runCli(['run'], runMissing.env)).toBe(EXIT.fail);
    expect(runMissing.served).toEqual([]);
  });

  it('doctor reports the service token (last four only) and counts a missing one as a problem', async () => {
    const h = harness();
    await ready(h);
    await runCli(['doctor'], h.env);
    expect(h.out.join('\n')).toMatch(/\[OK\] Access service token for .* — cdef/);
    const m = harness({}, { noServiceToken: true });
    await ready(m);
    expect(await runCli(['doctor'], m.env)).toBe(EXIT.fail);
    expect(m.out.join('\n')).toMatch(/\[PROBLEM\] Access service token/);
  });
});
