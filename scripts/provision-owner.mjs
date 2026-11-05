#!/usr/bin/env node
// Operator-only owner provisioning (docs/05_Schema.md: exactly one owner, no public signup).
// Members are never provisioned here: the owner invites them in the app (ADR11).
//
// Usage (after verifying the owner's Access `sub` from a real login, see T05):
//   node scripts/provision-owner.mjs --sub <access-sub>            # prints SQL only
//   node scripts/provision-owner.mjs --sub <access-sub> --local    # applies to local D1
//   node scripts/provision-owner.mjs --sub <access-sub> --remote --config wrangler.staging.jsonc
//                                                                   # applies to remote staging D1 (needs wrangler login)
//
// The same value must be configured as the OWNER_SUB Worker variable. Nothing
// here is committed; the sub is an identifier, not a secret, but keep it private.
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const subIndex = args.indexOf('--sub');
const sub = subIndex >= 0 ? args[subIndex + 1] : undefined;
const target = args.includes('--remote') ? '--remote' : args.includes('--local') ? '--local' : null;
const configIndex = args.indexOf('--config');
const configPath = configIndex >= 0 ? args[configIndex + 1] : undefined;
if (configPath !== undefined && !/^[\w./-]+\.jsonc?$/.test(configPath)) {
  console.error('--config must be a wrangler .json/.jsonc file path.');
  process.exit(1);
}
if (target === '--remote' && !configPath) {
  console.error('--remote requires --config <file> so the real database is chosen explicitly.');
  process.exit(1);
}

// Access subjects are opaque IDs (UUID-like). Reject anything that could alter SQL.
if (!sub || !/^[A-Za-z0-9._:|@-]{1,200}$/.test(sub)) {
  console.error('A valid --sub value is required (letters, digits and . _ : | @ - only).');
  process.exit(1);
}

const id = randomUUID();
const now = Date.now();
// Values are validated above; quotes cannot appear. The INSERTs fail on the
// one-owner/unique constraints if an owner already exists (no silent replace).
// The owner's email is recorded from the verified Access JWT at first sign-in.
const sql = [
  `INSERT INTO owners (id, access_sub, role, created_at) VALUES ('${id}', '${sub}', 'owner', ${now});`,
  `INSERT INTO settings (owner_id, updated_at) VALUES ('${id}', ${now});`,
].join(' ');

if (!target) {
  console.log(sql);
  process.exit(0);
}

// Run the pinned local wrangler through Node itself: no shell, so the SQL argument
// is passed intact on Windows, macOS and Linux.
const wranglerBin = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));
const wranglerArgs = [wranglerBin, 'd1', 'execute', 'DB', target, '--command', sql];
if (configPath) wranglerArgs.push('--config', configPath);
execFileSync(process.execPath, wranglerArgs, { stdio: 'inherit' });
console.log(`Owner provisioned (${target.slice(2)}).`);
