/**
 * Workspace filesystem guard (T35; docs/04_TRD.md ADR06 "verified filesystem boundary", G6;
 * rules fixed by the owner-PC probe in the T28 gate). Path text is checked by the shared
 * validator (no absolute/drive/UNC paths, '..', ':' streams, reserved names, trailing dots).
 * On disk every component below the workspace root is lstat-ed: a symbolic link or junction
 * (T28: Windows reports both as symlinks) is refused, never followed. The final real path must
 * stay under the root's real path, compared case-insensitively on Windows. Callers re-check
 * the identity of what they opened (checkOpened) to catch a swap between check and use.
 */
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseRelativePath } from '../../shared/agent/tools';

export class GuardError extends Error {
  readonly code:
    | 'PATH_INVALID'
    | 'OUTSIDE_WORKSPACE'
    | 'LINK_REFUSED'
    | 'DENIED'
    | 'NOT_FOUND'
    | 'NOT_A_FILE'
    | 'NOT_A_DIRECTORY'
    | 'CHANGED_DURING_USE';
  constructor(code: GuardError['code']) {
    super(code);
    this.name = 'GuardError';
    this.code = code;
  }
}

/** A local workspace from the companion's private profile (never sent to the cloud). */
export interface Workspace {
  id: string;
  label: string;
  /** Absolute root on this computer. */
  root: string;
}

/**
 * Credential and system locations a workspace grant never covers, even inside the root
 * (ADR06: a folder grant does not permit browser profiles, passwords, SSH or cloud keys).
 */
const DENIED_SEGMENTS = new Set([
  '.ssh',
  '.gnupg',
  '.aws',
  '.azure',
  '.kube',
  '.docker',
  '.git',
  '.config',
  'appdata',
  '$recycle.bin',
  'system volume information',
]);
const DENIED_FILES = [
  /^\.env(\..*)?$/i,
  /\.(pem|key|pfx|p12|kdbx|ppk|ovpn)$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^(login data|cookies|web data)$/i,
  /^desktop\.ini$/i,
];

export function isDeniedName(name: string, isLast: boolean): boolean {
  const lower = name.toLowerCase();
  if (DENIED_SEGMENTS.has(lower)) return true;
  return isLast && DENIED_FILES.some((re) => re.test(name));
}

const caseFold = (p: string) => (process.platform === 'win32' ? p.toLowerCase() : p);

/** True when `child` is `parent` or inside it (real paths). */
export function isInside(parent: string, child: string): boolean {
  const a = caseFold(path.resolve(parent));
  const b = caseFold(path.resolve(child));
  return b === a || b.startsWith(a.endsWith(path.sep) ? a : a + path.sep);
}

export interface OpenWorkspace {
  workspace: Workspace;
  /** fs.realpathSync.native of the root, taken once at open and re-checked before use. */
  realRoot: string;
  rootIno: number;
}

export function openWorkspace(ws: Workspace): OpenWorkspace {
  if (!path.isAbsolute(ws.root)) throw new GuardError('PATH_INVALID');
  const st = fs.lstatSync(ws.root, { throwIfNoEntry: false });
  if (!st) throw new GuardError('NOT_FOUND');
  if (st.isSymbolicLink()) throw new GuardError('LINK_REFUSED');
  if (!st.isDirectory()) throw new GuardError('NOT_A_DIRECTORY');
  return { workspace: ws, realRoot: fs.realpathSync.native(ws.root), rootIno: st.ino };
}

/** The root must still be the same directory (not replaced by a link) right before use. */
function checkRoot(ow: OpenWorkspace): void {
  const st = fs.lstatSync(ow.workspace.root, { throwIfNoEntry: false });
  if (!st || st.isSymbolicLink() || !st.isDirectory() || st.ino !== ow.rootIno)
    throw new GuardError('CHANGED_DURING_USE');
  if (caseFold(fs.realpathSync.native(ow.workspace.root)) !== caseFold(ow.realRoot))
    throw new GuardError('CHANGED_DURING_USE');
}

export interface Resolved {
  /** Absolute path under the real root. */
  abs: string;
  rel: string;
  /** lstat of the target, or null when it does not exist (allowed only with allowMissing). */
  stat: fs.Stats | null;
}

/**
 * Resolves a relative workspace path component by component. `allowMissing` permits only the
 * last component to be absent (for creating a new file in an existing folder).
 */
export function resolveInWorkspace(
  ow: OpenWorkspace,
  relPath: string,
  opts: { allowRoot?: boolean; allowMissing?: boolean } = {},
): Resolved {
  const parsed = parseRelativePath(relPath, opts.allowRoot ?? false);
  if (!parsed.ok) throw new GuardError('PATH_INVALID');
  checkRoot(ow);
  const segments = parsed.value === '' ? [] : parsed.value.split('/');
  let current = ow.realRoot;
  let stat: fs.Stats | null = fs.lstatSync(current);
  for (const [i, segment] of segments.entries()) {
    const last = i === segments.length - 1;
    if (isDeniedName(segment, last)) throw new GuardError('DENIED');
    if (stat && !stat.isDirectory()) throw new GuardError('NOT_A_DIRECTORY');
    current = path.join(current, segment);
    stat = fs.lstatSync(current, { throwIfNoEntry: false }) ?? null;
    if (stat === null) {
      if (last && opts.allowMissing) break;
      throw new GuardError('NOT_FOUND');
    }
    if (stat.isSymbolicLink()) throw new GuardError('LINK_REFUSED');
  }
  // The real path of the target (or of its parent for a new file) must stay inside the root.
  const probe = stat === null ? path.dirname(current) : current;
  if (!isInside(ow.realRoot, fs.realpathSync.native(probe))) throw new GuardError('OUTSIDE_WORKSPACE');
  return { abs: current, rel: parsed.value, stat };
}

/**
 * After opening a file descriptor: the opened object must be the very file that was checked
 * (same device and inode) and the path must still resolve inside the root without links.
 */
export function checkOpened(ow: OpenWorkspace, resolved: Resolved, fd: number): void {
  const opened = fs.fstatSync(fd);
  const again = resolveInWorkspace(ow, resolved.rel, { allowRoot: true });
  if (!again.stat || again.stat.ino !== opened.ino || again.stat.dev !== opened.dev)
    throw new GuardError('CHANGED_DURING_USE');
}
