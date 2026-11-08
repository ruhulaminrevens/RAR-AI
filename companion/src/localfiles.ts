/**
 * The companion's own files on this computer (T44): one private data folder holding the
 * setup file, the emergency-stop flag and the journal. Nothing else is ever created or
 * deleted by the command line. On Windows the folder is under %LOCALAPPDATA%, which only the
 * signed-in account (plus SYSTEM and administrators) can open by default; the app does not
 * change permissions. The device token is never in this folder (Credential Manager only).
 */
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { parseConfig, type CompanionConfig } from './config';

export const CONFIG_FILE = 'config.json';
export const STOP_FILE = 'stop.flag';
export const JOURNAL_FILE = 'journal.sqlite';
/** SQLite side files of the journal; removed together with it. */
const JOURNAL_SIDE = ['-wal', '-shm'];

export function defaultDataDir(env: NodeJS.ProcessEnv = process.env, platform = process.platform): string {
  if (env.RAR_AI_COMPANION_HOME) return path.resolve(env.RAR_AI_COMPANION_HOME);
  if (platform === 'win32' && env.LOCALAPPDATA) return path.join(env.LOCALAPPDATA, 'RAR-AI', 'companion');
  const base = env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share');
  return path.join(base, 'rar-ai-companion');
}

export interface LocalFiles {
  dir: string;
  journalPath: string;
  loadConfig(): CompanionConfig | null;
  saveConfig(c: CompanionConfig): void;
  folderOnDisk(root: string): 'ok' | 'missing' | 'not_directory' | 'link';
  stopFlag: { isOn(): boolean; set(): void; clear(): void };
  journalExists(): boolean;
  removeOwnFiles(opts: { journal: boolean }): void;
}

export function localFiles(dir: string): LocalFiles {
  const file = (name: string) => path.join(dir, name);
  const ensure = () => fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const exists = (p: string) => fs.lstatSync(p, { throwIfNoEntry: false }) !== undefined;
  return {
    dir,
    journalPath: file(JOURNAL_FILE),
    loadConfig() {
      const p = file(CONFIG_FILE);
      if (!exists(p)) return null;
      // A malformed file raises ConfigError('invalid_file') through parseConfig.
      let raw: unknown;
      try {
        raw = JSON.parse(fs.readFileSync(p, 'utf8'));
      } catch {
        raw = null;
      }
      return parseConfig(raw);
    },
    saveConfig(c) {
      ensure();
      const tmp = file(`${CONFIG_FILE}.tmp`);
      fs.writeFileSync(tmp, `${JSON.stringify(c, null, 2)}\n`, { encoding: 'utf8', mode: 0o600 });
      fs.renameSync(tmp, file(CONFIG_FILE)); // atomic replace: a crash never leaves half a file
    },
    folderOnDisk(root) {
      const st = fs.lstatSync(root, { throwIfNoEntry: false });
      if (!st) return 'missing';
      if (st.isSymbolicLink()) return 'link';
      if (!st.isDirectory()) return 'not_directory';
      // A junction reports as a directory: its real path then differs from the typed path.
      const real = fs.realpathSync.native(root);
      const norm = (p: string) =>
        path
          .resolve(p)
          .replace(/[\\/]+$/, '')
          .toLowerCase();
      return norm(real) === norm(root) ? 'ok' : 'link';
    },
    stopFlag: {
      isOn: () => exists(file(STOP_FILE)),
      set() {
        ensure();
        fs.writeFileSync(file(STOP_FILE), 'stop\n', { mode: 0o600 });
      },
      clear() {
        fs.rmSync(file(STOP_FILE), { force: true });
      },
    },
    journalExists: () => exists(file(JOURNAL_FILE)),
    removeOwnFiles(opts) {
      // Exactly these files, never a recursive delete, never anything the owner added.
      const names = [CONFIG_FILE, `${CONFIG_FILE}.tmp`, STOP_FILE];
      if (opts.journal) names.push(JOURNAL_FILE, ...JOURNAL_SIDE.map((s) => `${JOURNAL_FILE}${s}`));
      for (const n of names) fs.rmSync(file(n), { force: true });
      try {
        fs.rmdirSync(dir); // only when now empty; otherwise it stays
      } catch {
        /* not empty or already gone */
      }
    },
  };
}
