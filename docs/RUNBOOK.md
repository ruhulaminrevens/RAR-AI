# RAR-AI operations runbook — backup, restore, rollback, incidents

Scope: the live family environment (Worker `rar-ai`, D1 `rar-ai-staging`, Access application on
`rar-ai.sunmark.workers.dev`; see docs/04_TRD.md "Deployment topology"). All commands run on the
owner's Windows PC in the repository folder, PowerShell, after `npx.cmd wrangler login`.
Nothing here may be run by CI. Written for T25 (2026-11-06); keep it in sync with 04_TRD.md.

Rules that always apply

- A D1 export or a decrypted backup contains everyone's real chats. Keep it outside the
  repository (the scripts refuse a folder inside it), never attach it to a chat, email or issue,
  and delete plain copies when done. Only the encrypted `.sql.enc` file is kept.
- The backup passphrase (12+ characters) is never stored by RAR-AI. Keep it apart from the
  backup file (password manager or paper). Without it the backup cannot be opened.
- Secrets (provider keys, KEY_ENCRYPTION_KEY, OAuth client secret) are never typed into chat.
  If one must be replaced, the owner does it in the provider or Cloudflare dashboard.
- Prefer a forward fix over undoing a migration. Never reverse a destructive migration without a
  verified backup.

## 1. Backup layers

| Layer | What | Retention | Who |
| --- | --- | --- | --- |
| D1 Time Travel | Point-in-time restore of the whole database | 7 days on Workers Free (verified 2026-11-06) | Owner, Cloudflare |
| Encrypted operator export | `npm run backup:drill` → `rar-ai-backup-<date>.sql.enc` (AES-256-GCM, scrypt key) | As long as the owner keeps the file | Owner |
| Personal JSON backup | Settings → Export JSON, per person (own conversations and memory only) | Each person's own copy | Each person |

When: an encrypted backup before every release with a migration (safe-deploy prints the
Time Travel bookmark and asks for confirmation), and at least once a month. Keep the two most
recent `.sql.enc` files in two places (for example an external drive and a private cloud folder).

## 2. Monthly backup + restore drill (T25)

The drill only reads the live database. It restores into a new local SQLite file and, with
`--drill-db`, into a separate empty D1, compares everything, and deletes the plain copies.

1. First time only (free; Workers Free allows 10 D1 databases):
   `npx.cmd wrangler d1 create rar-ai-restore-drill --config wrangler.staging.jsonc`
   (The drill refuses the live database by name and ID and refuses a non-empty drill database.)
2. At a quiet time (the export can briefly slow the app):
   `npm run backup:drill -- --out E:\rar-ai-backups\2026-11-06 --drill-db rar-ai-restore-drill`
   Type the passphrase twice (shown as `*`).
3. Read the last lines: `OK — backup restored with identical counts and text`. The report
   `restore-drill-report.json` in the same folder holds numbers only (row counts, hashes,
   Bengali-cell counts, migrations, rollback version IDs) and is safe to share.
4. Delete the drill copy (it now holds real chats):
   `npx.cmd wrangler d1 delete rar-ai-restore-drill --config wrangler.staging.jsonc`
   and create it again next month (step 1).

What "identical" means: for every table the same row count, the same NULL, UTF-8 byte and
character totals per column, the same number of cells with Bengali letters, the same integer
checksums and the same SHA-256 over every value; the same tables and indexes; foreign keys
consistent; the applied migrations equal to this repository's `migrations/` or exactly its first part (a drill before a release lists the not-yet-applied migrations as pending; anything unknown, skipped or reordered fails). If the family used
the app during the export the first comparison can differ; the drill retries once.

Rehearsal without real data (any PC): load synthetic rows into the default local D1 and run
`npm run backup:drill -- --config wrangler.jsonc --source-local --drill-local <empty folder> --out <folder>`.

## 3. Rolling back code

Code rollback is safe only when the previous version was built from a commit with the same
`migrations/` folder as the live database. The drill report's `migrations.last_applied` and
`rollback.previous_version` give both facts.

| Live schema (last migration) | Versions that can run on it |
| --- | --- |
| `0022_cloudflare_provider.sql` (last verified 2026-11-10, Worker 17de1ec1) | Use a verified 0022 build. The last pre-0023 main revision was 8a6c948. From 466adfd (#59) the Worker writes `turns.secret_override` during reservation, so it requires 0023 even for ordinary Chat messages. |
| `0021_paid_provider_caps.sql` (never live alone: 0021 and 0022 were applied in one deploy) | Not a rollback target |
| `0011_account_quota.sql` … `0020_model_evaluations.sql` | Historical. Rolling the code back to a version from before d1e9b9f is not supported: it predates `paid_policy.provider_caps_json` and the rebuilt tables. Fix forward, or restore the database together with the code (section 4A, bookmark printed before 0021/0022) |

Migrations after 0011, the commit that added each, and what it does (from `migrations/` and `git log`):

| Migration | Added in | Change |
| --- | --- | --- |
| 0012–0016 agent devices, tasks, steps, events, pending manifest | 9b93b8f | new tables and indexes; one added column on `devices` |
| 0017 task owner input | b5ca03e | two added columns on `tasks` |
| 0018 model catalog | f8cf73a | new table |
| 0019 egress records | 36b029b | new table |
| 0020 model evaluations | 3e9fcd9 | new table |
| 0021 paid provider caps | d1e9b9f | added column on `paid_policy`, new table |
| 0022 Cloudflare provider | 31971e7 | rebuilds `turns`, `turn_attachments`, `usage_buckets`, `account_usage_buckets` with the same columns and `cloudflare` added to the provider CHECK |
| 0023 turn secret override (live status unverified) | 7b8b85b, merged in 466adfd (#59) | Adds nullable `turns.secret_override`. Old code can ignore the column but loses newer secret checks. Prefer a verified 0023 build and suspend affected paths until protection is restored. |
| 0024 profile photos (live since 2026-12-23) | T149 | New table `profile_photos` only. Older code ignores it, so a code rollback to a 0023 build is safe. |
| 0025 knowledge notes (live since 2026-12-24) | T151 | New table `knowledge_notes` only. Older code ignores it, so a code rollback to a 0024 build is safe. |
| 0026 site bots (live since 2026-12-24) | T152 | New tables `children`, `child_usage` and the column `knowledge_notes.shared` (default 0). Older code ignores them, so a code rollback to a 0025 build is safe; site bots then get no answer from RAR-AI. |

| 0027 child model spend (live status unverified) | T163 | New `child_spend` table only; expand-only. Does not configure, activate or charge a paid model. |
| 0028 Decision Memory (live status unverified) | T167 / PR #103 | New `decision_memory` table and owner/update index; expand-only. A verified 0027 build can ignore the table; keep it on code rollback. |

Before a deploy that adds migration 0029 or later, add its row here in the same PR. When 0023 goes live, add a live-schema row above for it.

Steps:

1. `npx.cmd wrangler deployments list --config wrangler.staging.jsonc` — note the previous version ID.
2. `npx.cmd wrangler rollback <version-id> --config wrangler.staging.jsonc -m "reason"`.
3. Open the app, sign in, send one short message; check Settings → usage.
4. Fix forward on `main`, let CI pass, then `npm run deploy:staging` (since T130 it refuses a
   commit whose GitHub CI is missing, pending or red; `node scripts/safe-deploy.mjs --config
   wrangler.staging.jsonc --ci-only` checks only that).

Evidence (T25): the previous live version's code (commit 436faa7, T92) passed its full
integration suite (418 tests) against the current migrations, which are byte-identical.

## 4. Restoring data

Choose the smallest restore that fixes the problem.

A. Time Travel (within 7 days; replaces the whole live database, later writes are lost):

1. Tell the family the app is paused; optionally restrict the Access policy to the owner (5.1).
2. `npx.cmd wrangler d1 time-travel info DB --config wrangler.staging.jsonc` (current bookmark — note it, so this restore can itself be undone).
3. `npx.cmd wrangler d1 time-travel restore DB --timestamp <ISO time before the problem> --config wrangler.staging.jsonc`
   (or `--bookmark <bookmark>` printed by safe-deploy before a migration).
4. Verify (5.6).

B. From an encrypted backup (older than 7 days, or Time Travel unavailable):

1. `npm run backup:crypt -- decrypt E:\rar-ai-backups\<date>\rar-ai-backup-<date>.sql.enc E:\rar-ai-restore\restore.sql`
   then make it importable (a raw D1 export can hold statements over D1's 100 KB limit; long
   rows are split into INSERT + UPDATE parts):
   `npm run backup:to-d1 -- E:\rar-ai-restore\restore.sql E:\rar-ai-restore\d1-import.sql`
2. `npx.cmd wrangler d1 create rar-ai-restored --config wrangler.staging.jsonc`
3. Save `E:\rar-ai-restore\wrangler.restore.json` (outside the repository) with the ID that
   step 2 printed:
   `{ "name": "rar-ai-restore", "compatibility_date": "2026-10-23", "d1_databases": [{ "binding": "RESTORE", "database_name": "rar-ai-restored", "database_id": "<ID from step 2>" }] }`
   then import:
   `npx.cmd wrangler d1 execute rar-ai-restored --remote --file E:\rar-ai-restore\d1-import.sql --yes --config E:\rar-ai-restore\wrangler.restore.json`
4. Check counts: `npx.cmd wrangler d1 execute rar-ai-restored --remote --json --command "SELECT (SELECT count(*) FROM conversations) AS conversations, (SELECT count(*) FROM turns) AS turns, (SELECT count(*) FROM owners) AS people" --config E:\rar-ai-restore\wrangler.restore.json`
   and compare with the backup's drill report (or `scripts/d1-row-counts.sql`).
5. In `wrangler.staging.jsonc` change only `database_id` (and `database_name`) of binding `DB`
   to the restored database, then `npm run deploy:staging`. Keep the old database untouched for
   investigation; delete `restore.sql` and `d1-import.sql`.
6. Verify (5.6). Anything after the backup date is gone: members invited later must be invited
   again; members invited earlier who first signed in later are bound again on their next sign-in.

C. One person's conversations only: that person imports their own exported JSON with
Settings → Import JSON, which writes only into their own account (as new copies).

## 5. Incidents

5.1 Contain first (any incident). Reversible, no deploy needed:

- Stop everyone except the owner: Zero Trust → Access → Applications → rar-ai → Policies →
  disable the "Family members" policy (keep "Owner only").
- Stop the whole app: Workers & Pages → rar-ai → Settings → Domains & Routes → disable
  `workers.dev`. Re-enable it to reopen.
- Stop paid use: Settings → AI provider & cost → When to use a paid model → Off (owner).
- One member: Settings → Members → Suspend.

5.2 A provider key may have leaked (seen in a screenshot, log or file): disable or delete the key
in the provider's own dashboard first (OpenRouter, Google AI Studio, Groq), then create a new key
and set it with `npx.cmd wrangler secret put <NAME> --config wrangler.staging.jsonc` (typed only
into that prompt). An owner-entered paid key: Settings → AI provider & cost → Delete, then revoke it at
OpenRouter.

5.3 KEY_ENCRYPTION_KEY may have leaked: delete the paid key in Settings → AI provider & cost
(its ciphertext is deleted), revoke it at OpenRouter, put a new KEY_ENCRYPTION_KEY secret, then add the paid key
again. Old ciphertext cannot be read with the new secret.

5.4 Unknown person or wrong account in the app: contain (5.1), check Zero Trust → Logs → Access
for the email and time, remove the address from the policy, suspend or remove the member, and
check Settings → Members → Last active.

5.5 Bad release: roll back code (3); if data was damaged, restore (4).

5.6 Verify and reopen: open the app signed out (must redirect to Access), sign in as owner, open
an old conversation (Bengali text intact), send one short message, check usage; ask one member
to sign in. Then re-enable what 5.1 disabled.

5.7 Preserve evidence: Workers Logs keep request ID, route, status, safe code and duration
(no content; 3-day retention on Free) — note the request IDs and times of the incident. Access
logs show sign-ins. Do not copy chat content into the incident note.

5.8 Record: date, what happened, what was disabled, what was restored (bookmark, backup file
name), verification result, and what changes so it does not happen again.

## 6. First Agent deployment to staging (gates for T44 Part B)

Prepared 2026-11-08 after the owner asked for the best next step. The live staging database
has migrations up to 0011; this deployment adds 0012–0020 (Agent tables, owner input, model
catalog, egress records, model evaluations — all additive) and the Agent/companion code. The
Agent stays off for tasks until `AGENT_MODEL_POLICY` and `AGENT_DATA_POLICY` are set; pairing
works without them. Do the steps in order, at a quiet time, in `E:\GitHub\RAR-AI`, PowerShell.

1. Backup drill first (section 2), passphrase typed only into the prompt:
   `npx.cmd wrangler d1 create rar-ai-restore-drill --config wrangler.staging.jsonc` (first time),
   then `npm.cmd run backup:drill -- --out E:\rar-ai-backups\<date> --drill-db rar-ai-restore-drill`.
   Continue only after `OK — backup restored with identical counts and text`. Delete the drill
   database afterwards (section 2 step 4). Keep the encrypted `.sql.enc` file.
2. `git pull`, `npm.cmd ci`, then `npm.cmd run deploy:staging:check` (dry run: lists the nine
   pending migrations, changes nothing).
3. `npm.cmd run deploy:staging`. It prints the Time Travel bookmark (the rollback point — copy
   it somewhere safe), asks you to type `deploy`, applies 0012–0020, deploys and runs the smoke
   check. If anything fails, stop and roll back with section 3/4.
4. **Service Auth for the machine paths — dashboard step NOT YET APPROVED** (owner decisions
   2026-11-10 and 2026-11-11: Bypass → Everyone is not approved; Option B adopted; T44a code done;
   the dashboard change, live configuration and deployment each need the owner's separate approval —
   docs/APPROVAL_REGISTER.md). Prepared steps, for when it is approved:
   a. Zero Trust → Access → Service credentials → Service Tokens → Create: one token per PC
      (e.g. `rar-ai-pc-office`), duration 1 year, expiry alert on. Copy the Client ID and Secret
      **only into `npm.cmd run companion -- access-token set`** on that PC, never into chat.
   b. Access → Applications → Add → Self-hosted, name `rar-ai machine paths`, hostname
      `rar-ai.sunmark.workers.dev`, paths `api/v1/pairing/start`, `api/v1/pairing/*/exchange` and
      `api/v1/device/*` only. One policy: action **Service Auth**, include **Service Token** = the
      PC tokens. No Bypass, no Everyone, no email rule. Copy the application's AUD tag.
   c. In the private `wrangler.staging.jsonc` "vars": `"ACCESS_MACHINE_AUD": "<that AUD tag>"`,
      `"MACHINE_SERVICE_TOKEN_IDS": "<Client ID 1>,<Client ID 2>"` (IDs are not secret; the secrets
      never go into any file). Empty values keep the machine routes closed. Deploy with
      `npm.cmd run deploy:staging`.
   d. Live checks G-A2–G-A6 (docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md section 5). If any fails, stop
      and remove the application; nothing else depends on it.
   Rotation: Refresh yearly (same ID and secret). Rotate → `access-token set` on that PC. Lost PC:
   delete its token **and** remove the computer in the app.
5. Check: in a private browser window `https://rar-ai.sunmark.workers.dev/api/v1/me` must still
   ask for login; `npm.cmd run companion -- doctor` must show the app as reachable.
6. Part B of the T44 drill (docs/COMPANION.md steps 7, 8, 10, 11, 12): setup, add one test
   folder, `pair` and confirm in Settings → Computers, `run`, `stop`/`resume` seen in the app,
   remove the computer in the app (the running companion ends and deletes its key), pair again,
   `unpair`, `uninstall --yes`, and `pair`/`run` from an administrator PowerShell must refuse.
   Step 9 (crash during a task) needs a task and therefore the Agent model policy; it moves to
   T46 with the real phone-to-Windows run.

Not part of this step: an edge rate rule (workers.dev has none; with Service Auth anonymous
requests never reach the Worker, and its 3-pending cap remains; a per-token limit needs a migration,
task T44a2), setting the Agent model policy, and any production
deployment (separate authorization).

## 7. Paid provider caps and Cloudflare Workers AI (migrations 0021–0022, T87b and T96b)

Prepared 2026-11-10. 0021 only adds (a column on paid_policy and the paid_family_usage table).
0022 rebuilds turns, turn_attachments, usage_buckets and account_usage_buckets to allow the
provider `cloudflare` (every row is copied; tested on a populated database). Do the steps in
order, at a quiet time, in `E:\GitHub\RAR-AI`, PowerShell. Nothing here costs money.

1. Backup drill (section 2); continue only after `OK — backup restored with identical counts
   and text`; delete the drill database afterwards; keep the `.sql.enc` file.
2. Row counts before (copy the output):
   (two lines; the first drops the comment lines, which `npx.cmd` otherwise splits into stray arguments):
   `$q = (Get-Content scripts/d1-row-counts.sql | Where-Object { $_ -notmatch '^\s*--' }) -join ' '`
   `npx.cmd wrangler d1 execute DB --remote --config wrangler.staging.jsonc --json --command "$q"`
3. `git pull`, `npm.cmd ci`, `npm.cmd run deploy:staging:check` (should list 0021 and 0022, plus
   any earlier pending ones; changes nothing).
4. `npm.cmd run deploy:staging`. Copy the Time Travel bookmark it prints, type `deploy`.
5. Row counts after (same command as step 2): every number must be equal. Then
   `npx.cmd wrangler d1 execute DB --remote --config wrangler.staging.jsonc --command "PRAGMA foreign_key_check"`
   must return no rows. If anything differs: Time Travel to the bookmark (section 4 A) and tell Claude.
6. Optional, Workers AI (free 10,000 neurons a day):
   - Check the account's Workers plan in the Cloudflare dashboard (Workers & Pages → Plans). On
     **Workers Free** calls beyond the free allocation simply fail. If it says **Workers Paid**,
     tell Claude first (overage would be billed; the app's own daily cap stays below the
     allocation, but the owner decides).
   - Create an API token with the official **Workers AI** template (My Profile → API Tokens →
     Create Token), limited to this account. Store it only as a secret:
     `npx.cmd wrangler secret put WORKERS_AI_API_TOKEN --config wrangler.staging.jsonc`
     (paste it only into that prompt).
   - In `wrangler.staging.jsonc` "vars": `"WORKERS_AI_FREE_MODELS": "@cf/openai/gpt-oss-20b"`,
     `"WORKERS_AI_ACCOUNT_ID": "<32-character account ID from the dashboard>"`,
     `"WORKERS_AI_DAILY_LIMIT": "15"`. Save, `npm.cmd run deploy:staging` again.
   - Smoke: `npx.cmd wrangler tail --config wrangler.staging.jsonc --format pretty`, pick
     "gpt-oss-20b · Cloudflare" in the model list, send "hi"; send the screenshot and log line.

Rollback: code with section 3; data with Time Travel to the step-4 bookmark (section 4 A).
Turning Workers AI off needs no rollback: empty `WORKERS_AI_FREE_MODELS` and deploy.

## 8. Deploy smoke gate (T129, 2026-11-13)

`npm.cmd run deploy:staging` ends with a smoke check that **fails closed**. It asks
`<APP_ORIGIN>/api/v1/me` without a session and passes only when the answer is a redirect to the
Access team domain from the config (`ACCESS_TEAM_DOMAIN`). The script then prints `smoke OK` and
exits 0.

Everything else ends with exit code 1:

| Printed | Meaning | What to do |
| --- | --- | --- |
| `smoke FAILED [API_OPEN]` | API data came back without a login | Emergency: fix the Access application now (section 5) |
| `smoke FAILED [UNEXPECTED_200]` or `[NO_ACCESS_REDIRECT]` | A page, or the Worker's own 401/403, answered instead of the Access login | Check that the Access application still covers the whole hostname |
| `smoke FAILED [REDIRECT_ELSEWHERE]` | Redirect to a host that is not the team domain | Check `ACCESS_TEAM_DOMAIN` in the config and the Access application |
| `smoke FAILED [SERVER_ERROR]` or `[UNEXPECTED_STATUS]` | 5xx, 404 or another status (a 5xx is retried three times first) | Open the app; if it is broken, roll back (section 3) |
| `smoke UNVERIFIED` | No answer after three attempts (timeout, DNS, no internet) | Check the internet connection, then run the smoke check again |

After a failed or unverified smoke the new version **is** deployed but not confirmed. Re-check at
any time, without building or deploying anything: `npm.cmd run smoke:staging`. Not covered yet
(separate tasks): a signed-in canary request and an automatic check that GitHub CI passed for the
deployed commit (T130).


## 9. Staging migration 0023

The last verified staging schema is 0022. The local rehearsal does not establish the live schema. The staging Worker also serves family accounts. Run this section on the operator PC only after separate approval for the backup, migration and deployment. Do not share the backup, passphrase, token, configuration or Time Travel bookmark.

1. From the clean main checkout, verify the current branch, sync and inspect pending changes.

   ```powershell
   if ((git branch --show-current) -ne 'main' -or (git status --porcelain)) { throw 'Expected a clean main checkout' }
   git pull --ff-only origin main
   if ($LASTEXITCODE) { throw 'Sync failed' }
   npm.cmd ci
   if ($LASTEXITCODE) { throw 'Install failed' }
   npm.cmd run deploy:staging:check
   ```

   Stop if the checkout is dirty, the branch is wrong, CI is incomplete or the pending list differs from the single file `0023_turn_secret_override.sql`. If already applied, reconcile the live evidence first.
2. At a quiet time, complete the encrypted backup and restore drill in §2. Record the successful comparison. Capture the §7 step 2 row counts before any change.
3. Run `npm.cmd run deploy:staging`. Review the pending migration again and keep the Time Travel bookmark privately before confirming. The smoke check must report the expected Access sign-in redirect. An unknown or failed result is a stop.
4. Compare the §7 counts again and investigate any variation before sign-off. Verify foreign keys and the new column.

   ```powershell
   npx.cmd wrangler d1 execute DB --remote --config wrangler.staging.jsonc --command "PRAGMA foreign_key_check"
   npx.cmd wrangler d1 execute DB --remote --config wrangler.staging.jsonc --command "SELECT COUNT(*) AS override_columns FROM pragma_table_info('turns') WHERE name='secret_override'"
   ```

   Expect no foreign-key violations and one column. Verify authenticated login and history, then use synthetic text to check that a flagged note is refused, Mask permits review and a clean note can be saved and removed. Never use real credentials as test data.
5. Record the commit, Worker version, time, migration list, backup comparison, aggregate before/after counts, integrity and smoke results in the private operator log. Add a sanitized status to the tracker. Follow §4 for any rollback decision. The new column is nullable and additive. Never drop it to roll back application code.

## Connect a site bot (T152, ADR17) — needs the owner's approval for each live step

After migration 0026 and the Worker are live:

1. Zero Trust → Access → Service credentials → Service Tokens → Create `rar-ai-child-finance`, duration 1 year. The Client ID and Secret go straight into the site's server secrets (Finance Suite: Supabase Edge Function secrets), never into chat, a page or a repository.
2. Access → Applications → Add → Self-hosted `rar-ai children`, the app's hostname, path `api/v1/children/ask` only. One policy: action **Service Auth**, include that Service Token. No Bypass, no Everyone. Copy its AUD tag.
3. Private `wrangler.staging.jsonc` "vars": `"ACCESS_CHILD_AUD": "<that AUD tag>"`, `"CHILD_SERVICE_TOKENS": "finance=<Client ID>"` (more children: comma-separated). Deploy.
4. In the app: Memory page → "Bot-কে দেখাও" on the chosen notes; Settings → "যুক্ত bot" → switch on.
5. Check: without the token the path answers with Access's refusal; a private window still has to sign in for `/api/v1/me`; one question from the site answers with its note's title.

Stop at once: the switch in Settings. Lost secret: delete the Service Token, create a new one, change steps 1 and 3.

### Paid child model and the shop bot (T163, ADR18) — needs the owner's approval for each live step

1. Google AI Studio: a new project only for the bots (e.g. "RAR-AI children"), billing on, one API key. Never the project of `GEMINI_API_KEY`. In Google Cloud Billing add a budget alert at the monthly cap (a warning only; RAR-AI's own cap stops the calls).
2. Migration 0027 on staging (`npx wrangler d1 migrations apply <db> --remote --config wrangler.staging.jsonc`), with a backup first as in §9.
3. `npx wrangler secret put GEMINI_CHILD_API_KEY --config wrangler.staging.jsonc` (typed at the prompt, never in chat or a file). Private `wrangler.staging.jsonc` vars: `"CHILD_AI_MODEL": "gemini-3.1-flash-lite"`, `"CHILD_AI_PRICE": "0.25/1.50@<day read on the official pricing page>"`, `"CHILD_AI_MONTHLY_USD": "5"`, `"CHILD_AI_DATA_POLICY": "gemini@2026-03-23"`. Deploy.
4. Shop child: Service Token `rar-ai-child-nabiad-shop` (1 year), added to the same Access application's policy; `CHILD_SERVICE_TOKENS` gains `nabiad-shop=<Client ID>`; deploy. On the nabiad.com host, in `wp-config.php` above "That's all": `define( 'RAR_AI_PARENT_URL', 'https://<app host>' ); define( 'RAR_AI_PARENT_ID', '<Client ID>' ); define( 'RAR_AI_PARENT_SECRET', '<Client Secret>' );` (back up wp-config.php first).
5. In the app: Settings → "যুক্ত bot" → switch on "nabiad.com shop (customers)", daily limit as wished. Tools → RAR-AI on the site shows "RAR-AI সংযোগ: চালু".
6. Check: a question the rules miss gets an answer with product cards; `child_spend` grows by cents; a question with a phone number gets the rules' answer.

7. Staff bot (T164), optional: a second Service Token `rar-ai-child-nabiad-staff` in the same Access policy; `CHILD_SERVICE_TOKENS` gains `nabiad-staff=<Client ID>`; deploy; in wp-config.php `define( 'RAR_AI_PARENT_STAFF_ID', '<Client ID>' ); define( 'RAR_AI_PARENT_STAFF_SECRET', '<Client Secret>' );`; switch on "nabiad.com staff" in Settings. Check: a staff question the rules miss gets an answer marked RAR-AI.

8. Finance Suite bot (T165), optional, after the deploy in step 3: in nabiad, deploy the v6.286 Edge Function `rar-ai-ask` as that repo's `docs/guides/rar-ai-ask.md` says (never before this Worker runs T163 or later). Check: "Lab report কোথায় রাখি?" then "ওটা কে দেখে?" gets an answer that follows the first question; "৫০০ টাকা কে দেবে?" still says it was not sent.

Stop at once: the switch in Settings, or remove the constants from wp-config.php. The cap: change `CHILD_AI_MONTHLY_USD` and deploy.

## Decision Memory deployment (T167 / migration 0028)

The owner approved merge, migration 0028 and deployment on 2026-12-27, subject to CI, backup, integrity and access gates. The same day the owner explicitly approved applying 0027 first if it is pending, without activating billing or a provider. Live schema and the preceding migration 0027 are not verified by the repository. The safe-deploy script applies **all** pending migration files, so do not confirm it if any pending migration lacks approval or if the order cannot be verified. Never enable child paid billing or configure a new provider as part of this release.

1. On the owner's PC, after both decision PRs are merged and exact current main CI passes, use the existing private `wrangler.staging.jsonc`. Run `npm.cmd ci` and `npm.cmd run deploy:staging:check`. Confirm the correct Worker and D1, exact pending migration list, previous compatible Worker version and a Time Travel bookmark; keep private values out of the repository and chat.
2. Complete the encrypted backup and restore comparison in section 2 before making changes. Stop if the comparison, backup, bookmark, authorization, migration order or CI is missing or fails.
3. At a quiet time run `npm.cmd run deploy:staging`. Review the pending list again before typing `deploy`; it applies approved migrations before deploying the Worker and verifies the Access redirect.
4. Use `PRAGMA foreign_key_check` and `SELECT COUNT(*) AS decision_table FROM sqlite_master WHERE type='table' AND name='decision_memory'` on the target D1. Expect no foreign-key violations and one table; check 0028 in the migration list and record only sanitized aggregate results. The owner must sign in and verify Settings → Decisions: evaluate a non-sensitive option, explicitly save, reload, verify history, and remove the synthetic test record. A family member must not be able to open the owner-only page or use its API.
5. On any failure stop and follow the rollback guidance; preserve `decision_memory` even when rolling back the Worker. Do not restore an old schema or drop the table. Record the deployed SHA, Worker version, backup comparison and smoke results privately.
