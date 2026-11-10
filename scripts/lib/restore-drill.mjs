// Restore-drill helpers (T25). Pure functions plus a node:sqlite restore; no network.
import { createHash } from 'node:crypto';

// A fingerprint is content-free: per table the row count and, per column, NULL count,
// UTF-8 byte total, character total, rows containing Bengali letters and an integer
// checksum. Two databases with equal fingerprints have the same rows and the same text
// lengths in every column, so mojibake, truncation or lost rows show up as a mismatch.

/** Tables that belong to the platform, not to RAR-AI data. */
export const SKIP_TABLE = /^(?:_cf_|sqlite_)/;

export const SCHEMA_SQL =
  "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE type IN ('table', 'index') " +
  "AND name NOT LIKE '\\_cf\\_%' ESCAPE '\\' AND name NOT LIKE 'sqlite\\_%' ESCAPE '\\' ORDER BY type, name";

const BENGALI_GLOB = "'*[' || char(2432) || '-' || char(2559) || ']*'"; // U+0980..U+09FF, ASCII-only SQL
const MOD = 1000003;

const quoteIdent = (name) => `"${String(name).replaceAll('"', '""')}"`;

/** Column list from `CREATE TABLE` statements parsed by SQLite itself (node:sqlite). */
export function columnsOf(db, table) {
  return db
    .prepare(`SELECT name, type FROM pragma_table_info(?) ORDER BY cid`)
    .all(table)
    .map((r) => ({ name: String(r.name), type: String(r.type ?? '').toUpperCase() }));
}

/** One aggregate SELECT per table; aliases are positional so any column name is safe. */
export function fingerprintSql(table, columns) {
  const parts = ['count(*) AS n'];
  columns.forEach((col, i) => {
    const c = quoteIdent(col.name);
    parts.push(`sum(${c} IS NULL) AS z${i}`, `sum(length(CAST(${c} AS BLOB))) AS b${i}`);
    if (col.type.includes('INT')) parts.push(`sum(${c} % ${MOD}) AS m${i}`);
    else if (!col.type.includes('BLOB')) {
      parts.push(`sum(length(${c})) AS l${i}`, `sum(${c} GLOB ${BENGALI_GLOB}) AS g${i}`);
    }
  });
  return `SELECT ${parts.join(', ')} FROM ${quoteIdent(table)}`;
}

const num = (v) => (v === null || v === undefined ? 0 : Number(v));

/** Turns one aggregate row into {rows, columns: {name: {nulls, bytes, chars?, bengali_rows?, int_sum?}}}. */
export function readFingerprintRow(columns, row) {
  const out = { rows: num(row.n), columns: {} };
  columns.forEach((col, i) => {
    const entry = { nulls: num(row[`z${i}`]), bytes: num(row[`b${i}`]) };
    if (`m${i}` in row) entry.int_sum = num(row[`m${i}`]);
    if (`l${i}` in row) {
      entry.chars = num(row[`l${i}`]);
      entry.bengali_rows = num(row[`g${i}`]);
    }
    out.columns[col.name] = entry;
  });
  return out;
}

/** Lists every difference between two fingerprints (and schemas), as short lines. */
export function compareFingerprints(expected, actual, labels = ['live', 'restored']) {
  const diffs = [];
  const [a, b] = labels;
  const tables = new Set([...Object.keys(expected.tables), ...Object.keys(actual.tables)]);
  for (const t of [...tables].sort()) {
    const x = expected.tables[t];
    const y = actual.tables[t];
    if (!x || !y) {
      diffs.push(`${t}: table missing in ${x ? b : a}`);
      continue;
    }
    if (x.rows !== y.rows) diffs.push(`${t}: rows ${a} ${x.rows} vs ${b} ${y.rows}`);
    if (x.sha256 !== y.sha256) diffs.push(`${t}: content hash differs`);
    for (const [c, xs] of Object.entries(x.columns)) {
      const ys = y.columns[c];
      if (!ys) {
        diffs.push(`${t}.${c}: column missing in ${b}`);
        continue;
      }
      for (const k of Object.keys(xs)) {
        if (xs[k] !== ys[k]) diffs.push(`${t}.${c}: ${k} ${a} ${xs[k]} vs ${b} ${ys[k]}`);
      }
    }
  }
  const sa = new Map((expected.schema ?? []).map((s) => [`${s.type}:${s.name}`, s.sql ?? null]));
  const sb = new Map((actual.schema ?? []).map((s) => [`${s.type}:${s.name}`, s.sql ?? null]));
  for (const key of new Set([...sa.keys(), ...sb.keys()])) {
    if (!sa.has(key) || !sb.has(key)) diffs.push(`schema ${key}: missing in ${sa.has(key) ? b : a}`);
    else if (sa.get(key) !== sb.get(key)) diffs.push(`schema ${key}: definition differs`);
  }
  return diffs;
}

/** Totals for the report: all rows and all Bengali-containing text cells. */
export function summarize(fp) {
  let rows = 0;
  let bengaliCells = 0;
  let textChars = 0;
  for (const t of Object.values(fp.tables)) {
    rows += t.rows;
    for (const c of Object.values(t.columns)) {
      bengaliCells += c.bengali_rows ?? 0;
      textChars += c.chars ?? 0;
    }
  }
  return { tables: Object.keys(fp.tables).length, rows, text_chars: textChars, bengali_cells: bengaliCells };
}

/**
 * Restores a D1 export (SQL text) into a NEW SQLite file with node:sqlite and returns
 * {db, fkViolations}. Foreign keys are off during the load (the export inserts tables in
 * schema order, children may precede parents) and checked afterwards.
 */
export async function restoreToSqlite(sqlText, file) {
  let DatabaseSync;
  try {
    ({ DatabaseSync } = await import('node:sqlite'));
  } catch {
    throw new Error('node:sqlite is not available; use Node.js 22.13 or newer (the project needs 22.22+)');
  }
  const db = new DatabaseSync(file, { enableForeignKeyConstraints: false });
  db.exec(sqlText);
  const fkViolations = db.prepare('PRAGMA foreign_key_check').all().length;
  return { db, fkViolations };
}

/** Fingerprint of a node:sqlite database, using its own schema for the column lists. */
export function fingerprintSqlite(db) {
  const schema = db
    .prepare(SCHEMA_SQL)
    .all()
    .map((r) => ({ ...r }));
  const tables = {};
  for (const s of schema) {
    if (s.type !== 'table' || SKIP_TABLE.test(s.name)) continue;
    const cols = columnsOf(db, s.name);
    tables[s.name] = {
      ...readFingerprintRow(cols, db.prepare(fingerprintSql(s.name, cols)).get()),
      sha256: hashRows(db.prepare(rowsSql(s.name, cols)).all()),
    };
  }
  return { schema, tables };
}

/**
 * Content hash input: every row as SQLite's own quote() literals (text escaped, blobs as
 * X'..', NULL as NULL), rows sorted, so the order rows were inserted in does not matter.
 */
export function rowsSql(table, columns) {
  const expr = columns.map((c) => `quote(${quoteIdent(c.name)})`).join(" || ',' || ");
  return `SELECT ${expr || "''"} AS r FROM ${quoteIdent(table)} ORDER BY 1`;
}

export function hashRows(rows) {
  const h = createHash('sha256');
  rows.forEach((row, i) => {
    if (i > 0) h.update('\n');
    h.update(String(row.r ?? ''), 'utf8');
  });
  return h.digest('hex');
}

/**
 * Splits the schema query plus two statements per table into batches whose SQL stays
 * under maxChars (Windows limits a command line to 32,767 characters).
 */
// D1 refuses a result set with more than 100 columns ("too many columns in result set"). The
// aggregate SELECT returns up to four columns per table column, so wide tables (tasks has 30+
// columns) are fingerprinted in chunks of AGG_COLUMN_CHUNK columns and merged on read.
export const AGG_COLUMN_CHUNK = 20;

export function fingerprintBatches(columnsByTable, maxChars = 6000) {
  const items = [{ kind: 'schema', sql: SCHEMA_SQL }];
  for (const t of Object.keys(columnsByTable).sort()) {
    const cols = columnsByTable[t];
    for (let start = 0; start < Math.max(cols.length, 1); start += AGG_COLUMN_CHUNK) {
      const chunk = cols.slice(start, start + AGG_COLUMN_CHUNK);
      items.push({ kind: 'agg', table: t, columns: chunk, sql: fingerprintSql(t, chunk) });
    }
    items.push({ kind: 'rows', table: t, sql: rowsSql(t, cols) });
  }
  const batches = [];
  let current = [];
  let size = 0;
  for (const item of items) {
    if (current.length > 0 && size + item.sql.length + 2 > maxChars) {
      batches.push(current);
      current = [];
      size = 0;
    }
    current.push(item);
    size += item.sql.length + 2;
  }
  if (current.length > 0) batches.push(current);
  return batches.map((b) => ({ items: b, sql: b.map((i) => i.sql).join(';\n') }));
}

/** Combines `wrangler d1 execute --json` results of every batch into one fingerprint. */
export function readFingerprintBatches(columnsByTable, batches, resultsPerBatch) {
  const fp = { schema: [], tables: {} };
  batches.forEach((batch, bi) => {
    const results = resultsPerBatch[bi];
    if (!Array.isArray(results) || results.length !== batch.items.length) {
      throw new Error(`batch ${bi + 1}: expected ${batch.items.length} result sets`);
    }
    batch.items.forEach((item, i) => {
      const rows = results[i].results ?? [];
      if (item.kind === 'schema') fp.schema = rows;
      else if (item.kind === 'agg') {
        const part = readFingerprintRow(item.columns ?? columnsByTable[item.table], rows[0] ?? {});
        const prev = fp.tables[item.table] ?? {};
        fp.tables[item.table] = {
          ...prev,
          rows: part.rows,
          columns: { ...(prev.columns ?? {}), ...part.columns },
        };
      } else {
        fp.tables[item.table] = { ...(fp.tables[item.table] ?? {}), sha256: hashRows(rows) };
      }
    });
  });
  return fp;
}

// D1 refuses any SQL statement over 100,000 bytes (SQLITE_TOOBIG), and `wrangler d1 export`
// writes each row as one INSERT with literal values. A turn with 12,000 + 32,000 Bengali
// characters is ~132 KB, so a raw export cannot always be imported back into D1. d1ImportSql()
// rebuilds the import from a restored SQLite copy: rows that fit stay one INSERT; longer text
// values are inserted with their first part and completed by UPDATE ... || '<part>' statements,
// each under the limit. Derived columns kept equal by a CHECK (turn_attachments.chars =
// length(text)) are advanced together with the text so every intermediate row is valid.
export const D1_STATEMENT_LIMIT = 100000;
const DERIVED_LENGTH = { turn_attachments: { text: 'chars' } };
const sqlText = (s) => `'${s.replaceAll("'", "''")}'`;
const bytes = (s) => Buffer.byteLength(s, 'utf8');

function chunkText(value, maxBytes) {
  const chunks = [];
  let current = '';
  let size = 2; // the two quotes
  for (const ch of value) {
    const add = bytes(ch) * (ch === "'" ? 2 : 1);
    if (size + add > maxBytes && current) {
      chunks.push(current);
      current = '';
      size = 2;
    }
    current += ch;
    size += add;
  }
  chunks.push(current);
  return chunks;
}

/** Returns {sql, statements, splitRows}; throws if a row cannot be made to fit. */
export function d1ImportSql(db, { maxStatementBytes = 90000, chunkBytes = 30000 } = {}) {
  const out = ['PRAGMA defer_foreign_keys=TRUE;'];
  let splitRows = 0;
  const objects = db
    .prepare('SELECT type, name, sql FROM sqlite_master WHERE sql IS NOT NULL ORDER BY rowid')
    .all()
    .filter((o) => !SKIP_TABLE.test(o.name));
  const tables = objects.filter((o) => o.type === 'table');
  for (const t of tables) {
    out.push(
      `${String(t.sql).replace(/^CREATE TABLE\s+(?!IF NOT EXISTS)/i, 'CREATE TABLE IF NOT EXISTS ')};`,
    );
    const cols = db.prepare('SELECT name, type, pk FROM pragma_table_info(?) ORDER BY cid').all(t.name);
    const pk = cols.filter((c) => Number(c.pk) > 0).sort((a, b) => Number(a.pk) - Number(b.pk));
    if (pk.length === 0) throw new Error(`${t.name}: no primary key; cannot split long rows safely`);
    const select = cols.map(
      (c, i) => `quote(${quoteIdent(c.name)}) AS q${i}, ${quoteIdent(c.name)} AS v${i}`,
    );
    const colList = cols.map((c) => quoteIdent(c.name)).join(',');
    for (const row of db
      .prepare(`SELECT ${select.join(', ')} FROM ${quoteIdent(t.name)} ORDER BY rowid`)
      .all()) {
      const q = cols.map((_, i) => String(row[`q${i}`]));
      const insert = (values) =>
        `INSERT INTO ${quoteIdent(t.name)} (${colList}) VALUES(${values.join(',')});`;
      const whole = insert(q);
      if (bytes(whole) <= maxStatementBytes) {
        out.push(whole);
        continue;
      }
      splitRows += 1;
      const where = pk.map((c) => `${quoteIdent(c.name)} = ${q[cols.indexOf(c)]}`).join(' AND ');
      const values = [...q];
      const updates = [];
      const long = cols
        .map((c, i) => ({ c, i }))
        .filter(({ i }) => typeof row[`v${i}`] === 'string' && bytes(q[i]) > chunkBytes)
        .sort((a, b) => bytes(q[b.i]) - bytes(q[a.i]));
      for (const { c, i } of long) {
        const parts = chunkText(String(row[`v${i}`]), chunkBytes);
        values[i] = sqlText(parts[0]);
        const derived = DERIVED_LENGTH[t.name]?.[c.name];
        const di = derived ? cols.findIndex((x) => x.name === derived) : -1;
        if (di >= 0) values[di] = String([...parts[0]].length);
        for (const part of parts.slice(1)) {
          const set = [`${quoteIdent(c.name)} = ${quoteIdent(c.name)} || ${sqlText(part)}`];
          if (di >= 0) set.push(`${quoteIdent(derived)} = ${quoteIdent(derived)} + ${[...part].length}`);
          updates.push(`UPDATE ${quoteIdent(t.name)} SET ${set.join(', ')} WHERE ${where};`);
        }
        if (bytes(insert(values)) <= maxStatementBytes) break;
      }
      const first = insert(values);
      if (bytes(first) > maxStatementBytes)
        throw new Error(`${t.name}: a row stays over the D1 statement limit`);
      out.push(first, ...updates);
    }
  }
  for (const o of objects.filter((x) => x.type !== 'table')) {
    out.push(
      `${String(o.sql).replace(/^CREATE (UNIQUE )?INDEX\s+(?!IF NOT EXISTS)/i, 'CREATE $1INDEX IF NOT EXISTS ')};`,
    );
  }
  const longest = Math.max(...out.map(bytes));
  if (longest > D1_STATEMENT_LIMIT) throw new Error('internal: a statement exceeds the D1 limit');
  return { sql: `${out.join('\n')}\n`, statements: out.length, splitRows, longestStatementBytes: longest };
}

/** Migration names recorded in the restored database, in order. */
export function appliedMigrations(db) {
  try {
    return db
      .prepare('SELECT name FROM d1_migrations ORDER BY id')
      .all()
      .map((r) => String(r.name));
  } catch {
    return [];
  }
}

/**
 * Applied migrations against this repository. A drill runs BEFORE a release
 * with new migrations, so the repository may be ahead: that is fine when the
 * database's list is exactly the start of the repository's list (the rest are
 * pending and listed). Anything else — an unknown, missing-in-between or
 * reordered migration, or a database ahead of the repository — fails.
 */
export function compareMigrations(applied, repository) {
  const prefix = applied.length <= repository.length && applied.every((name, i) => repository[i] === name);
  const pending = prefix ? repository.slice(applied.length) : [];
  return {
    applied: applied.length,
    repository: repository.length,
    last_applied: applied.at(-1) ?? null,
    matches_repository: prefix && pending.length === 0,
    pending,
    compatible: prefix,
  };
}
