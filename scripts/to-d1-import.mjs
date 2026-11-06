#!/usr/bin/env node
// Converts a D1 export (plain SQL, e.g. after `backup:crypt decrypt`) into SQL that D1 can
// import: no statement over 100 KB (long text rows are split into INSERT + UPDATE parts).
// Used when restoring a backup into a new D1 (docs/RUNBOOK.md §4B). Prints counts only.
//   node scripts/to-d1-import.mjs <export.sql> <d1-import.sql>
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { d1ImportSql, restoreToSqlite } from './lib/restore-drill.mjs';

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error('usage: node scripts/to-d1-import.mjs <export.sql> <d1-import.sql>');
  process.exit(1);
}
if (existsSync(output)) {
  console.error(`to-d1-import: ${output} already exists; choose another name.`);
  process.exit(1);
}
try {
  const { db, fkViolations } = await restoreToSqlite(readFileSync(input, 'utf8'), ':memory:');
  const r = d1ImportSql(db);
  db.close();
  writeFileSync(output, r.sql, { flag: 'wx' });
  console.log(
    `to-d1-import: ${r.statements} statements, ${r.splitRows} long row(s) split, longest ${r.longestStatementBytes} bytes; ` +
      `foreign-key problems in the export: ${fkViolations}`,
  );
} catch (err) {
  console.error(`to-d1-import: ${err instanceof Error ? err.message : 'failed'}`);
  process.exit(1);
}
