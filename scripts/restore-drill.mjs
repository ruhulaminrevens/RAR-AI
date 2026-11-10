#!/usr/bin/env node
// Backup + restore drill (T25, docs/04_TRD.md "Backup, restore and rollback").
// Runs on the operator's PC. The live database is only READ (export + aggregate queries).
//
//   1. export the live D1 to <out>/live-export.sql            (wrangler d1 export, read-only)
//   2. encrypt it with a passphrase → <out>/rar-ai-backup-<date>.sql.enc (AES-256-GCM, scrypt)
//   3. decrypt the .enc FROM DISK and check the SHA-256 equals the export
//   4. restore the decrypted SQL into a NEW local SQLite file (node:sqlite) → FK check
//   5. fingerprint live and restored (row counts, per-column NULLs/bytes/characters/
//      Bengali cells/integer checksums; no content) and compare; retried once if the
//      family used the app during the export
//   6. optional: restore into a separate, EMPTY D1 (--drill-db <name>) and compare again;
//      the import SQL is rebuilt so no statement exceeds D1's 100 KB limit (long rows split)
//   7. compare applied migrations with this repository (schema compatibility for rollback)
//   8. write <out>/restore-drill-report.json (numbers only) and delete every plain copy
//
//   node scripts/restore-drill.mjs --config wrangler.staging.jsonc --out E:\rar-ai-backups\2026-11-06
//   node scripts/restore-drill.mjs --config wrangler.staging.jsonc --out <dir> --drill-db rar-ai-restore-drill
//   (rehearsal on synthetic local data: --source-local [--drill-local <persist dir>] [--keep-plain];
//    --source-local reads the project's default local D1 in .wrangler/state, as `wrangler dev` uses)
//
// Exit code 0 = every comparison matched. Nothing secret or private is printed.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { decryptBackup, encryptBackup, promptHidden, sha256 } from './lib/backup-crypto.mjs';
import {
  appliedMigrations,
  columnsOf,
  compareMigrations,
  compareFingerprints,
  fingerprintBatches,
  fingerprintSqlite,
  readFingerprintBatches,
  d1ImportSql,
  restoreToSqlite,
  summarize,
  SKIP_TABLE,
} from './lib/restore-drill.mjs';

const args = process.argv.slice(2);
const opt = (name) => {
  const i = args.lastIndexOf(name); // the last one wins (npm script default can be overridden)
  return i >= 0 ? args[i + 1] : undefined;
};
const config = opt('--config') ?? 'wrangler.jsonc';
const outArg = opt('--out');
const sourceLocal = args.includes('--source-local'); // rehearsal: the project's default local D1 (.wrangler/state)
const drillDb = opt('--drill-db');
const drillLocal = opt('--drill-local');
const keepPlain = args.includes('--keep-plain');

const root = fileURLToPath(new URL('..', import.meta.url));
const wranglerBin = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const started = Date.now();
const log = (m) => console.log(`restore-drill: ${m}`);
function fail(message) {
  console.error(`\nrestore-drill: STOPPED — ${message}`);
  process.exit(1);
}

if (!outArg) fail('--out <folder outside the repository> is required.');
if (!/^[\w./-]+\.jsonc?$/.test(config)) fail('--config must be a wrangler .json/.jsonc file name.');
if (drillDb && sourceLocal)
  fail('--drill-db is for the live (remote) drill; use --drill-local in a rehearsal.');
if (drillDb && !/^[a-z0-9][a-z0-9-]{2,62}$/.test(drillDb)) fail('--drill-db must be a D1 database name.');
const out = resolve(outArg);
const rel = relative(root, out);
if (!rel.startsWith('..') && !isAbsolute(rel)) {
  fail('--out is inside the repository. Backups contain real chats; choose a folder outside it.');
}
if (existsSync(out) && readdirSync(out).length > 0) fail(`${out} is not empty; choose a new folder.`);
mkdirSync(out, { recursive: true });

function wrangler(cmdArgs, { cfg = config, json = false, optional = false } = {}) {
  try {
    const text = execFileSync(process.execPath, [wranglerBin, ...cmdArgs, '--config', cfg], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 256 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    if (!json) return text;
    const start = text.search(/^\s*[[{]/m);
    return JSON.parse(text.slice(start));
  } catch (err) {
    if (optional) return null;
    const detail =
      String(err?.stderr ?? err?.message ?? '')
        .replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '')
        .split('\n')
        .find((l) => /ERROR|error|✘/.test(l)) ?? '';
    fail(
      `wrangler ${cmdArgs.slice(0, 3).join(' ')} failed${detail ? `: ${detail.trim()}` : ''}.\n` +
        '  If it says "Authentication error" or asks for a token, run: npx.cmd wrangler login',
    );
  }
}
const where = sourceLocal ? ['--local'] : ['--remote'];

// Live database identity (to refuse a drill target that is the live database).
if (!existsSync(join(root, config))) {
  fail(
    `${config} not found. On the operator's PC copy wrangler.staging.example.jsonc to it and fill the values.`,
  );
}
const configText = readFileSync(join(root, config), 'utf8');
const liveName = /"binding"\s*:\s*"DB"[\s\S]*?"database_name"\s*:\s*"([^"]+)"/.exec(configText)?.[1] ?? '';
const liveId = /"binding"\s*:\s*"DB"[\s\S]*?"database_id"\s*:\s*"([^"]+)"/.exec(configText)?.[1] ?? '';
const accountId = /"account_id"\s*:\s*"([^"]+)"/.exec(configText)?.[1];
log(
  `source ${sourceLocal ? 'local rehearsal (.wrangler/state)' : `LIVE ${liveName} (read-only)`}; output ${out}`,
);

// Passphrase: hidden prompt on a terminal; one line on stdin otherwise (rehearsal/CI).
async function readPassphrase() {
  if (process.stdin.isTTY) {
    const first = await promptHidden(
      'Backup passphrase (12+ characters; it is never stored — keep it safe): ',
    );
    const again = await promptHidden('Type it again: ');
    if (first !== again) fail('the two passphrases differ.');
    return first;
  }
  const chunks = [];
  for await (const c of process.stdin) chunks.push(c);
  return Buffer.concat(chunks).toString('utf8').split(/\r?\n/)[0] ?? '';
}
const passphrase = await readPassphrase();
if ([...passphrase].length < 12) fail('the passphrase must be at least 12 characters.');

const day = new Date().toISOString().slice(0, 10);
const exportFile = join(out, 'live-export.sql');
const encFile = join(out, `rar-ai-backup-${day}.sql.enc`);
const plainFile = join(out, 'restored-plain.sql');
const sqliteFile = join(out, 'restore-drill.sqlite');
const d1File = join(out, 'd1-import.sql');
const plainFiles = [exportFile, plainFile, d1File, sqliteFile, `${sqliteFile}-wal`, `${sqliteFile}-shm`];
const report = {
  drill: 'T25',
  date: new Date().toISOString(),
  source: sourceLocal ? 'local-rehearsal' : liveName,
};

function cleanup() {
  if (keepPlain) return;
  // The restored SQLite copy must be closed first, or Windows refuses to delete it (EPERM).
  try {
    db?.close();
  } catch {
    // already closed
  }
  for (const f of plainFiles) {
    try {
      rmSync(f, { force: true });
    } catch {
      console.error(`restore-drill: could not delete ${f} — it holds real chats; delete it by hand.`);
    }
  }
}
process.on('exit', cleanup);

function remoteFingerprint(columnsByTable, extra, cfg) {
  const batches = fingerprintBatches(columnsByTable);
  const results = batches.map((b) =>
    wrangler(['d1', 'execute', ...extra, '--json', '--command', b.sql], { cfg, json: true }),
  );
  return readFingerprintBatches(columnsByTable, batches, results);
}

let restored;
let live;
let diffs = [];
let db;
for (let attempt = 1; attempt <= 2; attempt += 1) {
  // 1. Export (read-only on the live database).
  rmSync(exportFile, { force: true });
  wrangler(['d1', 'export', 'DB', ...where, '--output', exportFile, '--skip-confirmation']);
  const plain = readFileSync(exportFile);
  report.export_bytes = plain.length;
  report.export_sha256 = sha256(plain);
  log(`attempt ${attempt}: exported ${plain.length} bytes (SHA-256 ${report.export_sha256.slice(0, 16)}…)`);

  // 2-3. Encrypt, then decrypt the file on disk and compare hashes.
  rmSync(encFile, { force: true });
  writeFileSync(encFile, encryptBackup(plain, passphrase), { flag: 'wx' });
  const opened = decryptBackup(readFileSync(encFile), passphrase);
  if (sha256(opened) !== report.export_sha256) fail('decrypted backup differs from the export.');
  report.encrypted_file = encFile.split(/[\\/]/).pop();
  report.encrypted_bytes = statSync(encFile).size;
  rmSync(plainFile, { force: true });
  writeFileSync(plainFile, opened);
  log(`encrypted → ${report.encrypted_file} (${report.encrypted_bytes} bytes); decrypted copy matches`);

  // 4. Restore into a NEW SQLite file.
  db?.close();
  for (const f of [sqliteFile, `${sqliteFile}-wal`, `${sqliteFile}-shm`]) rmSync(f, { force: true });
  const r = await restoreToSqlite(opened.toString('utf8'), sqliteFile);
  db = r.db;
  report.fk_violations = r.fkViolations;
  restored = fingerprintSqlite(db);

  // 5. Live fingerprint with the restored column lists, right after the export.
  const columnsByTable = {};
  for (const t of Object.keys(restored.tables)) columnsByTable[t] = columnsOf(db, t);
  // Tables live has but the restore lacks are caught by the schema comparison.
  live = remoteFingerprint(columnsByTable, ['DB', ...where]);
  live.schema = live.schema.filter((s) => !SKIP_TABLE.test(s.name));
  diffs = compareFingerprints(live, restored, ['live', 'restored']);
  if (diffs.length === 0) break;
  if (attempt === 1)
    log(`attempt 1 differs in ${diffs.length} place(s); the app may have been in use — retrying once`);
}
report.restored = summarize(restored);
report.local_restore = { matches_live: diffs.length === 0, differences: diffs.slice(0, 50) };
log(
  `local restore: ${report.restored.tables} tables, ${report.restored.rows} rows, ` +
    `${report.restored.text_chars} text characters, ${report.restored.bengali_cells} Bengali cells; ` +
    `FK violations ${report.fk_violations}; ${diffs.length === 0 ? 'MATCHES live' : `${diffs.length} DIFFERENCE(S)`}`,
);

// 6. Optional second restore target: a separate D1 database.
const columnsByTable = {};
for (const t of Object.keys(restored.tables)) columnsByTable[t] = columnsOf(db, t);
if (drillDb || drillLocal) {
  let cfg = config;
  let target;
  if (drillDb) {
    if (drillDb === liveName) fail('--drill-db is the live database name.');
    const list = wrangler(['d1', 'list', '--json'], { json: true });
    const found = (Array.isArray(list) ? list : []).find((d) => d.name === drillDb);
    if (!found)
      fail(`D1 database "${drillDb}" not found. Create it first: npx.cmd wrangler d1 create ${drillDb}`);
    if (found.uuid === liveId) fail('--drill-db resolves to the live database.');
    cfg = join(out, 'wrangler.drill.json');
    writeFileSync(
      cfg,
      JSON.stringify(
        {
          name: 'rar-ai-restore-drill',
          compatibility_date: '2026-10-23',
          ...(accountId ? { account_id: accountId } : {}),
          d1_databases: [{ binding: 'DRILL', database_name: drillDb, database_id: found.uuid }],
        },
        null,
        2,
      ),
    );
    target = [drillDb, '--remote'];
  } else {
    target = ['DB', '--local', '--persist-to', resolve(drillLocal)];
  }
  const tableCount = wrangler(
    [
      'd1',
      'execute',
      ...target,
      '--json',
      '--command',
      "SELECT count(*) AS n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\'",
    ],
    { cfg, json: true },
  )[0].results[0].n;
  if (tableCount !== 0)
    fail(`the drill database is not empty (${tableCount} tables). Delete and recreate it.`);
  log(`restoring into separate ${drillDb ? `D1 ${drillDb}` : `local D1 (${drillLocal})`}…`);
  // A raw export can hold statements over D1's 100 KB limit; import the rebuilt, split SQL.
  const d1 = d1ImportSql(db);
  writeFileSync(d1File, d1.sql);
  report.d1_import = {
    statements: d1.statements,
    split_rows: d1.splitRows,
    longest_statement_bytes: d1.longestStatementBytes,
  };
  log(
    `D1 import SQL: ${d1.statements} statements, ${d1.splitRows} long row(s) split, longest ${d1.longestStatementBytes} bytes`,
  );
  wrangler(['d1', 'execute', ...target, '--file', d1File, '--yes'], { cfg });
  const drill = remoteFingerprint(columnsByTable, target, cfg);
  drill.schema = drill.schema.filter((s) => !SKIP_TABLE.test(s.name));
  const d1diffs = compareFingerprints(restored, drill, ['restored', 'drill-d1']);
  const d1live = compareFingerprints(live, drill, ['live', 'drill-d1']);
  report.d1_restore = {
    target: drillDb ?? 'local-rehearsal',
    matches_local_restore: d1diffs.length === 0,
    matches_live: d1live.length === 0,
    differences: [...d1diffs, ...d1live].slice(0, 50),
  };
  log(`separate D1 restore: ${d1diffs.length === 0 && d1live.length === 0 ? 'MATCHES' : 'DIFFERS'}`);
  if (drillDb) {
    rmSync(cfg, { force: true });
    log(
      `the drill D1 now holds a copy of real chats. After reading the report delete it: npx.cmd wrangler d1 delete ${drillDb}`,
    );
  }
}

// 7. Schema compatibility with this repository (rollback window).
const repoMigrations = readdirSync(join(root, 'migrations'))
  .filter((f) => /^\d{4}_.+\.sql$/.test(f))
  .sort();
const dbMigrations = appliedMigrations(db);
report.migrations = compareMigrations(dbMigrations, repoMigrations);
log(
  `migrations: ${dbMigrations.length} applied (last ${report.migrations.last_applied}); repository ${repoMigrations.length}; ` +
    (report.migrations.matches_repository
      ? 'same'
      : report.migrations.compatible
        ? `pending (not yet applied, expected before a deploy): ${report.migrations.pending.join(', ')}`
        : 'DIFFERENT — the live database has migrations this repository does not have in the same order'),
);
db.close();

// 7b. Rollback point (live drill only; read-only): the Worker version before the current one.
if (!sourceLocal) {
  const deployments = wrangler(['deployments', 'list', '--json'], { json: true, optional: true });
  const list = (Array.isArray(deployments) ? deployments : [])
    .map((d) => ({
      created_on: String(d?.created_on ?? ''),
      version_id: String(d?.versions?.[0]?.version_id ?? ''),
    }))
    .filter((d) => d.version_id)
    .sort((a, b) => b.created_on.localeCompare(a.created_on));
  report.rollback = {
    current_version: list[0]?.version_id ?? null,
    previous_version: list[1]?.version_id ?? null,
    previous_deployed_on: list[1]?.created_on ?? null,
  };
  log(
    list[1]
      ? `rollback point: previous version ${list[1].version_id} (${list[1].created_on}); ` +
          `code rollback (only if that version was built with the same migrations, docs/RUNBOOK.md): ` +
          `npx.cmd wrangler rollback ${list[1].version_id} --config ${config}`
      : 'rollback point: could not read deployments; run npx.cmd wrangler deployments list',
  );
}

// 8. Report.
report.duration_seconds = Math.round((Date.now() - started) / 1000);
report.ok =
  report.local_restore.matches_live &&
  report.fk_violations === 0 &&
  report.migrations.compatible &&
  (!report.d1_restore || (report.d1_restore.matches_local_restore && report.d1_restore.matches_live));
writeFileSync(join(out, 'restore-drill-report.json'), `${JSON.stringify(report, null, 2)}\n`);
log(`report → ${join(out, 'restore-drill-report.json')} (numbers only; safe to share)`);
log(
  report.ok
    ? `OK — backup restored with identical counts and text (${report.duration_seconds}s). Keep ${report.encrypted_file} and the passphrase apart.`
    : 'FAILED — see the differences in the report.',
);
process.exitCode = report.ok ? 0 : 1;
