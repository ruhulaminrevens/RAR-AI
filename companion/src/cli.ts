/**
 * Companion command line (T44; docs/04_TRD.md "T44 implementation"). Ordinary-user setup:
 * doctor, setup, access-token (T44a: per-PC Access service token), folders, web, pair, run,
 * stop/resume (local emergency stop), status, unpair and uninstall. Nothing needs administrator rights or an inbound port. Every effect
 * on this computer goes through CliEnv, so the commands are tested without Windows; the real
 * wiring (files, Credential Manager, node:sqlite, process signals) is main.ts.
 * No secret is ever printed: only the pairing handle and comparison code (meant to be shown).
 */
import {
  addFolder,
  allowWeb,
  ConfigError,
  denyWeb,
  newConfig,
  removeFolder,
  withDevice,
  type CompanionConfig,
} from './config';
import type { CredentialStore } from './credentials';
import { CredentialStoreUnavailable } from './credentials';
import { COMPANION_VERSION } from './manifest';
import { manifestFor } from './wiring';
import { message, type Lang, type MessageId } from './messages';
import {
  decodeServiceToken,
  encodeServiceToken,
  idTail,
  parseServiceToken,
  withServiceToken,
  type ServiceToken,
} from './serviceToken';
import {
  completePairing,
  PairingError,
  parseOrigin,
  startPairing,
  type FetchLike,
  type PairingFailure,
} from './pairing';

/** The effects of the real computer, replaceable in tests. */
export interface CliEnv {
  platform: string;
  nodeVersion: string;
  lang: Lang;
  dataDir: string;
  out(line: string): void;
  fetch: FetchLike;
  hasSqlite(): Promise<boolean>;
  isElevated(): Promise<boolean>;
  /** Fails with CredentialStoreUnavailable when the binding is missing or not on Windows. */
  openStore(origin: string): Promise<CredentialStore>;
  /** T44a: the per-PC Access service token entry for this origin (same binding, separate entry). */
  openAccessStore(origin: string): Promise<CredentialStore>;
  /** Reads one line from the person at this computer; `hidden` does not echo. Null if no input. */
  ask(prompt: string, opts: { hidden: boolean }): Promise<string | null>;
  /** The binding can be loaded (used by doctor without an origin). */
  storeLoadable(): Promise<boolean>;
  loadConfig(): CompanionConfig | null; // throws ConfigError('invalid_file') for a bad file
  saveConfig(c: CompanionConfig): void;
  folderOnDisk(root: string): 'ok' | 'missing' | 'not_directory' | 'link';
  stopFlag: { isOn(): boolean; set(): void; clear(): void };
  journalSummary(): Promise<{ open: number; unknown: number } | null>;
  /** Deletes only the companion's own files: config, stop flag and (when asked) the journal. */
  removeOwnFiles(opts: { journal: boolean }): void;
  /** `run`: the loop is wired by main.ts. */
  serve(
    config: CompanionConfig,
    store: CredentialStore,
    opts: { once: boolean; fetch: FetchLike },
  ): Promise<number>;
  /** Pairing wait hooks (tests inject instant ones). */
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
  deviceNameForHost?: () => string;
}

export interface ParsedArgs {
  command: string;
  rest: string[];
  flags: Map<string, string | true>;
}

const VALUE_FLAGS = new Set(['origin', 'name', 'id', 'label', 'path', 'lang', 'data-dir']);
const BOOL_FLAGS = new Set(['yes', 'once', 'delete-journal']);

export function parseArgs(argv: string[]): ParsedArgs | null {
  const words: string[] = [];
  const flags = new Map<string, string | true>();
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i] as string;
    if (!a.startsWith('--')) {
      words.push(a);
      continue;
    }
    const name = a.slice(2);
    if (BOOL_FLAGS.has(name)) flags.set(name, true);
    else if (VALUE_FLAGS.has(name)) {
      const v = argv[i + 1];
      if (v === undefined || v.startsWith('--')) return null;
      flags.set(name, v);
      i += 1;
    } else return null;
  }
  return { command: words[0] ?? '', rest: words.slice(1), flags };
}

const NODE_MAJOR = 24;
export const EXIT = { ok: 0, fail: 1, usage: 2, revoked: 3 } as const;

export async function runCli(argv: string[], env: CliEnv): Promise<number> {
  const t = (id: MessageId, params: Record<string, string | number> = {}) => message(env.lang, id, params);
  const say = (id: MessageId, params: Record<string, string | number> = {}) => env.out(t(id, params));
  const args = parseArgs(argv);
  const usage = () => {
    say('usage.title', { version: COMPANION_VERSION });
    say('usage.body');
    return EXIT.ok;
  };
  if (!args) {
    say('usage.bad');
    return EXIT.usage;
  }
  const flag = (n: string) => (typeof args.flags.get(n) === 'string' ? (args.flags.get(n) as string) : null);

  let config: CompanionConfig | null;
  try {
    config = env.loadConfig();
  } catch (err) {
    if (!(err instanceof ConfigError)) throw err;
    config = null;
    if (
      args.command !== 'doctor' &&
      args.command !== 'setup' &&
      args.command !== 'uninstall' &&
      args.command !== 'version' &&
      args.command !== ''
    ) {
      say('error.config');
      return EXIT.fail;
    }
  }
  const configState = (): 'ok' | 'none' | 'bad' => {
    try {
      return env.loadConfig() ? 'ok' : 'none';
    } catch {
      return 'bad';
    }
  };

  const major = () => Number.parseInt(env.nodeVersion.replace(/^v/, ''), 10);

  /** T44a: the stored service token for this origin, or null (missing, unreadable or no binding). */
  const readServiceToken = async (origin: string): Promise<ServiceToken | null> => {
    try {
      return decodeServiceToken(await (await env.openAccessStore(origin)).read());
    } catch (err) {
      if (err instanceof CredentialStoreUnavailable) return null;
      throw err;
    }
  };
  const removeServiceToken = async (origin: string) => {
    try {
      await (await env.openAccessStore(origin)).remove();
    } catch (err) {
      if (!(err instanceof CredentialStoreUnavailable)) throw err;
    }
  };

  switch (args.command) {
    case '':
    case 'help':
      return usage();

    case 'version':
      say('version.line', { version: COMPANION_VERSION, node: env.nodeVersion.replace(/^v/, '') });
      return EXIT.ok;

    case 'doctor': {
      let problems = 0;
      const line = (
        ok: boolean,
        id: MessageId,
        params: Record<string, string | number> = {},
        extra?: string,
      ) => {
        if (!ok) problems += 1;
        env.out(`[${t(ok ? 'check.ok' : 'check.fail')}] ${t(id, params)}${extra ? ` — ${extra}` : ''}`);
      };
      line(env.platform === 'win32', 'check.platform');
      line(major() >= NODE_MAJOR, 'check.node', { major: NODE_MAJOR });
      line(await env.hasSqlite(), 'check.sqlite');
      line(await env.storeLoadable(), 'check.store');
      line(!(await env.isElevated()), 'check.admin');
      const cs = configState();
      line(
        cs === 'ok',
        'check.config',
        {},
        cs === 'ok' ? undefined : t(cs === 'none' ? 'check.config.none' : 'check.config.bad'),
      );
      if (config) {
        const st = await readServiceToken(config.origin);
        line(st !== null, 'check.access', { origin: config.origin }, st ? idTail(st.id) : t('access.absent'));
        try {
          const res = await env.fetch(`${parseOrigin(config.origin)}/api/v1/me`, {
            method: 'GET',
            redirect: 'manual',
          });
          // Any HTTP answer, including the sign-in redirect browsers get, proves the app is reachable.
          line(res.status > 0, 'check.network', { origin: config.origin }, t('check.network.edge'));
        } catch {
          line(false, 'check.network', { origin: config.origin }, t('check.network.fail'));
        }
      }
      say('doctor.dir', { dir: env.dataDir });
      if (problems === 0) say('doctor.allok');
      else say('doctor.problems', { n: problems });
      return problems === 0 ? EXIT.ok : EXIT.fail;
    }

    case 'setup': {
      const origin = flag('origin');
      const name = flag('name') ?? env.deviceNameForHost?.() ?? null;
      if (!origin || !name) {
        say('setup.need');
        return EXIT.usage;
      }
      if (config?.deviceId) {
        say('setup.paired');
        return EXIT.fail;
      }
      try {
        const fresh = newConfig({ origin, deviceName: name });
        const next: CompanionConfig = config
          ? { ...config, origin: fresh.origin, deviceName: fresh.deviceName }
          : fresh;
        env.saveConfig(next);
        say('setup.done', { name: next.deviceName, origin: next.origin });
        return EXIT.ok;
      } catch (err) {
        if (err instanceof ConfigError) {
          say(err.problem === 'invalid_origin' ? 'setup.badOrigin' : 'setup.badName');
          return EXIT.usage;
        }
        throw err;
      }
    }

    case 'access-token': {
      const sub = args.rest[0];
      if (sub !== 'set' && sub !== 'show' && sub !== 'clear') {
        say('access.need');
        return EXIT.usage;
      }
      if (!config) {
        say('access.noSetup');
        return EXIT.fail;
      }
      if (sub === 'show') {
        const st = await readServiceToken(config.origin);
        say(st ? 'access.present' : 'access.absent', st ? { tail: idTail(st.id) } : {});
        return EXIT.ok;
      }
      if (sub === 'clear') {
        await removeServiceToken(config.origin);
        say('access.cleared');
        return EXIT.ok;
      }
      if (env.platform !== 'win32') {
        say('pair.unsupported');
        return EXIT.fail;
      }
      // The secret is read only from a hidden prompt, never from the command line (shell history).
      const id = await env.ask(t('access.askId'), { hidden: false });
      const secret = id === null ? null : await env.ask(t('access.askSecret'), { hidden: true });
      if (id === null || secret === null || id.trim() === '' || secret.trim() === '') {
        say('access.noInput');
        return EXIT.fail;
      }
      const token = parseServiceToken(id, secret);
      if (!token) {
        say('access.bad');
        return EXIT.fail;
      }
      let store: CredentialStore;
      try {
        store = await env.openAccessStore(config.origin);
        await store.write(encodeServiceToken(token));
      } catch (err) {
        if (!(err instanceof CredentialStoreUnavailable)) throw err;
        say('pair.unsupported');
        return EXIT.fail;
      }
      say('access.saved', { tail: idTail(token.id) });
      return EXIT.ok;
    }

    case 'folders': {
      const sub = args.rest[0];
      if (sub === 'list') {
        if (!config || config.folders.length === 0) say('folders.none');
        else for (const f of config.folders) say('folders.line', { id: f.id, label: f.label, root: f.root });
        return EXIT.ok;
      }
      if (sub !== 'add' && sub !== 'remove') {
        say('folders.need');
        return EXIT.usage;
      }
      if (!config) {
        say('folders.noSetup');
        return EXIT.fail;
      }
      try {
        if (sub === 'add') {
          const id = flag('id');
          const label = flag('label');
          const root = flag('path');
          if (!id || !label || !root) {
            say('folders.need');
            return EXIT.usage;
          }
          const disk = env.folderOnDisk(root);
          if (disk !== 'ok') {
            say(
              disk === 'missing' ? 'folders.notFound' : disk === 'link' ? 'folders.link' : 'folders.notDir',
            );
            return EXIT.fail;
          }
          const next = addFolder(config, { id, label, root });
          env.saveConfig(next);
          say('folders.added', { id });
        } else {
          const id = args.rest[1];
          if (!id) {
            say('folders.need');
            return EXIT.usage;
          }
          env.saveConfig(removeFolder(config, id));
          say('folders.removed', { id });
        }
        return EXIT.ok;
      } catch (err) {
        if (!(err instanceof ConfigError)) throw err;
        say(
          err.problem === 'folder_exists'
            ? 'folders.exists'
            : err.problem === 'folder_not_found'
              ? 'folders.missing'
              : err.problem === 'too_many_folders'
                ? 'folders.many'
                : 'folders.bad',
        );
        return EXIT.fail;
      }
    }

    case 'web': {
      const sub = args.rest[0];
      if (sub === 'list') {
        if (!config || config.webOrigins.length === 0) say('web.none');
        else for (const o of config.webOrigins) say('web.line', { origin: o });
        return EXIT.ok;
      }
      if ((sub !== 'allow' && sub !== 'deny') || !args.rest[1]) {
        say('web.need');
        return EXIT.usage;
      }
      if (!config) {
        say('folders.noSetup');
        return EXIT.fail;
      }
      try {
        const next = sub === 'allow' ? allowWeb(config, args.rest[1]) : denyWeb(config, args.rest[1]);
        env.saveConfig(next);
        say(sub === 'allow' ? 'web.allowed' : 'web.denied', { origin: args.rest[1] });
        return EXIT.ok;
      } catch (err) {
        if (!(err instanceof ConfigError)) throw err;
        say('web.bad');
        return EXIT.fail;
      }
    }

    case 'pair': {
      if (!config) {
        say('pair.fail.invalid_input');
        return EXIT.fail;
      }
      if (env.platform !== 'win32') {
        say('pair.unsupported');
        return EXIT.fail;
      }
      if (await env.isElevated()) {
        say('pair.admin');
        return EXIT.fail;
      }
      let store: CredentialStore;
      try {
        store = await env.openStore(config.origin);
      } catch (err) {
        if (!(err instanceof CredentialStoreUnavailable)) throw err;
        say('pair.unsupported');
        return EXIT.fail;
      }
      if (await store.read()) {
        say('pair.already');
        return EXIT.fail;
      }
      const serviceToken = await readServiceToken(config.origin);
      if (!serviceToken) {
        say('access.missing');
        return EXIT.fail;
      }
      const machineFetch = withServiceToken(env.fetch, config.origin, serviceToken);
      try {
        const started = await startPairing(machineFetch, config.origin, {
          deviceName: config.deviceName,
          manifest: manifestFor(config),
        });
        say('pair.show', { handle: started.displayHandle, code: started.displayFingerprint });
        const done = await completePairing(machineFetch, config.origin, started, store, {
          localPolicyRevision: config.localPolicyRevision,
          ...(env.sleep ? { sleep: env.sleep } : {}),
          ...(env.now ? { now: env.now } : {}),
        });
        env.saveConfig(withDevice(config, done.deviceId));
        say('pair.done');
        return EXIT.ok;
      } catch (err) {
        if (err instanceof PairingError) {
          say(`pair.fail.${err.reason satisfies PairingFailure}` as MessageId);
          return EXIT.fail;
        }
        if (err instanceof CredentialStoreUnavailable) {
          say('pair.fail.store');
          return EXIT.fail;
        }
        throw err;
      }
    }

    case 'run': {
      if (!config || !config.deviceId) {
        say('run.notPaired');
        return EXIT.fail;
      }
      if (env.platform !== 'win32') {
        say('pair.unsupported');
        return EXIT.fail;
      }
      if (await env.isElevated()) {
        say('pair.admin');
        return EXIT.fail;
      }
      let store: CredentialStore;
      try {
        store = await env.openStore(config.origin);
      } catch (err) {
        if (!(err instanceof CredentialStoreUnavailable)) throw err;
        say('pair.unsupported');
        return EXIT.fail;
      }
      if (!(await store.read())) {
        say('run.notPaired');
        return EXIT.fail;
      }
      const runToken = await readServiceToken(config.origin);
      if (!runToken) {
        say('access.missing');
        return EXIT.fail;
      }
      return env.serve(config, store, {
        once: args.flags.has('once'),
        fetch: withServiceToken(env.fetch, config.origin, runToken),
      });
    }

    case 'stop':
      env.stopFlag.set();
      say('stop.on');
      return EXIT.ok;

    case 'resume':
      env.stopFlag.clear();
      say('resume.on');
      return EXIT.ok;

    case 'status': {
      if (!config) {
        say('status.noconfig');
        return EXIT.ok;
      }
      let tokenPresent: boolean;
      try {
        tokenPresent = Boolean(await (await env.openStore(config.origin)).read());
      } catch {
        tokenPresent = false;
      }
      say('status.name', { name: config.deviceName });
      say('status.app', { origin: config.origin });
      say('status.paired', { value: t(config.deviceId && tokenPresent ? 'status.yes' : 'status.no') });
      say('status.folders', { n: config.folders.length });
      say('status.web', { n: config.webOrigins.length });
      say('status.stop', { value: t(env.stopFlag.isOn() ? 'status.on' : 'status.off') });
      const j = await env.journalSummary();
      if (j) say('status.journal', { open: j.open, unknown: j.unknown });
      else say('status.nojournal');
      return EXIT.ok;
    }

    case 'unpair': {
      if (config) {
        try {
          await (await env.openStore(config.origin)).remove();
        } catch (err) {
          if (!(err instanceof CredentialStoreUnavailable)) throw err;
        }
        await removeServiceToken(config.origin);
        env.saveConfig(withDevice(config, null));
      }
      say('unpair.done');
      return EXIT.ok;
    }

    case 'uninstall': {
      if (!args.flags.has('yes')) {
        say('uninstall.confirm');
        return EXIT.usage;
      }
      if (config) {
        try {
          await (await env.openStore(config.origin)).remove();
        } catch (err) {
          if (!(err instanceof CredentialStoreUnavailable)) throw err;
        }
        await removeServiceToken(config.origin);
      }
      const journal = args.flags.has('delete-journal');
      env.removeOwnFiles({ journal });
      say('uninstall.done');
      if (journal) say('uninstall.journalDeleted');
      else say('uninstall.journalKept', { dir: env.dataDir });
      say('uninstall.app');
      return EXIT.ok;
    }

    default:
      say('usage.bad');
      return EXIT.usage;
  }
}
