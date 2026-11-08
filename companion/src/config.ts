/**
 * The companion's local profile (T44; docs/04_TRD.md "T44 implementation"). It lives only on
 * this computer, in the companion's private data folder, and holds what the owner chose here:
 * the app address, the computer's name, the folders this computer offers and the web
 * addresses it may read. It never holds a token, a key or a password (the device token goes
 * only into Windows Credential Manager). Pure logic, no Node import: the file is read and
 * written by main.ts.
 */
import { MANIFEST_MAX_WORKSPACES } from '../../shared/contracts/devices';
import { parseDeviceName, parseLabel } from '../../shared/validation/devices';
import { isDeniedName } from './fsguard';
import { parseOrigin } from './pairing';

export const CONFIG_VERSION = 1;
export const MAX_WEB_ORIGINS = 20;

export interface CompanionFolder {
  id: string;
  label: string;
  /** Absolute root on this computer; never sent to the cloud. */
  root: string;
}

export interface CompanionConfig {
  version: 1;
  origin: string;
  deviceName: string;
  /** Set when pairing completes; the id is not a secret. */
  deviceId: string | null;
  folders: CompanionFolder[];
  webOrigins: string[];
  /** Bumped whenever the folders or web addresses change, so the app sees a new local ceiling. */
  localPolicyRevision: number;
}

const FOLDER_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const KEYS = ['version', 'origin', 'deviceName', 'deviceId', 'folders', 'webOrigins', 'localPolicyRevision'];

export type ConfigProblem =
  | 'invalid_origin'
  | 'invalid_name'
  | 'invalid_folder'
  | 'folder_exists'
  | 'too_many_folders'
  | 'folder_not_found'
  | 'invalid_web_origin'
  | 'too_many_web_origins'
  | 'invalid_file';

export class ConfigError extends Error {
  readonly problem: ConfigProblem;
  constructor(problem: ConfigProblem) {
    super(problem);
    this.name = 'ConfigError';
    this.problem = problem;
  }
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** https origin of a public site only: no credentials, path, query, IP literal or localhost. */
export function parseWebOrigin(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError('invalid_web_origin');
  }
  const host = url.hostname;
  if (
    url.protocol !== 'https:' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.pathname !== '/' && url.pathname !== '') ||
    url.port !== '' ||
    !host.includes('.') ||
    host === 'localhost' ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    /^[\d.]+$/.test(host) ||
    host.includes(':') ||
    host.startsWith('[')
  )
    throw new ConfigError('invalid_web_origin');
  return url.origin;
}

export function newConfig(input: { origin: string; deviceName: string }): CompanionConfig {
  let origin: string;
  try {
    origin = parseOrigin(input.origin);
  } catch {
    throw new ConfigError('invalid_origin');
  }
  const name = parseDeviceName(input.deviceName);
  if (!name.ok) throw new ConfigError('invalid_name');
  return {
    version: CONFIG_VERSION,
    origin,
    deviceName: name.value,
    deviceId: null,
    folders: [],
    webOrigins: [],
    localPolicyRevision: 1,
  };
}

/** Reads the stored file strictly: unknown keys, wrong types or a bad folder refuse the whole file. */
export function parseConfig(value: unknown): CompanionConfig {
  if (!isObject(value) || Object.keys(value).some((k) => !KEYS.includes(k)) || value.version !== 1)
    throw new ConfigError('invalid_file');
  const { origin, deviceName, deviceId, folders, webOrigins, localPolicyRevision } = value;
  if (typeof origin !== 'string' || typeof deviceName !== 'string') throw new ConfigError('invalid_file');
  const base = newConfig({ origin, deviceName });
  if (deviceId !== null && (typeof deviceId !== 'string' || deviceId.length < 1 || deviceId.length > 64))
    throw new ConfigError('invalid_file');
  if (
    !Array.isArray(folders) ||
    folders.length > MANIFEST_MAX_WORKSPACES ||
    !Array.isArray(webOrigins) ||
    webOrigins.length > MAX_WEB_ORIGINS ||
    !Number.isInteger(localPolicyRevision) ||
    (localPolicyRevision as number) < 1
  )
    throw new ConfigError('invalid_file');
  const seen = new Set<string>();
  const outFolders: CompanionFolder[] = [];
  for (const f of folders) {
    if (!isObject(f) || typeof f.id !== 'string' || typeof f.label !== 'string' || typeof f.root !== 'string')
      throw new ConfigError('invalid_file');
    const checked = checkFolder({ id: f.id, label: f.label, root: f.root });
    if (seen.has(checked.id)) throw new ConfigError('invalid_file');
    seen.add(checked.id);
    outFolders.push(checked);
  }
  const outOrigins = [...new Set((webOrigins as unknown[]).map((o) => parseWebOrigin(String(o))))];
  return {
    ...base,
    deviceId: (deviceId as string | null) ?? null,
    folders: outFolders,
    webOrigins: outOrigins,
    localPolicyRevision: localPolicyRevision as number,
  };
}

/** Windows drive root (C:\ or C:), a UNC share or a bare slash is never a folder to offer. */
function isRoot(p: string): boolean {
  return /^[A-Za-z]:[\\/]?$/.test(p) || /^[\\/]{1,2}[^\\/]*$/.test(p);
}

/** Syntax-only checks; the folder must also exist and be a real directory (main.ts checks disk). */
export function checkFolder(f: CompanionFolder): CompanionFolder {
  if (!FOLDER_ID.test(f.id)) throw new ConfigError('invalid_folder');
  const label = parseLabel(f.label, 60);
  if (!label.ok) throw new ConfigError('invalid_folder');
  const absolute = /^[A-Za-z]:[\\/]/.test(f.root) || f.root.startsWith('/');
  if (!absolute || f.root.length > 240 || f.root.includes('\0') || isRoot(f.root))
    throw new ConfigError('invalid_folder');
  const segments = f.root.split(/[\\/]+/).filter(Boolean);
  if (segments.some((s) => s === '.' || s === '..' || (s.includes(':') && !/^[A-Za-z]:$/.test(s))))
    throw new ConfigError('invalid_folder');
  // Credential, browser-profile and system locations are never offered, even as a root.
  if (segments.some((s, i) => isDeniedName(s, i === segments.length - 1)))
    throw new ConfigError('invalid_folder');
  return { id: f.id, label: label.value, root: f.root };
}

const bump = (c: CompanionConfig, patch: Partial<CompanionConfig>): CompanionConfig => ({
  ...c,
  ...patch,
  localPolicyRevision: c.localPolicyRevision + 1,
});

export function addFolder(c: CompanionConfig, folder: CompanionFolder): CompanionConfig {
  const checked = checkFolder(folder);
  if (c.folders.some((f) => f.id === checked.id)) throw new ConfigError('folder_exists');
  if (c.folders.length >= MANIFEST_MAX_WORKSPACES) throw new ConfigError('too_many_folders');
  return bump(c, { folders: [...c.folders, checked] });
}

export function removeFolder(c: CompanionConfig, id: string): CompanionConfig {
  if (!c.folders.some((f) => f.id === id)) throw new ConfigError('folder_not_found');
  return bump(c, { folders: c.folders.filter((f) => f.id !== id) });
}

export function allowWeb(c: CompanionConfig, origin: string): CompanionConfig {
  const o = parseWebOrigin(origin);
  if (c.webOrigins.includes(o)) return c;
  if (c.webOrigins.length >= MAX_WEB_ORIGINS) throw new ConfigError('too_many_web_origins');
  return bump(c, { webOrigins: [...c.webOrigins, o] });
}

export function denyWeb(c: CompanionConfig, origin: string): CompanionConfig {
  const o = parseWebOrigin(origin);
  if (!c.webOrigins.includes(o)) return c;
  return bump(c, { webOrigins: c.webOrigins.filter((x) => x !== o) });
}

export function withDevice(c: CompanionConfig, deviceId: string | null): CompanionConfig {
  return { ...c, deviceId };
}
