#!/usr/bin/env node
// Guarded manual deploy (T24, docs/04_TRD.md "Deployment topology"). Since 2026-11-06 the
// Worker configured in wrangler.staging.jsonc is also the family's live environment, so
// every deploy reaches real people. This script runs on the operator's PC (no Cloudflare
// credential lives in CI or git) and stops before anything irreversible unless the
// operator confirms:
//
//   1. the working tree is clean, on main, and equal to origin/main, and GitHub CI passed on
//      exactly that commit (T130, fail closed: missing, pending, failed or unreadable checks stop);
//   2. the web build is rebuilt and the N03 bundle budget passes;
//   3. pending D1 migrations are listed; if there are any, the current Time Travel
//      bookmark is printed (rollback point) and the operator must type "deploy";
//   4. migrations are applied, then the Worker is deployed;
//   5. smoke check, fail closed (T129): the public hostname without an Access session must
//      answer /api/v1/me with a redirect to the configured Access team domain. Anything else
//      (API data, a page, 401/403, 404, 5xx, another redirect, timeout, DNS failure) ends with
//      exit code 1 and the words FAILED or UNVERIFIED; it is never reported as OK.
//
//   node scripts/safe-deploy.mjs --config wrangler.staging.jsonc              (npm run deploy:staging)
//   node scripts/safe-deploy.mjs --config wrangler.staging.jsonc --dry-run    (steps 1-2 and listing only)
//   node scripts/safe-deploy.mjs --config wrangler.staging.jsonc --smoke-only (step 5 only; changes nothing)
//   node scripts/safe-deploy.mjs --config wrangler.staging.jsonc --ci-only    (CI gate for HEAD only; changes nothing)
//
// --allow-dirty (emergency only) skips the git checks and the CI gate and says so loudly.
//
// Exit codes: 0 deployed and smoke passed (or dry run OK), 1 refused, failed or unverified.
// Nothing secret is printed.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath } from 'node:url';
import { checkCi, repoFromRemote } from './lib/ci-gate.mjs';
import { runSmoke } from './lib/deploy-smoke.mjs';

const args = process.argv.slice(2);
const configIndex = args.indexOf('--config');
const config = configIndex >= 0 ? args[configIndex + 1] : undefined;
const dryRun = args.includes('--dry-run');
const smokeOnly = args.includes('--smoke-only');
const ciOnly = args.includes('--ci-only');
const skipGit = args.includes('--allow-dirty'); // emergency only; printed loudly

if (!config || !/^[\w./-]+\.jsonc?$/.test(config)) {
  console.error('safe-deploy: --config <wrangler file> is required (e.g. wrangler.staging.jsonc).');
  process.exit(1);
}

const root = fileURLToPath(new URL('..', import.meta.url));
const wranglerBin = fileURLToPath(new URL('../node_modules/wrangler/bin/wrangler.js', import.meta.url));

function run(cmd, cmdArgs, opts = {}) {
  return execFileSync(cmd, cmdArgs, {
    cwd: root,
    encoding: 'utf8',
    stdio: opts.inherit ? 'inherit' : 'pipe',
  });
}
function wrangler(cmdArgs, opts = {}) {
  try {
    return run(process.execPath, [wranglerBin, ...cmdArgs, '--config', config], opts);
  } catch (err) {
    const detail =
      String(err?.stderr ?? err?.message ?? '')
        .split('\n')
        .find((l) => /ERROR|error/.test(l)) ?? '';
    fail(
      `wrangler ${cmdArgs.slice(0, 3).join(' ')} failed${detail ? `: ${detail.replace(new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, 'g'), '').trim()}` : ''}.\n` +
        '  If it says "Authentication error" or asks for a token, run: npx.cmd wrangler login',
    );
  }
}
const viteBin = fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url));
function fail(message) {
  console.error(`\nsafe-deploy: STOPPED — ${message}`);
  process.exit(1);
}

// The hostname the smoke check probes and the Access team domain it must redirect to both come
// from the config (APP_ORIGIN, ACCESS_TEAM_DOMAIN); neither is secret.
function configValue(name) {
  const text = readFileSync(new URL(`../${config}`, import.meta.url), 'utf8');
  const m = new RegExp(`"${name}"\\s*:\\s*"(https:\\/\\/[^"]+)"`).exec(text);
  if (!m) fail(`${name} not found in ${config}`);
  return new URL(m[1]).origin;
}

/** Step 5. Returns only when the smoke check passed; otherwise exits with code 1. */
async function smoke(afterDeploy) {
  const origin = configValue('APP_ORIGIN');
  const teamDomain = configValue('ACCESS_TEAM_DOMAIN');
  const result = await runSmoke({ origin, teamDomain });
  if (result.ok) {
    console.log(`safe-deploy: smoke OK — ${origin}/api/v1/me without a session: ${result.message}`);
    return;
  }
  const label = result.code === 'UNVERIFIED' ? 'UNVERIFIED' : 'FAILED';
  console.error(
    `\nsafe-deploy: smoke ${label} [${result.code}] — ${origin}/api/v1/me without a session: ${result.message}` +
      (afterDeploy
        ? '\n  The new version IS deployed but is NOT confirmed safe. Check the app and the Access application now;' +
          '\n  if it is wrong, roll back (docs/RUNBOOK.md section 3). Re-check any time with --smoke-only.'
        : ''),
  );
  process.exit(1);
}

/** Step 1b (T130). Returns only when GitHub CI passed on `sha`; otherwise exits with code 1. */
async function ciGate(sha) {
  const repo = repoFromRemote(run('git', ['remote', 'get-url', 'origin']));
  if (!repo) fail('origin is not a GitHub repository; cannot check CI.');
  const result = await checkCi({ repo, sha });
  if (!result.ok) fail(`CI gate ${result.code} for ${sha.slice(0, 7)}: ${result.message}`);
  console.log(`safe-deploy: CI passed for ${sha.slice(0, 7)} — ${result.message}`);
}

if (ciOnly) {
  console.log(`safe-deploy: config ${config} (CI gate only; nothing is built, migrated or deployed)`);
  await ciGate(run('git', ['rev-parse', 'HEAD']).trim());
  process.exit(0);
}

if (smokeOnly) {
  console.log(`safe-deploy: config ${config} (smoke only; nothing is built, migrated or deployed)`);
  await smoke(false);
  process.exit(0);
}

console.log(`safe-deploy: config ${config}${dryRun ? ' (dry run)' : ''}`);

// 1. Exactly the reviewed, CI-tested commit.
if (skipGit) {
  console.warn('safe-deploy: WARNING --allow-dirty: git checks and the CI gate skipped (emergency only).');
} else {
  if (run('git', ['status', '--porcelain']).trim() !== '')
    fail('uncommitted changes. Commit or stash them first.');
  const branch = run('git', ['rev-parse', '--abbrev-ref', 'HEAD']).trim();
  if (branch !== 'main') fail(`on branch "${branch}", not main.`);
  run('git', ['fetch', '--quiet', 'origin', 'main']);
  const head = run('git', ['rev-parse', 'HEAD']).trim();
  const remote = run('git', ['rev-parse', 'origin/main']).trim();
  if (head !== remote) fail('this commit is not origin/main. Run git pull (and npm ci) first.');
  console.log(`safe-deploy: commit ${head.slice(0, 7)} = origin/main.`);
  await ciGate(head);
}

// 2. Fresh build and bundle budget.
// Node itself runs vite (no npm.cmd/shell: Windows refuses .cmd without a shell).
run(process.execPath, [viteBin, 'build'], { inherit: true });
run(process.execPath, [fileURLToPath(new URL('./bundle-budget.mjs', import.meta.url))], { inherit: true });

// 3. Pending migrations and the rollback point.
const listing = wrangler(['d1', 'migrations', 'list', 'DB', '--remote']);
const pending = [...listing.matchAll(/(\d{4}_[\w-]+\.sql)/g)].map((m) => m[1]);
const none = /No migrations to apply/i.test(listing);
console.log(
  none || pending.length === 0
    ? 'safe-deploy: no pending migrations.'
    : `safe-deploy: pending migrations: ${pending.join(', ')}`,
);
if (!none && pending.length > 0) {
  const info = wrangler(['d1', 'time-travel', 'info', 'DB']);
  const bookmark = /bookmark[^0-9a-f]*([0-9a-f]{8}(?:-[0-9a-f]+){3})/i.exec(info)?.[1] ?? '';
  console.log(
    bookmark
      ? `safe-deploy: rollback point (Time Travel bookmark): ${bookmark}\n  restore: npx.cmd wrangler d1 time-travel restore DB --bookmark ${bookmark} --config ${config}\n  For a migration that rebuilds tables, also take an export first: npx.cmd wrangler d1 export DB --remote --config ${config} --output <folder outside the repo>`
      : 'safe-deploy: could not read the Time Travel bookmark; check `wrangler d1 time-travel info DB` yourself.',
  );
}

if (dryRun) {
  console.log('safe-deploy: dry run finished; nothing was applied or deployed.');
  process.exit(0);
}

if (!none && pending.length > 0) {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const answer = (
    await rl.question('Type "deploy" to apply these migrations to the LIVE database and deploy: ')
  ).trim();
  rl.close();
  if (answer !== 'deploy') fail('not confirmed. Nothing was changed.');
}

// 4. Migrations, then code (old code keeps working on additive schema changes meanwhile).
if (!none && pending.length > 0) wrangler(['d1', 'migrations', 'apply', 'DB', '--remote'], { inherit: true });
wrangler(['deploy'], { inherit: true });

// 5. Smoke, fail closed: only the Access sign-in redirect passes.
await smoke(true);
console.log('safe-deploy: done. Open the app, sign in and send one short message to confirm.');
