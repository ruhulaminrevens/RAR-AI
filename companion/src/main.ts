/**
 * Entry point of the companion (T44): wires the real computer into runCli. Everything with
 * logic is in cli.ts, service.ts, config.ts and the T35–T39 modules; this file only connects
 * files, Credential Manager, node:sqlite, DNS/HTTPS, process signals and the clock.
 * It is bundled to dist-companion/rar-ai-companion.mjs by scripts/build-companion.mjs.
 */
import { execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { runCli, type CliEnv } from './cli';
import type { CompanionConfig } from './config';
import { CredentialStoreUnavailable, openWindowsCredentialStore, type CredentialStore } from './credentials';
import { defaultDataDir, localFiles } from './localfiles';
import { message, type Lang } from './messages';
import { nodeRecoverySource, nodeStepExecutor } from './runner';
import { runService, type ServiceEvent } from './service';
import { buildServiceDeps } from './wiring';

// node:sqlite is still flagged experimental; the owner has seen it work (T28), and the
// warning on every start would only hide real messages. Only this one warning is dropped.
const emitWarning = process.emitWarning.bind(process);
process.emitWarning = ((warning: string | Error, ...rest: unknown[]) => {
  const text = typeof warning === 'string' ? warning : warning.message;
  if (/SQLite is an experimental feature/i.test(text)) return;
  (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
}) as typeof process.emitWarning;

const argv = process.argv.slice(2);
const langFlag = argv.indexOf('--lang');
const dirFlag = argv.indexOf('--data-dir');
const lang: Lang = (langFlag >= 0 ? argv[langFlag + 1] : process.env.RAR_AI_LANG) === 'bn' ? 'bn' : 'en';
const dataDir = dirFlag >= 0 && argv[dirFlag + 1] ? (argv[dirFlag + 1] as string) : defaultDataDir();
const files = localFiles(dataDir);

/** True when the process runs with the Windows "High" integrity level (administrator). */
function isElevated(): Promise<boolean> {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => {
    execFile('whoami', ['/groups'], { windowsHide: true, timeout: 10_000 }, (err, stdout) => {
      resolve(!err && stdout.includes('S-1-16-12288'));
    });
  });
}

async function hasSqlite(): Promise<boolean> {
  try {
    await import('node:sqlite');
    return true;
  } catch {
    return false;
  }
}

async function storeLoadable(): Promise<boolean> {
  if (process.platform !== 'win32') return false;
  try {
    await openWindowsCredentialStore('https://example.invalid');
    return true;
  } catch {
    return false;
  }
}

async function serve(
  config: CompanionConfig,
  store: CredentialStore,
  opts: { once: boolean; fetch: (url: string, init: RequestInit) => Promise<Response> },
): Promise<number> {
  const t = (id: Parameters<typeof message>[1], p: Record<string, string | number> = {}) =>
    message(lang, id, p);
  const { Journal } = await import('./journal');
  const journal = new Journal(files.journalPath);
  let quit = false;
  const onSignal = () => {
    quit = true;
  };
  process.on('SIGINT', onSignal);
  process.on('SIGTERM', onSignal);
  const out = (line: string) => process.stdout.write(`${line}\n`);
  out(t('run.started', { folders: config.folders.length, web: config.webOrigins.length }));
  const log = (e: ServiceEvent) => {
    if (e.kind === 'recovered') out(t('run.recovered', { n: e.settled }));
    else if (e.kind === 'offline') out(t('run.offline'));
    else if (e.kind === 'review') out(t('run.review'));
    else if (e.kind === 'stopped') out(t('run.stopped'));
    else if (e.kind === 'revoked') out(t('run.revoked'));
    else if (e.kind === 'task') out(t('run.task', { id: e.taskId, outcome: e.outcome }));
    else out(t('run.end'));
  };
  try {
    return await runService(
      buildServiceDeps({
        config,
        store,
        fetch: opts.fetch, // T44a: adds the service-token headers for the app origin only
        executor: nodeStepExecutor({
          journal,
          workspaces: config.folders,
          web: { enabled: config.webOrigins.length > 0 },
        }),
        recoverySource: nodeRecoverySource({ journal, workspaces: config.folders }),
        isStopped: () => files.stopFlag.isOn(),
        isQuit: () => quit,
        now: Date.now,
        newId: randomUUID,
        sleep: (ms) => new Promise((r) => setTimeout(r, quit ? 0 : ms)),
        log,
      }),
      opts,
    );
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    journal.close();
  }
}

const globalFetch = (url: string, init: RequestInit) => fetch(url, init);

/**
 * One line from the console. With `hidden`, typed characters are not echoed (the service-token
 * secret); the line is returned to the caller only and never printed or logged.
 */
async function ask(prompt: string, opts: { hidden: boolean }): Promise<string | null> {
  const { createInterface } = await import('node:readline');
  const stdin = process.stdin;
  if (!stdin.isTTY && opts.hidden) return null; // never read a secret from a pipe or file
  const rl = createInterface({ input: stdin, output: process.stdout, terminal: Boolean(stdin.isTTY) });
  if (opts.hidden) {
    const r = rl as unknown as { _writeToOutput: (s: string) => void };
    r._writeToOutput = (s: string) => {
      if (s.startsWith(prompt) || s === '\r\n' || s === '\n')
        process.stdout.write(s.startsWith(prompt) ? prompt : s);
    };
  }
  try {
    const answer = await new Promise<string | null>((resolve) => {
      rl.question(prompt, (a) => resolve(a));
      rl.once('close', () => resolve(null));
    });
    return answer;
  } finally {
    rl.close();
  }
}

async function journalSummary(): Promise<{ open: number; unknown: number } | null> {
  if (!files.journalExists()) return null;
  const { Journal } = await import('./journal');
  const j = new Journal(files.journalPath);
  try {
    const open = j.unacknowledged();
    return { open: open.length, unknown: open.filter((e) => e.state === 'unknown').length };
  } finally {
    j.close();
  }
}

const env: CliEnv = {
  platform: process.platform,
  nodeVersion: process.version,
  lang,
  dataDir,
  out: (line) => process.stdout.write(`${line}\n`),
  fetch: globalFetch,
  hasSqlite,
  isElevated,
  openStore: (origin) => openWindowsCredentialStore(origin),
  openAccessStore: (origin) => openWindowsCredentialStore(origin, { kind: 'access' }),
  ask,
  storeLoadable,
  loadConfig: files.loadConfig,
  saveConfig: files.saveConfig,
  folderOnDisk: files.folderOnDisk,
  stopFlag: files.stopFlag,
  journalSummary: () => journalSummary().catch(() => null),
  removeOwnFiles: files.removeOwnFiles,
  serve,
  deviceNameForHost: () => (process.env.COMPUTERNAME ?? '').slice(0, 60) || 'My computer',
};

try {
  process.exitCode = await runCli(argv, env);
} catch (err) {
  // Never print the error object: it could carry a path or a response body. Code only.
  process.stderr.write(
    `${message(lang, err instanceof CredentialStoreUnavailable ? 'pair.unsupported' : 'error.unexpected')}\n`,
  );
  process.exitCode = 1;
}
