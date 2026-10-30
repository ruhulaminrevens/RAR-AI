#!/usr/bin/env node
// Operator-only owner provisioning (docs/05_Schema.md: singleton owner, no public signup).
//
// Usage (after verifying the owner's Access `sub` from a real login, see T05):
//   node scripts/provision-owner.mjs --sub <access-sub>            # prints SQL only
//   node scripts/provision-owner.mjs --sub <access-sub> --local    # applies to local D1
//   node scripts/provision-owner.mjs --sub <access-sub> --remote   # applies to remote D1 (needs operator auth)
//
// The same value must be configured as the OWNER_SUB Worker variable. Nothing
// here is committed; the sub is an identifier, not a secret, but keep it private.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';

const args = process.argv.slice(2);
const subIndex = args.indexOf('--sub');
const sub = subIndex >= 0 ? args[subIndex + 1] : undefined;
const target = args.includes('--remote') ? '--remote' : args.includes('--local') ? '--local' : null;

// Access subjects are opaque IDs (UUID-like). Reject anything that could alter SQL.
if (!sub || !/^[A-Za-z0-9._:|@-]{1,200}$/.test(sub)) {
  console.error('A valid --sub value is required (letters, digits and . _ : | @ - only).');
  process.exit(1);
}

const id = randomUUID();
const now = Date.now();
// Values are validated above; quotes cannot appear. The INSERTs fail on the
// singleton/unique constraints if an owner already exists (no silent replace).
const sql = [
  `INSERT INTO owners (id, access_sub, created_at) VALUES ('${id}', '${sub}', ${now});`,
  `INSERT INTO settings (owner_id, updated_at) VALUES ('${id}', ${now});`,
].join(' ');

if (!target) {
  console.log(sql);
  process.exit(0);
}

execFileSync('npx', ['wrangler', 'd1', 'execute', 'DB', target, '--command', sql], { stdio: 'inherit' });
console.log(`Owner provisioned (${target.slice(2)}).`);
