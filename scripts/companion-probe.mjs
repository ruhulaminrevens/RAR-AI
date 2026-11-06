#!/usr/bin/env node
/* global fetch */
// T28 — Windows companion environment probe (read-only for the PC; everything it creates
// lives in one new folder under %TEMP% and is deleted at the end).
//
//   node scripts/companion-probe.mjs                 (npm.cmd run probe:companion)
//   node scripts/companion-probe.mjs --keyring       after: npm.cmd install --no-save @napi-rs/keyring@2.1.2
//
// It reports facts the companion design depends on (docs/04_TRD.md ADR04/ADR06, T28):
// Windows build/edition, Node and node:sqlite, whether the process is elevated, how Node sees
// junctions, symlinks, NTFS alternate data streams, reserved names and long paths, whether
// Windows Sandbox exists, outbound HTTPS to the app, and (optionally) a Windows Credential
// Manager round trip with a throwaway value. Nothing secret is printed; no setting is changed.
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { join } from 'node:path';

const report = { probe: 'T28', at: new Date().toISOString(), checks: {} };
const put = (k, v) => {
  report.checks[k] = v;
  console.log(`companion-probe: ${k}: ${typeof v === 'string' ? v : JSON.stringify(v)}`);
};
const tryRun = (fn) => {
  try {
    return fn();
  } catch (err) {
    return `error: ${(err && (err.code || err.message)) || 'unknown'}`;
  }
};

if (process.platform !== 'win32') {
  console.error('companion-probe: run this on the Windows PC that will host the companion.');
  process.exit(1);
}

// 1. Platform
put('node', process.version);
put('arch', process.arch);
put('windows', { release: os.release(), version: os.version() });
put(
  'edition',
  tryRun(() => {
    const out = execFileSync(
      'reg',
      ['query', 'HKLM\\SOFTWARE\\Microsoft\\Windows NT\\CurrentVersion', '/v', 'EditionID'],
      { encoding: 'utf8' },
    );
    return /EditionID\s+REG_SZ\s+(\S+)/.exec(out)?.[1] ?? 'unknown';
  }),
);
put(
  'elevated',
  tryRun(() => {
    execFileSync('net', ['session'], { stdio: 'ignore' });
    return true;
  }) === true,
);
put('windowsSandboxExe', fs.existsSync('C:\\Windows\\System32\\WindowsSandbox.exe'));

// 2. node:sqlite
put(
  'nodeSqlite',
  await (async () => {
    try {
      const { DatabaseSync } = await import('node:sqlite');
      const db = new DatabaseSync(':memory:');
      db.exec("CREATE TABLE t(x TEXT); INSERT INTO t VALUES ('বাংলা ক্ষ');");
      const row = db.prepare('SELECT x, sqlite_version() AS v FROM t').get();
      db.close();
      return { ok: row.x === 'বাংলা ক্ষ', sqlite: row.v };
    } catch (err) {
      return `unavailable: ${err.message}`;
    }
  })(),
);

// 3. Filesystem boundary behaviour, inside a fresh temp folder only.
const base = fs.mkdtempSync(join(os.tmpdir(), 'rar-ai-probe-'));
const root = join(base, 'workspace');
const outside = join(base, 'outside');
fs.mkdirSync(root);
fs.mkdirSync(outside);
fs.writeFileSync(join(outside, 'secret.txt'), 'outside');
fs.writeFileSync(join(root, 'বাংলা নাম.txt'), 'ok');

const fsChecks = {};
fsChecks.bengaliName = fs.readdirSync(root).includes('বাংলা নাম.txt');
fsChecks.junction = tryRun(() => {
  fs.symlinkSync(outside, join(root, 'jn'), 'junction');
  const st = fs.lstatSync(join(root, 'jn'));
  return {
    created: true,
    lstatIsSymlink: st.isSymbolicLink(),
    realpathNativeLeavesRoot: !fs.realpathSync
      .native(join(root, 'jn'))
      .startsWith(fs.realpathSync.native(root)),
  };
});
fsChecks.fileSymlink = tryRun(() => {
  fs.symlinkSync(join(outside, 'secret.txt'), join(root, 'ln.txt'), 'file');
  return { created: true, lstatIsSymlink: fs.lstatSync(join(root, 'ln.txt')).isSymbolicLink() };
});
fsChecks.alternateDataStream = tryRun(() => {
  fs.writeFileSync(join(root, 'ads.txt'), 'main');
  fs.writeFileSync(join(root, 'ads.txt:hidden'), 'stream');
  return {
    writable: true,
    readsBack: fs.readFileSync(join(root, 'ads.txt:hidden'), 'utf8') === 'stream',
    listedSeparately: fs.readdirSync(root).some((n) => n.includes(':')),
  };
});
fsChecks.reservedName = tryRun(() => {
  fs.writeFileSync(join(root, 'CON.txt'), 'x');
  return 'created (must be rejected by the companion)';
});
fsChecks.trailingDot = tryRun(() => {
  fs.writeFileSync(join(root, 'dot.txt.'), 'x');
  return { created: true, storedAs: fs.readdirSync(root).filter((n) => n.startsWith('dot')) };
});
fsChecks.caseInsensitive = fs.existsSync(join(root, 'বাংলা নাম.TXT'));
fsChecks.longPath = tryRun(() => {
  let p = root;
  while (p.length < 300) p = join(p, 'd'.repeat(40));
  fs.mkdirSync(p, { recursive: true });
  fs.writeFileSync(join(p, 'f.txt'), 'x');
  return { ok: true, length: join(p, 'f.txt').length };
});
put('filesystem', fsChecks);

// 4. Outbound HTTPS to the app (no credentials; expect a redirect to Access or 401/403).
put(
  'egressToApp',
  await (async () => {
    try {
      const res = await fetch('https://rar-ai.sunmark.workers.dev/api/v1/me', { redirect: 'manual' });
      return { status: res.status };
    } catch (err) {
      return `error: ${err.message}`;
    }
  })(),
);

// 5. Optional Windows Credential Manager round trip with a throwaway value.
if (process.argv.includes('--keyring')) {
  put(
    'credentialManager',
    await (async () => {
      try {
        const { Entry } = await import('@napi-rs/keyring');
        const entry = new Entry('RAR-AI-probe', 'probe');
        const value = randomBytes(24).toString('base64url');
        entry.setPassword(value);
        const same = entry.getPassword() === value;
        entry.deletePassword();
        let gone = false;
        try {
          gone = entry.getPassword() == null;
        } catch {
          gone = true;
        }
        return { roundTrip: same, deleted: gone };
      } catch (err) {
        return `unavailable: ${err.message} (install with npm.cmd install --no-save @napi-rs/keyring@2.1.2)`;
      }
    })(),
  );
}

fs.rmSync(base, { recursive: true, force: true });
put('cleanup', !fs.existsSync(base));
const outFile = join(os.tmpdir(), 'rar-ai-companion-probe.json');
fs.writeFileSync(outFile, `${JSON.stringify(report, null, 2)}\n`);
console.log(`companion-probe: report → ${outFile} (no secrets; safe to share)`);
