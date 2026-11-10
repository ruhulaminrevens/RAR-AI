-- Per-table row counts for table rebuilds (T89: 0010_members.sql; T96b: 0022_cloudflare_provider.sql).
-- Read-only, one row (D1 limits compound SELECTs). --file prints only a summary, so pass the
-- statement with --json --command (PowerShell, staging):
--   $q = (Get-Content scripts/d1-row-counts.sql | Where-Object { $_ -notmatch '^\s*--' }) -join ' '
--   npx.cmd wrangler d1 execute DB --remote --config wrangler.staging.jsonc --json --command "$q"
-- (Passing the file with its comments through npx.cmd splits them into stray arguments, seen 2026-11-10.)
SELECT
  (SELECT COUNT(*) FROM owners) AS owners,
  (SELECT COUNT(*) FROM settings) AS settings,
  (SELECT COUNT(*) FROM conversations) AS conversations,
  (SELECT COUNT(*) FROM turns) AS turns,
  (SELECT COUNT(*) FROM turns WHERE retry_of IS NOT NULL) AS turns_retry_of,
  (SELECT COUNT(*) FROM turns WHERE paid_attempt_of IS NOT NULL) AS turns_paid_attempt_of,
  (SELECT COUNT(*) FROM usage_buckets) AS usage_buckets,
  (SELECT COUNT(*) FROM memories) AS memories,
  (SELECT COUNT(*) FROM turn_attachments) AS turn_attachments,
  (SELECT COUNT(*) FROM provider_keys) AS provider_keys,
  (SELECT COUNT(*) FROM paid_policy) AS paid_policy,
  (SELECT COUNT(*) FROM paid_usage_buckets) AS paid_usage_buckets,
  (SELECT COUNT(*) FROM paid_confirmations) AS paid_confirmations,
  (SELECT COUNT(*) FROM account_usage_buckets) AS account_usage_buckets;
