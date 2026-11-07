/**
 * Confined file tools (T35; docs/04_TRD.md ADR06 tool registry v1):
 *   files.list       <= 200 entries, names only, no links, credential/system names hidden
 *   files.read_text  UTF-8 text <= 256 KiB per file, read receipt with SHA-256
 *   files.write_new  <= 256 KiB, never overwrites: written to a temp file keyed by the attempt,
 *                    then published with an exclusive hard link (atomic, fails if the name
 *                    exists); the receipt records SHA-256 and size after a fresh read.
 * Every step goes through the journal (authorized -> intent -> finished/unknown) and after a
 * crash is reconciled from what is on disk, never re-executed.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { parseToolAction, TOOL_LIMITS, type ToolAction } from '../../../shared/agent/tools';
import { checkOpened, GuardError, isDeniedName, resolveInWorkspace, type OpenWorkspace } from '../fsguard';
import type { Journal, JournalKey } from '../journal';

export const LIST_MAX_ENTRIES = 200;
export const READ_MAX_BYTES = 256 * 1024;

const sha256 = (buf: Uint8Array) => createHash('sha256').update(buf).digest('hex');
const NOFOLLOW = fs.constants.O_NOFOLLOW ?? 0;

/**
 * Test hooks to inject a swap or a crash at exact points (never set in production). An error
 * thrown by a hook stands for the process dying there: it is never caught or reconciled
 * in-process, so the journal is left exactly as a real crash would leave it.
 */
export class HookAbort extends Error {}

function callHook(fn: (() => void) | undefined): void {
  if (!fn) return;
  try {
    fn();
  } catch (err) {
    throw err instanceof HookAbort ? err : new HookAbort(String(err));
  }
}

export interface FileHooks {
  beforeOpen?: () => void;
  afterIntent?: () => void;
  afterTempWrite?: () => void;
  afterPublish?: () => void;
}

export interface ListReceipt {
  tool: 'files.list';
  workspace_id: string;
  path: string;
  entries: { name: string; kind: 'file' | 'dir'; bytes: number }[];
  truncated: boolean;
}

export function listFiles(ow: OpenWorkspace, rel: string): ListReceipt {
  const r = resolveInWorkspace(ow, rel, { allowRoot: true });
  if (!r.stat?.isDirectory()) throw new GuardError('NOT_A_DIRECTORY');
  const dirents = fs.readdirSync(r.abs, { withFileTypes: true });
  // The folder must still be the one that was checked.
  const again = resolveInWorkspace(ow, rel, { allowRoot: true });
  if (again.stat?.ino !== r.stat.ino) throw new GuardError('CHANGED_DURING_USE');
  const entries: ListReceipt['entries'] = [];
  for (const d of dirents.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (d.isSymbolicLink() || (!d.isFile() && !d.isDirectory())) continue; // links and devices are never shown
    if (isDeniedName(d.name, true) || /[:\\]/.test(d.name)) continue;
    const st = fs.lstatSync(path.join(r.abs, d.name), { throwIfNoEntry: false });
    if (!st || st.isSymbolicLink()) continue;
    entries.push({ name: d.name, kind: d.isDirectory() ? 'dir' : 'file', bytes: d.isFile() ? st.size : 0 });
  }
  return {
    tool: 'files.list',
    workspace_id: ow.workspace.id,
    path: r.rel,
    entries: entries.slice(0, LIST_MAX_ENTRIES),
    truncated: entries.length > LIST_MAX_ENTRIES,
  };
}

export interface ReadReceipt {
  tool: 'files.read_text';
  workspace_id: string;
  path: string;
  bytes: number;
  sha256: string;
}

export function readText(
  ow: OpenWorkspace,
  rel: string,
  hooks: FileHooks = {},
): { receipt: ReadReceipt; text: string } {
  const r = resolveInWorkspace(ow, rel);
  if (!r.stat?.isFile()) throw new GuardError('NOT_A_FILE');
  if (r.stat.size > READ_MAX_BYTES) throw new GuardError('DENIED');
  callHook(hooks.beforeOpen);
  let fd: number;
  try {
    fd = fs.openSync(r.abs, fs.constants.O_RDONLY | NOFOLLOW);
  } catch (err) {
    // O_NOFOLLOW (POSIX): the name became a link after the check.
    if ((err as NodeJS.ErrnoException).code === 'ELOOP') throw new GuardError('LINK_REFUSED');
    throw err;
  }
  try {
    checkOpened(ow, r, fd);
    const buf = Buffer.alloc(READ_MAX_BYTES + 1);
    const n = fs.readSync(fd, buf, 0, buf.length, 0);
    if (n > READ_MAX_BYTES) throw new GuardError('DENIED');
    const bytes = buf.subarray(0, n);
    let text: string;
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); // BOM removed by the decoder
    } catch {
      throw new GuardError('NOT_A_FILE'); // not UTF-8 text
    }
    return {
      receipt: {
        tool: 'files.read_text',
        workspace_id: ow.workspace.id,
        path: r.rel,
        bytes: n,
        sha256: sha256(bytes),
      },
      text,
    };
  } finally {
    fs.closeSync(fd);
  }
}

export interface WriteReceipt {
  tool: 'files.write_new';
  workspace_id: string;
  path: string;
  bytes: number;
  sha256: string;
  /** True when the exact file already existed (a resend after a lost acknowledgement). */
  reconciled: boolean;
}

export class WriteConflict extends Error {
  constructor() {
    super('A different file already exists at this path; nothing was overwritten.');
    this.name = 'WriteConflict';
  }
}

function hashFile(ow: OpenWorkspace, rel: string): string | null {
  const r = resolveInWorkspace(ow, rel, { allowMissing: true });
  if (r.stat === null) return null;
  if (!r.stat.isFile()) throw new WriteConflict();
  return sha256(fs.readFileSync(r.abs));
}

const tempName = (attemptId: string) => `.rar-ai-${attemptId}.tmp`;

export function writeNew(
  ow: OpenWorkspace,
  args: { path: string; content_sha256: string; content_bytes: number },
  content: string,
  attemptId: string,
  hooks: FileHooks = {},
): WriteReceipt {
  const data = Buffer.from(content, 'utf8');
  if (
    data.byteLength !== args.content_bytes ||
    data.byteLength > TOOL_LIMITS.writeMaxBytes ||
    sha256(data) !== args.content_sha256
  )
    throw new GuardError('DENIED'); // content is not the approved content
  const target = resolveInWorkspace(ow, args.path, { allowMissing: true });
  const receipt = (reconciled: boolean): WriteReceipt => ({
    tool: 'files.write_new',
    workspace_id: ow.workspace.id,
    path: target.rel,
    bytes: data.byteLength,
    sha256: args.content_sha256,
    reconciled,
  });
  if (target.stat !== null) {
    if (hashFile(ow, args.path) === args.content_sha256) return receipt(true);
    throw new WriteConflict();
  }
  const parentRel = target.rel.includes('/') ? target.rel.slice(0, target.rel.lastIndexOf('/')) : '';
  const parent = resolveInWorkspace(ow, parentRel, { allowRoot: true });
  if (!parent.stat?.isDirectory()) throw new GuardError('NOT_A_DIRECTORY');
  const temp = path.join(parent.abs, tempName(attemptId));
  fs.rmSync(temp, { force: true }); // an earlier crash of this same attempt
  const fd = fs.openSync(
    temp,
    fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_EXCL | NOFOLLOW,
    0o600,
  );
  try {
    fs.writeSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    callHook(hooks.afterTempWrite);
    // Re-check the folder right before publishing: an unsafe replacement aborts.
    const again = resolveInWorkspace(ow, parentRel, { allowRoot: true });
    if (again.stat?.ino !== parent.stat.ino) throw new GuardError('CHANGED_DURING_USE');
    try {
      fs.linkSync(temp, target.abs); // exclusive: EEXIST if anything has the name
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'EEXIST') {
        if (hashFile(ow, args.path) === args.content_sha256) return receipt(true);
        throw new WriteConflict();
      }
      if (code !== 'EPERM' && code !== 'ENOTSUP' && code !== 'EXDEV') throw err;
      fs.copyFileSync(temp, target.abs, fs.constants.COPYFILE_EXCL); // volumes without hard links
    }
    callHook(hooks.afterPublish);
  } finally {
    fs.rmSync(temp, { force: true });
  }
  // Verify by a fresh read of the published file.
  if (hashFile(ow, args.path) !== args.content_sha256) throw new WriteConflict();
  return receipt(false);
}

/** After a crash: did the write happen? Never writes. Removes this attempt's temp file. */
export function reconcileWrite(
  ow: OpenWorkspace,
  args: { path: string; content_sha256: string },
  attemptId: string,
): 'done' | 'not_done' | 'conflict' {
  const target = resolveInWorkspace(ow, args.path, { allowMissing: true });
  const parentRel = target.rel.includes('/') ? target.rel.slice(0, target.rel.lastIndexOf('/')) : '';
  const parent = resolveInWorkspace(ow, parentRel, { allowRoot: true });
  fs.rmSync(path.join(parent.abs, tempName(attemptId)), { force: true });
  if (target.stat === null) return 'not_done';
  try {
    return hashFile(ow, args.path) === args.content_sha256 ? 'done' : 'conflict';
  } catch {
    return 'conflict';
  }
}

export interface FileStep extends JournalKey {
  fence: number;
  actionHash: string;
  toolId: string;
  args: unknown;
  /** files.write_new only: the content whose hash and size the action binds. */
  content?: string;
}

export type StepResult =
  | { state: 'finished'; receipt: ListReceipt | ReadReceipt | WriteReceipt; text?: string }
  | { state: 'unknown'; receipt: Record<string, unknown> };

/**
 * Runs one permitted file step through the journal. A step already finished returns its
 * stored receipt (lost acknowledgement); a step left in intent by a crash is reconciled.
 */
export function runFileStep(
  journal: Journal,
  ow: OpenWorkspace,
  step: FileStep,
  hooks: FileHooks = {},
): StepResult {
  const parsed = parseToolAction(step.toolId, step.args);
  if (
    !parsed.ok ||
    !('workspace_id' in parsed.value.args) ||
    parsed.value.args.workspace_id !== ow.workspace.id
  )
    throw new GuardError('PATH_INVALID');
  const action: ToolAction = parsed.value;
  const entry = journal.authorize(step, step.actionHash, step.fence, {
    tool_id: step.toolId,
    args: step.args as object,
  });
  if (entry.state === 'finished' && entry.receipt)
    return { state: 'finished', receipt: entry.receipt as unknown as WriteReceipt };
  if (entry.state === 'unknown' && entry.receipt) return { state: 'unknown', receipt: entry.receipt };
  if (entry.state === 'intent') return reconcileStep(journal, ow, step, action);

  const artifact = action.tool_id === 'files.write_new' ? action.args.path : null;
  journal.intent(step, artifact);
  callHook(hooks.afterIntent);
  let result: StepResult;
  try {
    switch (action.tool_id) {
      case 'files.list':
        result = { state: 'finished', receipt: listFiles(ow, action.args.path) };
        break;
      case 'files.read_text': {
        const r = readText(ow, action.args.path, hooks);
        result = { state: 'finished', receipt: r.receipt, text: r.text };
        break;
      }
      case 'files.write_new':
        if (step.content === undefined) throw new GuardError('DENIED');
        result = {
          state: 'finished',
          receipt: writeNew(ow, action.args, step.content, step.attemptId, hooks),
        };
        break;
      default:
        throw new GuardError('DENIED');
    }
  } catch (err) {
    if (err instanceof HookAbort) throw err; // simulated crash: leave the journal in intent
    const code =
      err instanceof GuardError ? err.code : err instanceof WriteConflict ? 'WRITE_CONFLICT' : 'IO_ERROR';
    // A refused or failed step: for a write, what is on disk decides the honest state.
    const receipt = { tool: action.tool_id, error: code };
    if (action.tool_id === 'files.write_new' && code === 'IO_ERROR')
      return reconcileStep(journal, ow, step, action);
    journal.unknown(step, receipt);
    return { state: 'unknown', receipt };
  }
  journal.finish(step, result.receipt);
  return result;
}

export function reconcileStep(
  journal: Journal,
  ow: OpenWorkspace,
  step: FileStep,
  action: ToolAction,
): StepResult {
  if (action.tool_id === 'files.write_new') {
    const r = reconcileWrite(ow, action.args, step.attemptId);
    if (r === 'done') {
      const receipt: WriteReceipt = {
        tool: 'files.write_new',
        workspace_id: ow.workspace.id,
        path: action.args.path,
        bytes: action.args.content_bytes,
        sha256: action.args.content_sha256,
        reconciled: true,
      };
      journal.finish(step, receipt);
      return { state: 'finished', receipt };
    }
    const receipt = { tool: 'files.write_new', reconciliation: r };
    journal.unknown(step, receipt);
    return { state: 'unknown', receipt };
  }
  // Reads and listings change nothing; the interrupted attempt is reported, not repeated.
  const receipt = { tool: action.tool_id, reconciliation: 'interrupted_no_effect' };
  journal.unknown(step, receipt);
  return { state: 'unknown', receipt };
}
