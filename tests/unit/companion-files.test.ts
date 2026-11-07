/**
 * T35 — companion filesystem guard, file tools and local journal (Node; real temp folders).
 * Windows-only shapes (alternate data streams, reserved names, trailing dots) are refused by
 * the shared path validator and tested here as text; junctions behave as symlinks for lstat
 * (T28 probe), so Linux symlinks stand in for them. Synthetic data only.
 */
import { createHash } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  GuardError,
  openWorkspace,
  resolveInWorkspace,
  type OpenWorkspace,
} from '../../companion/src/fsguard';
import { Journal } from '../../companion/src/journal';
import {
  HookAbort,
  listFiles,
  readText,
  reconcileWrite,
  runFileStep,
  WriteConflict,
  writeNew,
  type FileStep,
} from '../../companion/src/tools/files';

let base: string;
let root: string;
let outside: string;
let ow: OpenWorkspace;

const sha = (s: string | Buffer) => createHash('sha256').update(s).digest('hex');
const code = (fn: () => unknown) => {
  try {
    fn();
    return 'ok';
  } catch (err) {
    return err instanceof GuardError
      ? err.code
      : err instanceof WriteConflict
        ? 'WRITE_CONFLICT'
        : String(err);
  }
};

beforeEach(() => {
  base = fs.mkdtempSync(path.join(os.tmpdir(), 'rar-ai-files-'));
  root = path.join(base, 'workspace');
  outside = path.join(base, 'outside');
  fs.mkdirSync(path.join(root, 'বিক্রি'), { recursive: true });
  fs.mkdirSync(path.join(root, 'আউটপুট'));
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'secret.txt'), 'outside secret');
  fs.writeFileSync(path.join(root, 'বিক্রি', 'অক্টোবর.csv'), 'পণ্য,টাকা\nসাবান,১২০\n');
  ow = openWorkspace({ id: 'ws-accounts', label: 'হিসাব', root });
});

afterEach(() => {
  fs.rmSync(base, { recursive: true, force: true });
});

describe('path guard', () => {
  it('refuses every escape shape before touching the disk', () => {
    for (const p of [
      '../outside/secret.txt',
      '/etc/passwd',
      'C:/Windows/win.ini',
      'a\\b',
      'বিক্রি/../..',
      'file.txt:hidden',
      'CON.txt',
      'nul',
      'dot.',
      'x'.repeat(261),
    ]) {
      expect(
        code(() => resolveInWorkspace(ow, p)),
        p,
      ).toBe('PATH_INVALID');
    }
  });

  it('refuses links and junction-like entries inside the workspace instead of following them', () => {
    fs.symlinkSync(outside, path.join(root, 'shortcut'), 'dir');
    fs.symlinkSync(path.join(outside, 'secret.txt'), path.join(root, 'link.txt'), 'file');
    expect(code(() => readText(ow, 'shortcut/secret.txt'))).toBe('LINK_REFUSED');
    expect(code(() => readText(ow, 'link.txt'))).toBe('LINK_REFUSED');
    expect(code(() => listFiles(ow, 'shortcut'))).toBe('LINK_REFUSED');
    // Listing never shows them.
    expect(listFiles(ow, '').entries.map((e) => e.name)).toEqual(['আউটপুট', 'বিক্রি']);
    // A workspace root that is itself a link is refused.
    fs.symlinkSync(root, path.join(base, 'root-link'), 'dir');
    expect(code(() => openWorkspace({ id: 'x', label: 'x', root: path.join(base, 'root-link') }))).toBe(
      'LINK_REFUSED',
    );
  });

  it('never covers credential or system locations inside a granted folder', () => {
    fs.mkdirSync(path.join(root, '.ssh'));
    fs.writeFileSync(path.join(root, '.ssh', 'id_rsa'), 'key');
    fs.writeFileSync(path.join(root, '.env'), 'TOKEN=x');
    fs.writeFileSync(path.join(root, 'backup.kdbx'), 'x');
    expect(code(() => readText(ow, '.ssh/id_rsa'))).toBe('DENIED');
    expect(code(() => readText(ow, '.env'))).toBe('DENIED');
    expect(code(() => readText(ow, 'backup.kdbx'))).toBe('DENIED');
    expect(listFiles(ow, '').entries.map((e) => e.name)).toEqual(['আউটপুট', 'বিক্রি']);
  });

  it('detects a swap between check and use (TOCTOU)', () => {
    // The file is replaced by a link to outside right before it is opened.
    const target = path.join(root, 'বিক্রি', 'অক্টোবর.csv');
    const swap = () => {
      fs.rmSync(target);
      fs.symlinkSync(path.join(outside, 'secret.txt'), target);
    };
    expect(['CHANGED_DURING_USE', 'LINK_REFUSED']).toContain(
      code(() => readText(ow, 'বিক্রি/অক্টোবর.csv', { beforeOpen: swap })),
    );
    // Same for the workspace root replaced by a link.
    fs.rmSync(root, { recursive: true });
    fs.symlinkSync(outside, root, 'dir');
    expect(code(() => listFiles(ow, ''))).toBe('CHANGED_DURING_USE');
  });
});

describe('file tools', () => {
  it('lists with sizes, capped at 200 entries', () => {
    for (let i = 0; i < 205; i++)
      fs.writeFileSync(path.join(root, 'আউটপুট', `f${String(i).padStart(3, '0')}.txt`), 'x');
    const r = listFiles(ow, 'আউটপুট');
    expect(r.entries).toHaveLength(200);
    expect(r.truncated).toBe(true);
    expect(r.entries[0]).toEqual({ name: 'f000.txt', kind: 'file', bytes: 1 });
    expect(listFiles(ow, 'বিক্রি')).toMatchObject({
      path: 'বিক্রি',
      entries: [{ name: 'অক্টোবর.csv', kind: 'file' }],
      truncated: false,
    });
  });

  it('reads UTF-8 Bengali text with a hash; refuses binary and oversized files', () => {
    const r = readText(ow, 'বিক্রি/অক্টোবর.csv');
    expect(r.text).toBe('পণ্য,টাকা\nসাবান,১২০\n');
    expect(r.receipt).toMatchObject({ path: 'বিক্রি/অক্টোবর.csv', sha256: sha('পণ্য,টাকা\nসাবান,১২০\n') });
    fs.writeFileSync(path.join(root, 'bin.dat'), Buffer.from([0xff, 0xfe, 0x00, 0x81]));
    expect(code(() => readText(ow, 'bin.dat'))).toBe('NOT_A_FILE');
    fs.writeFileSync(path.join(root, 'big.txt'), 'a'.repeat(256 * 1024 + 1));
    expect(code(() => readText(ow, 'big.txt'))).toBe('DENIED');
    expect(code(() => readText(ow, 'বিক্রি'))).toBe('NOT_A_FILE');
    expect(code(() => readText(ow, 'নেই.txt'))).toBe('NOT_FOUND');
  });

  it('creates new files only, exactly the approved content, and never overwrites', () => {
    const content = 'মোট,১২০\n';
    const args = {
      path: 'আউটপুট/মোট.csv',
      content_sha256: sha(content),
      content_bytes: Buffer.byteLength(content),
    };
    expect(writeNew(ow, args, content, 'a1')).toMatchObject({ path: 'আউটপুট/মোট.csv', reconciled: false });
    expect(fs.readFileSync(path.join(root, 'আউটপুট', 'মোট.csv'), 'utf8')).toBe(content);
    // The same content again (lost acknowledgement): reconciled, file untouched.
    expect(writeNew(ow, args, content, 'a2')).toMatchObject({ reconciled: true });
    // Different content under the same name: refused, original kept.
    const other = 'মোট,৯৯৯\n';
    expect(
      code(() =>
        writeNew(
          ow,
          { ...args, content_sha256: sha(other), content_bytes: Buffer.byteLength(other) },
          other,
          'a3',
        ),
      ),
    ).toBe('WRITE_CONFLICT');
    expect(fs.readFileSync(path.join(root, 'আউটপুট', 'মোট.csv'), 'utf8')).toBe(content);
    // Content that does not match the approved hash or size is never written.
    expect(code(() => writeNew(ow, { ...args, path: 'আউটপুট/অন্য.csv' }, 'tampered', 'a4'))).toBe('DENIED');
    expect(fs.existsSync(path.join(root, 'আউটপুট', 'অন্য.csv'))).toBe(false);
    // No temp files are left behind.
    expect(fs.readdirSync(path.join(root, 'আউটপুট')).filter((n) => n.endsWith('.tmp'))).toEqual([]);
  });

  it('aborts when the target folder is replaced by a link between writing and publishing', () => {
    const content = 'x';
    const args = { path: 'আউটপুট/x.txt', content_sha256: sha(content), content_bytes: 1 };
    const swap = () => {
      fs.renameSync(path.join(root, 'আউটপুট'), path.join(base, 'moved'));
      fs.symlinkSync(outside, path.join(root, 'আউটপুট'), 'dir');
    };
    expect(code(() => writeNew(ow, args, content, 'b1', { afterTempWrite: swap }))).not.toBe('ok');
    expect(fs.existsSync(path.join(outside, 'x.txt'))).toBe(false);
  });
});

describe('journal and crash reconciliation', () => {
  const step = (over: Partial<FileStep> = {}): FileStep => {
    const content = 'মোট,১২০\n';
    return {
      taskId: '11111111-1111-4111-8111-111111111111',
      stepId: '22222222-2222-4222-8222-222222222222',
      attemptId: '33333333-3333-4333-8333-333333333333',
      fence: 1,
      actionHash: 'a'.repeat(64),
      toolId: 'files.write_new',
      args: {
        workspace_id: 'ws-accounts',
        path: 'আউটপুট/মোট.csv',
        content_sha256: sha(content),
        content_bytes: Buffer.byteLength(content),
      },
      content,
      ...over,
    };
  };
  const journalFile = () => path.join(base, 'journal', 'journal.db');

  it('runs a step once; a resend after a lost acknowledgement returns the stored receipt', () => {
    const j = new Journal(journalFile());
    const first = runFileStep(j, ow, step());
    expect(first).toMatchObject({ state: 'finished', receipt: { reconciled: false } });
    fs.writeFileSync(path.join(root, 'আউটপুট', 'মোট.csv'), 'changed after the step');
    // The resend does not touch the disk again.
    expect(runFileStep(j, ow, step())).toMatchObject({ state: 'finished', receipt: { reconciled: false } });
    expect(fs.readFileSync(path.join(root, 'আউটপুট', 'মোট.csv'), 'utf8')).toBe('changed after the step');
    expect(j.get(step())).toMatchObject({ state: 'finished', relativeArtifactPath: 'আউটপুট/মোট.csv' });
    expect(() => j.authorize(step(), 'b'.repeat(64), 1)).toThrow(/another action/);
    j.close();
  });

  it('a crash after intent and before writing reconciles as not done, without writing', () => {
    let j = new Journal(journalFile());
    expect(() =>
      runFileStep(j, ow, step(), {
        afterIntent: () => {
          throw new HookAbort('crash');
        },
      }),
    ).toThrow(HookAbort);
    j.close();
    j = new Journal(journalFile()); // restart
    expect(j.unfinished().map((e) => e.state)).toEqual(['intent']);
    expect(runFileStep(j, ow, step())).toMatchObject({
      state: 'unknown',
      receipt: { reconciliation: 'not_done' },
    });
    expect(fs.existsSync(path.join(root, 'আউটপুট', 'মোট.csv'))).toBe(false); // not executed on resume
    expect(j.unfinished()).toEqual([]);
    j.close();
  });

  it('a crash after the file was published reconciles as done, without a duplicate', () => {
    let j = new Journal(journalFile());
    expect(() =>
      runFileStep(j, ow, step(), {
        afterPublish: () => {
          throw new HookAbort('crash');
        },
      }),
    ).toThrow(HookAbort);
    j.close();
    j = new Journal(journalFile());
    expect(runFileStep(j, ow, step())).toMatchObject({ state: 'finished', receipt: { reconciled: true } });
    expect(fs.readdirSync(path.join(root, 'আউটপুট'))).toEqual(['মোট.csv']);
    j.close();
  });

  it('a crash between temp write and publish leaves no file; a conflicting file stays unknown', () => {
    let j = new Journal(journalFile());
    expect(() =>
      runFileStep(j, ow, step(), {
        afterTempWrite: () => {
          throw new HookAbort('crash');
        },
      }),
    ).toThrow(HookAbort);
    j.close();
    j = new Journal(journalFile());
    expect(runFileStep(j, ow, step())).toMatchObject({
      state: 'unknown',
      receipt: { reconciliation: 'not_done' },
    });
    expect(fs.readdirSync(path.join(root, 'আউটপুট'))).toEqual([]);
    // Someone else created a different file meanwhile: conflict, never overwritten.
    fs.writeFileSync(path.join(root, 'আউটপুট', 'মোট.csv'), 'someone else');
    expect(reconcileWrite(ow, { path: 'আউটপুট/মোট.csv', content_sha256: sha('মোট,১২০\n') }, 'z')).toBe(
      'conflict',
    );
    expect(fs.readFileSync(path.join(root, 'আউটপুট', 'মোট.csv'), 'utf8')).toBe('someone else');
    j.close();
  });

  it('refuses a step for another workspace and reports a refused read honestly', () => {
    const j = new Journal(journalFile());
    expect(() =>
      runFileStep(
        j,
        ow,
        step({ args: { workspace_id: 'ws-other', path: 'a.txt' }, toolId: 'files.read_text' }),
      ),
    ).toThrow(GuardError);
    const r = runFileStep(
      j,
      ow,
      step({
        attemptId: '44444444-4444-4444-8444-444444444444',
        toolId: 'files.read_text',
        args: { workspace_id: 'ws-accounts', path: '.env' },
      }),
    );
    expect(r).toMatchObject({ state: 'unknown', receipt: { error: 'DENIED' } });
    j.close();
  });
});
