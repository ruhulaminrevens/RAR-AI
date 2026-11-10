-- 0022 Cloudflare Workers AI as a fourth free Chat provider (T96b, owner decision 2026-11-10).
--
-- provider_id carries CHECK (provider_id IN ('openrouter', 'gemini', 'groq')) on turns, usage_buckets
-- and account_usage_buckets; SQLite cannot alter a CHECK, so these three tables are rebuilt with
-- 'cloudflare' added. turn_attachments references turns with ON DELETE CASCADE, and DROP TABLE runs
-- an implicit DELETE whose cascades are not deferred, so it is rebuilt in the same file (the T89
-- method, migrations/0010_members.sql, tests/integration/d1-rebuild-gate.test.ts): 1) new copies
-- whose foreign keys point at the other new copies, rows copied with explicit column lists;
-- 2) old tables dropped children first; 3) copies renamed (SQLite rewrites references between
-- them); 4) indexes recreated. Every row, ID and value is kept. Agent tables keep their own CHECK:
-- Workers AI is not an Agent provider. Before staging: backup and row counts (docs/RUNBOOK.md).

PRAGMA defer_foreign_keys = on;

-- 1. New copies -----------------------------------------------------------------------

CREATE TABLE turns_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  request_id TEXT NOT NULL UNIQUE CHECK (length(request_id) = 36),
  owner_id TEXT NOT NULL,
  conversation_id TEXT NOT NULL,
  ordinal INTEGER NOT NULL CHECK (ordinal > 0),
  input_text TEXT NOT NULL
    CHECK (length(trim(input_text, ' ' || char(9, 10, 13))) > 0 AND length(input_text) <= 12000),
  output_text TEXT NOT NULL DEFAULT '' CHECK (length(output_text) <= 32000),
  requested_model TEXT NOT NULL CHECK (length(requested_model) BETWEEN 1 AND 200),
  actual_model TEXT DEFAULT NULL CHECK (actual_model IS NULL OR length(actual_model) <= 200),
  status TEXT NOT NULL DEFAULT 'accepted'
    CHECK (status IN ('accepted', 'dispatching', 'completed', 'failed', 'interrupted')),
  error_code TEXT DEFAULT NULL CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 60),
  retry_of TEXT DEFAULT NULL
    REFERENCES turns_new (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  finished_at INTEGER DEFAULT NULL,
  provider_id TEXT NOT NULL DEFAULT 'openrouter'
    CHECK (provider_id IN ('openrouter', 'gemini', 'groq', 'cloudflare')),
  billing_mode TEXT NOT NULL DEFAULT 'free' CHECK (billing_mode IN ('free', 'paid')),
  estimate_micro_usd INTEGER DEFAULT NULL
    CHECK (estimate_micro_usd IS NULL OR estimate_micro_usd >= 0),
  actual_micro_usd INTEGER DEFAULT NULL
    CHECK (actual_micro_usd IS NULL OR actual_micro_usd >= 0),
  paid_attempt_of TEXT DEFAULT NULL
    REFERENCES turns_new (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  FOREIGN KEY (owner_id, conversation_id)
    REFERENCES "conversations" (owner_id, id) ON DELETE CASCADE ON UPDATE RESTRICT,
  -- Order independent of clock; also serves (conversation_id, ordinal DESC) paging.
  UNIQUE (conversation_id, ordinal),
  CHECK (status <> 'completed' OR length(output_text) > 0),
  CHECK (status NOT IN ('failed', 'interrupted') OR error_code IS NOT NULL),
  CHECK (
    (status IN ('accepted', 'dispatching') AND finished_at IS NULL)
    OR (status IN ('completed', 'failed', 'interrupted') AND finished_at IS NOT NULL AND finished_at >= created_at)
  )
);

INSERT INTO turns_new (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, actual_model, status, error_code, retry_of, created_at, finished_at, provider_id, billing_mode, estimate_micro_usd, actual_micro_usd, paid_attempt_of)
  SELECT id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, actual_model, status, error_code, retry_of, created_at, finished_at, provider_id, billing_mode, estimate_micro_usd, actual_micro_usd, paid_attempt_of FROM turns;

CREATE TABLE turn_attachments_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  turn_id TEXT NOT NULL
    REFERENCES turns_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  owner_id TEXT NOT NULL
    REFERENCES "owners" (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 2),
  kind TEXT NOT NULL CHECK (kind IN ('text', 'image')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  mime TEXT NOT NULL CHECK (mime IN (
    'text/plain', 'text/markdown', 'text/csv', 'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg')),
  bytes INTEGER NOT NULL CHECK (
    (kind = 'text' AND bytes BETWEEN 1 AND 10485760) OR (kind = 'image' AND bytes BETWEEN 1 AND 1572864)),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  chars INTEGER NOT NULL CHECK (chars >= 0),
  text TEXT DEFAULT NULL,
  stored INTEGER NOT NULL DEFAULT 0 CHECK (stored IN (0, 1)),
  UNIQUE (turn_id, ordinal),
  CHECK (
    (kind = 'text' AND text IS NOT NULL AND length(text) BETWEEN 1 AND 32000 AND chars = length(text) AND mime <> 'image/jpeg')
    OR (kind = 'image' AND text IS NULL AND chars = 0 AND stored = 0 AND mime = 'image/jpeg')
  )
);

INSERT INTO turn_attachments_new (id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored)
  SELECT id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored FROM turn_attachments;

CREATE TABLE usage_buckets_new (
  owner_id TEXT NOT NULL
    REFERENCES "owners" (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  provider_id TEXT NOT NULL DEFAULT 'openrouter'
    CHECK (provider_id IN ('openrouter', 'gemini', 'groq', 'cloudflare')),
  kind TEXT NOT NULL CHECK (kind IN ('day', 'minute')),
  bucket_start INTEGER NOT NULL CHECK (bucket_start >= 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= bucket_start),
  PRIMARY KEY (owner_id, provider_id, kind, bucket_start)
);

INSERT INTO usage_buckets_new (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
  SELECT owner_id, provider_id, kind, bucket_start, attempts, updated_at FROM usage_buckets;

CREATE TABLE account_usage_buckets_new (
  provider_id TEXT NOT NULL CHECK (provider_id IN ('openrouter', 'gemini', 'groq', 'cloudflare')),
  kind TEXT NOT NULL CHECK (kind IN ('day', 'minute')),
  bucket_start INTEGER NOT NULL CHECK (bucket_start >= 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= bucket_start),
  PRIMARY KEY (provider_id, kind, bucket_start)
);

INSERT INTO account_usage_buckets_new (provider_id, kind, bucket_start, attempts, updated_at)
  SELECT provider_id, kind, bucket_start, attempts, updated_at FROM account_usage_buckets;

-- 2. Old tables, children first --------------------------------------------------------

DROP TABLE turn_attachments;
DROP TABLE turns;
DROP TABLE usage_buckets;
DROP TABLE account_usage_buckets;

-- 3. Final names -----------------------------------------------------------------------

ALTER TABLE turns_new RENAME TO turns;
ALTER TABLE turn_attachments_new RENAME TO turn_attachments;
ALTER TABLE usage_buckets_new RENAME TO usage_buckets;
ALTER TABLE account_usage_buckets_new RENAME TO account_usage_buckets;

-- 4. Indexes ---------------------------------------------------------------------------

CREATE INDEX idx_turns_owner_status_created ON turns (owner_id, status, created_at);
CREATE UNIQUE INDEX ux_turns_one_active_per_owner
  ON turns (owner_id) WHERE status IN ('accepted', 'dispatching');
CREATE INDEX idx_turn_attachments_owner ON turn_attachments (owner_id);
