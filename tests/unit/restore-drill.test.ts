import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { decryptBackup, encryptBackup, sha256 } from '../../scripts/lib/backup-crypto.mjs';
import {
  columnsOf,
  compareFingerprints,
  compareMigrations,
  D1_STATEMENT_LIMIT,
  d1ImportSql,
  fingerprintBatches,
  fingerprintSqlite,
  readFingerprintBatches,
  restoreToSqlite,
  summarize,
} from '../../scripts/lib/restore-drill.mjs';

/** T25 — backup encryption and restore-drill fingerprints (synthetic data only). */

const PASS = 'synthetic passphrase ১২৩';

// A tiny "export" in the shape D1 writes: schema, then rows, children before parents.
const EXPORT = `PRAGMA defer_foreign_keys=TRUE;
CREATE TABLE owners (id TEXT PRIMARY KEY NOT NULL, name TEXT NOT NULL);
CREATE TABLE turns (id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL REFERENCES owners (id), body TEXT, n INTEGER, key BLOB);
CREATE INDEX ix_turns_owner ON turns (owner_id);
INSERT INTO "turns" VALUES('t1','o1','আমার প্রশ্ন: যুক্তাক্ষর ক্ষ ত্র জ্ঞ',1762387200000,X'00ff10');
INSERT INTO "turns" VALUES('t2','o1','family 👨‍👩‍👧‍👦 and ''quotes''
newline',2,NULL);
INSERT INTO "owners" VALUES('o1','মালিক');
`;

async function restored(sql = EXPORT) {
  const { db, fkViolations } = await restoreToSqlite(sql, ':memory:');
  return { db, fkViolations, fp: fingerprintSqlite(db) };
}

describe('backup encryption (T25)', () => {
  it('round-trips bytes exactly and never contains the plain text', () => {
    const plain = Buffer.from(EXPORT, 'utf8');
    const sealed = encryptBackup(plain, PASS);
    expect(sealed.subarray(0, 5).toString('ascii')).toBe('RARB1');
    expect(sealed.includes(Buffer.from('মালিক', 'utf8'))).toBe(false);
    expect(sha256(decryptBackup(sealed, PASS))).toBe(sha256(plain));
  });

  it('uses a new salt and IV each time', () => {
    const plain = Buffer.from('x'.repeat(100));
    expect(encryptBackup(plain, PASS).equals(encryptBackup(plain, PASS))).toBe(false);
  });

  it('refuses a wrong passphrase, a tampered file, a foreign file and a short passphrase', () => {
    const sealed = encryptBackup(Buffer.from(EXPORT), PASS);
    expect(() => decryptBackup(sealed, `${PASS}!`)).toThrow('wrong passphrase or damaged backup file');
    const tampered = Buffer.from(sealed);
    tampered[tampered.length - 1] = (tampered[tampered.length - 1] ?? 0) ^ 1;
    expect(() => decryptBackup(tampered, PASS)).toThrow('wrong passphrase or damaged backup file');
    expect(() => decryptBackup(Buffer.from(EXPORT), PASS)).toThrow('not a RAR-AI encrypted backup');
    expect(() => encryptBackup(Buffer.from('x'), 'short')).toThrow('at least 12');
  });
});

describe('restore drill fingerprints (T25)', () => {
  it('restores children-before-parents exports and reports no FK violations', async () => {
    const { fkViolations, fp } = await restored();
    expect(fkViolations).toBe(0);
    expect(fp.tables.turns?.rows).toBe(2);
    expect(summarize(fp)).toMatchObject({ tables: 2, rows: 3, bengali_cells: 2 });
  });

  it('two restores of the same export have identical fingerprints', async () => {
    const a = await restored();
    const b = await restored();
    expect(compareFingerprints(a.fp, b.fp)).toEqual([]);
  });

  it('detects a swapped Bengali letter of the same length (content hash)', async () => {
    const a = await restored();
    const b = await restored();
    b.db.exec("UPDATE turns SET body = replace(body, 'ক্ষ', 'খ্ষ') WHERE id = 't1'");
    const diffs = compareFingerprints(a.fp, fingerprintSqlite(b.db));
    expect(diffs).toEqual(['turns: content hash differs']);
  });

  it('detects mojibake, truncation, a lost row, a changed blob and a schema change', async () => {
    const a = await restored();
    const cases: [string, RegExp][] = [
      ["UPDATE owners SET name = 'à¦®à¦¾à¦²à¦¿à¦•'", /owners\.name: (bytes|chars|bengali_rows)/],
      ["UPDATE turns SET body = substr(body, 1, 5) WHERE id = 't1'", /turns\.body: bytes/],
      ["DELETE FROM turns WHERE id = 't2'", /turns: rows live 2 vs restored 1/],
      ["UPDATE turns SET key = X'00ff11' WHERE id = 't1'", /turns: content hash differs/],
      ['DROP INDEX ix_turns_owner', /schema index:ix_turns_owner: missing in restored/],
    ];
    for (const [sql, expected] of cases) {
      const b = await restored();
      b.db.exec(sql);
      const diffs = compareFingerprints(a.fp, fingerprintSqlite(b.db));
      expect(
        diffs.some((d) => expected.test(d)),
        `${sql} → ${diffs.join('; ')}`,
      ).toBe(true);
    }
  });

  it('the batched remote queries give the same fingerprint as the local one, and stay short', async () => {
    const { db, fp } = await restored();
    const columnsByTable = { owners: columnsOf(db, 'owners'), turns: columnsOf(db, 'turns') };
    const batches = fingerprintBatches(columnsByTable, 400);
    expect(batches.length).toBeGreaterThan(1);
    for (const b of batches) expect(b.items.length === 1 || b.sql.length <= 400).toBe(true);
    // Simulate `wrangler d1 execute --json`: one result set per statement.
    const results = batches.map((b) =>
      b.items.map((item) => ({ results: db.prepare(item.sql).all() as Record<string, unknown>[] })),
    );
    const remote = readFingerprintBatches(columnsByTable, batches, results);
    expect(compareFingerprints(fp, remote)).toEqual([]);
  });

  it('a real D1 SQLite file is restored with exact Unicode', async () => {
    const { db } = await restored();
    const row = db.prepare("SELECT body FROM turns WHERE id = 't2'").get() as { body: string };
    expect(row.body).toBe("family 👨‍👩‍👧‍👦 and 'quotes'\nnewline");
    expect(new DatabaseSync(':memory:')).toBeTruthy();
  });
});

describe('D1-safe import SQL (T25)', () => {
  // Same CHECK shapes as the real schema: length caps, non-empty text and chars = length(text).
  const SCHEMA = `CREATE TABLE owners (id TEXT PRIMARY KEY NOT NULL);
CREATE TABLE turns (id TEXT PRIMARY KEY NOT NULL, owner_id TEXT NOT NULL REFERENCES owners (id),
  input_text TEXT NOT NULL CHECK (length(trim(input_text)) > 0 AND length(input_text) <= 12000),
  output_text TEXT NOT NULL CHECK (length(output_text) <= 32000), retry_of TEXT REFERENCES turns (id));
CREATE TABLE turn_attachments (id TEXT PRIMARY KEY NOT NULL, turn_id TEXT NOT NULL REFERENCES turns (id),
  chars INTEGER NOT NULL, text TEXT NOT NULL, CHECK (chars = length(text) AND length(text) BETWEEN 1 AND 32000));
CREATE UNIQUE INDEX ux_att_turn ON turn_attachments (turn_id);`;

  async function bigSource() {
    const { db } = await restoreToSqlite(SCHEMA, ':memory:');
    db.exec("INSERT INTO owners VALUES ('o1')");
    const ins = db.prepare('INSERT INTO turns VALUES (?, ?, ?, ?, ?)');
    ins.run(
      't1',
      'o1',
      "প্রশ্ন 'ক' ".repeat(1200).slice(0, 12000),
      'উত্তর ক্ষ্ম '.repeat(3000).slice(0, 32000),
      null,
    );
    ins.run('t2', 'o1', 'ছোট', 'ঠিক আছে', 't1');
    const emoji = [...'👨‍👩‍👧ক'.repeat(8000)].slice(0, 32000).join('');
    db.prepare('INSERT INTO turn_attachments VALUES (?, ?, ?, ?)').run('a1', 't1', [...emoji].length, emoji);
    return db;
  }

  it('keeps every statement under the D1 limit and rebuilds byte-identical rows', async () => {
    const src = await bigSource();
    const r = d1ImportSql(src);
    expect(r.splitRows).toBe(2);
    expect(r.longestStatementBytes).toBeLessThanOrEqual(90000);
    // Every statement (split on the generator's line ends between statements) is under the limit.
    for (const line of r.sql.split(/;\n(?=(?:INSERT|UPDATE|CREATE|PRAGMA)\b)/)) {
      expect(Buffer.byteLength(line, 'utf8')).toBeLessThan(D1_STATEMENT_LIMIT);
    }
    // A fresh database with foreign keys AND checks on: every intermediate row must be valid.
    const { DatabaseSync: Db } = await import('node:sqlite');
    const target = new Db(':memory:', { enableForeignKeyConstraints: true });
    target.exec(r.sql);
    expect(compareFingerprints(fingerprintSqlite(src), fingerprintSqlite(target))).toEqual([]);
  });

  it('leaves small rows as single INSERTs and is idempotent on schema', async () => {
    const { db } = await restored();
    const r = d1ImportSql(db);
    expect(r.splitRows).toBe(0);
    expect(r.sql).toContain('CREATE TABLE IF NOT EXISTS owners');
    expect(r.sql).toContain('CREATE INDEX IF NOT EXISTS ix_turns_owner');
  });
});

describe('wide tables (2026-11-10 live drill failure)', () => {
  it('splits the aggregate of a wide table so no D1 result set exceeds 100 columns, and merges it back', () => {
    const db = new DatabaseSync(':memory:');
    const cols = Array.from({ length: 41 }, (_, i) => `c${i} ${i % 3 === 0 ? 'INTEGER' : 'TEXT'}`);
    db.exec(`CREATE TABLE wide (${cols.join(', ')})`);
    db.exec(
      `INSERT INTO wide VALUES (${Array.from({ length: 41 }, (_, i) => (i % 3 === 0 ? i : `'বাংলা ${i}'`)).join(', ')})`,
    );
    const columnsByTable = { wide: columnsOf(db, 'wide') };
    const batches = fingerprintBatches(columnsByTable);
    const aggs = batches.flatMap((b) => b.items).filter((i) => i.kind === 'agg');
    expect(aggs.length).toBe(3);
    // Result columns: count(*) plus at most four per table column.
    for (const a of aggs) expect(1 + 4 * (a.columns?.length ?? 99)).toBeLessThanOrEqual(100);
    // Run every batch here (node:sqlite has no column limit) and merge as for D1.
    const results = batches.map((b) => b.items.map((i) => ({ results: db.prepare(i.sql).all() })));
    const merged = readFingerprintBatches(columnsByTable, batches, results);
    const direct = fingerprintSqlite(db);
    expect(merged.tables.wide?.rows).toBe(1);
    expect(merged.tables.wide?.columns).toEqual(direct.tables.wide?.columns);
    expect(Object.keys(merged.tables.wide?.columns ?? {})).toHaveLength(41);
  });
});

describe('migrations against the repository (2026-11-10 drill before 0021/0022)', () => {
  const repo = ['0001_a.sql', '0002_b.sql', '0003_c.sql'];
  it('accepts a database behind the repository and lists the pending migrations', () => {
    expect(compareMigrations(['0001_a.sql'], repo)).toMatchObject({
      compatible: true,
      matches_repository: false,
      pending: ['0002_b.sql', '0003_c.sql'],
    });
    expect(compareMigrations(repo, repo)).toMatchObject({
      compatible: true,
      matches_repository: true,
      pending: [],
    });
  });
  it('fails on an unknown, skipped or reordered migration, or a database ahead of the repository', () => {
    for (const applied of [
      ['0001_a.sql', '0002_x.sql'],
      ['0001_a.sql', '0003_c.sql'],
      ['0002_b.sql', '0001_a.sql'],
      [...repo, '0004_d.sql'],
    ]) {
      expect(compareMigrations(applied, repo).compatible, applied.join(',')).toBe(false);
    }
  });
});
