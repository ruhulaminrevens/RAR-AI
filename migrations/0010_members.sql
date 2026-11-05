-- T89 (ADR11, revision7): owners becomes the users table (one owner plus invited members).
--
-- D1 keeps foreign keys on, and DROP TABLE runs an implicit DELETE whose ON DELETE CASCADE
-- actions are not deferred, so rebuilding owners alone would silently delete every child
-- row (tests/integration/d1-rebuild-gate.test.ts). Method approved by the owner 2026-10-31:
-- rebuild owners together with every dependent table in this one file (D1 runs it as one
-- implicit transaction): 1) new copies whose foreign keys point at the other new copies,
-- rows copied with explicit column lists; 2) old tables dropped children first, so no old
-- child is left for a cascade; 3) copies renamed to the final names (SQLite rewrites the
-- references between them); 4) indexes recreated. Every ID is kept, so every foreign key
-- stays valid. Before applying on staging/production: a D1 Time Travel bookmark and an
-- export, then per-table row counts and PRAGMA foreign_key_check compared before and after
-- (scripts/d1-row-counts.sql).
--
-- The table keeps the name owners ("owning user"; the owner_id columns keep their names).
-- email is nullable only for the owner: the owner row was provisioned by sub alone and its
-- email is filled from the verified Access JWT at the owner's next sign-in.

PRAGMA defer_foreign_keys = on;

-- 1. New copies -----------------------------------------------------------------------

CREATE TABLE owners_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  -- NULL until an invited member first signs in; then bound to the verified Access sub.
  access_sub TEXT DEFAULT NULL UNIQUE
    CHECK (access_sub IS NULL OR length(access_sub) BETWEEN 1 AND 255),
  email TEXT DEFAULT NULL UNIQUE
    CHECK (email IS NULL OR (length(email) BETWEEN 3 AND 254 AND email = lower(trim(email))
                             AND instr(email, '@') > 1)),
  display_name TEXT NOT NULL DEFAULT ''
    CHECK (length(display_name) <= 60 AND display_name = trim(display_name)),
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  -- Member's daily share of the free pool; ignored for the owner (the owner gets the remainder).
  daily_free_limit INTEGER NOT NULL DEFAULT 0 CHECK (daily_free_limit BETWEEN 0 AND 1000),
  -- Per-user model-call lease (unchanged shape). Not a FK to avoid an acceptance cycle.
  lease_request_id TEXT DEFAULT NULL CHECK (lease_request_id IS NULL OR length(lease_request_id) = 36),
  lease_expires_at INTEGER DEFAULT NULL CHECK (lease_expires_at IS NULL OR lease_expires_at >= 0),
  last_active_at INTEGER DEFAULT NULL CHECK (last_active_at IS NULL OR last_active_at >= 0),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  CHECK ((lease_request_id IS NULL) = (lease_expires_at IS NULL)),
  CHECK (role = 'owner' OR email IS NOT NULL),
  CHECK (role = 'member' OR (access_sub IS NOT NULL AND status = 'active'))
);

INSERT INTO owners_new (id, access_sub, email, display_name, role, status, daily_free_limit,
                        lease_request_id, lease_expires_at, last_active_at, revision, created_at)
  SELECT id, access_sub, NULL, '', 'owner', 'active', 0,
         lease_request_id, lease_expires_at, NULL, 0, created_at
    FROM owners;

CREATE TABLE settings_new (
  owner_id TEXT PRIMARY KEY NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  locale TEXT NOT NULL DEFAULT 'bn' CHECK (locale IN ('bn', 'en')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  memory_enabled INTEGER NOT NULL DEFAULT 1 CHECK (memory_enabled IN (0, 1))
);

INSERT INTO settings_new (owner_id, theme, locale, revision, updated_at, memory_enabled)
  SELECT owner_id, theme, locale, revision, updated_at, memory_enabled FROM settings;

CREATE TABLE conversations_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  title TEXT NOT NULL DEFAULT 'New chat'
    CHECK (title = trim(title) AND length(title) BETWEEN 1 AND 120),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= created_at),
  -- Supports the composite ownership FK from turns.
  UNIQUE (owner_id, id)
);

INSERT INTO conversations_new (id, owner_id, title, revision, created_at, updated_at)
  SELECT id, owner_id, title, revision, created_at, updated_at FROM conversations;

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
    CHECK (provider_id IN ('openrouter', 'gemini', 'groq')),
  billing_mode TEXT NOT NULL DEFAULT 'free' CHECK (billing_mode IN ('free', 'paid')),
  estimate_micro_usd INTEGER DEFAULT NULL
    CHECK (estimate_micro_usd IS NULL OR estimate_micro_usd >= 0),
  actual_micro_usd INTEGER DEFAULT NULL
    CHECK (actual_micro_usd IS NULL OR actual_micro_usd >= 0),
  paid_attempt_of TEXT DEFAULT NULL
    REFERENCES turns_new (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  FOREIGN KEY (owner_id, conversation_id)
    REFERENCES conversations_new (owner_id, id) ON DELETE CASCADE ON UPDATE RESTRICT,
  -- Order independent of clock; also serves (conversation_id, ordinal DESC) paging.
  UNIQUE (conversation_id, ordinal),
  CHECK (status <> 'completed' OR length(output_text) > 0),
  CHECK (status NOT IN ('failed', 'interrupted') OR error_code IS NOT NULL),
  CHECK (
    (status IN ('accepted', 'dispatching') AND finished_at IS NULL)
    OR (status IN ('completed', 'failed', 'interrupted') AND finished_at IS NOT NULL AND finished_at >= created_at)
  )
);

INSERT INTO turns_new (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                       requested_model, actual_model, status, error_code, retry_of, created_at,
                       finished_at, provider_id, billing_mode, estimate_micro_usd,
                       actual_micro_usd, paid_attempt_of)
  SELECT id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
         requested_model, actual_model, status, error_code, retry_of, created_at,
         finished_at, provider_id, billing_mode, estimate_micro_usd,
         actual_micro_usd, paid_attempt_of
    FROM turns;

CREATE TABLE usage_buckets_new (
  owner_id TEXT NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  provider_id TEXT NOT NULL DEFAULT 'openrouter'
    CHECK (provider_id IN ('openrouter', 'gemini', 'groq')),
  kind TEXT NOT NULL CHECK (kind IN ('day', 'minute')),
  bucket_start INTEGER NOT NULL CHECK (bucket_start >= 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= bucket_start),
  PRIMARY KEY (owner_id, provider_id, kind, bucket_start)
);

INSERT INTO usage_buckets_new (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
  SELECT owner_id, provider_id, kind, bucket_start, attempts, updated_at FROM usage_buckets;

CREATE TABLE memories_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('profile', 'note')),
  text TEXT NOT NULL
    CHECK (length(text) >= 1 AND ((kind = 'note' AND length(text) <= 500)
                                  OR (kind = 'profile' AND length(text) <= 1500))),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= created_at)
);

INSERT INTO memories_new (id, owner_id, kind, text, revision, created_at, updated_at)
  SELECT id, owner_id, kind, text, revision, created_at, updated_at FROM memories;

CREATE TABLE turn_attachments_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  turn_id TEXT NOT NULL
    REFERENCES turns_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  owner_id TEXT NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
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

INSERT INTO turn_attachments_new (id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256,
                                  chars, text, stored)
  SELECT id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored
    FROM turn_attachments;

CREATE TABLE provider_keys_new (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  provider_id TEXT NOT NULL CHECK (provider_id IN ('openrouter')),
  ciphertext BLOB NOT NULL CHECK (length(ciphertext) BETWEEN 17 AND 1024),
  iv BLOB NOT NULL CHECK (length(iv) = 12),
  last4 TEXT NOT NULL CHECK (length(last4) = 4),
  provider_limit_micro_usd INTEGER DEFAULT NULL CHECK (provider_limit_micro_usd IS NULL OR provider_limit_micro_usd >= 0),
  provider_limit_remaining_micro_usd INTEGER DEFAULT NULL,
  provider_limit_reset TEXT DEFAULT NULL CHECK (provider_limit_reset IS NULL OR length(provider_limit_reset) <= 20),
  provider_limit_checked_at INTEGER NOT NULL CHECK (provider_limit_checked_at >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  UNIQUE (owner_id, provider_id),
  CHECK (updated_at >= created_at)
);

INSERT INTO provider_keys_new (id, owner_id, provider_id, ciphertext, iv, last4, provider_limit_micro_usd,
                               provider_limit_remaining_micro_usd, provider_limit_reset,
                               provider_limit_checked_at, created_at, updated_at, revision)
  SELECT id, owner_id, provider_id, ciphertext, iv, last4, provider_limit_micro_usd,
         provider_limit_remaining_micro_usd, provider_limit_reset,
         provider_limit_checked_at, created_at, updated_at, revision
    FROM provider_keys;

CREATE TABLE paid_policy_new (
  owner_id TEXT PRIMARY KEY NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  mode TEXT NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'ask', 'auto')),
  monthly_budget_micro_usd INTEGER NOT NULL DEFAULT 0
    CHECK (monthly_budget_micro_usd BETWEEN 0 AND 10000000000),
  daily_paid_call_cap INTEGER NOT NULL DEFAULT 0 CHECK (daily_paid_call_cap BETWEEN 0 AND 500),
  -- <= 20 entries {provider_id, model_id, prompt_price, completion_price, approved_at}; validated in the Worker.
  approved_models_json TEXT NOT NULL DEFAULT '[]'
    CHECK (json_valid(approved_models_json) AND json_type(approved_models_json) = 'array'
           AND json_array_length(approved_models_json) <= 20 AND length(approved_models_json) <= 16000),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0)
);

INSERT INTO paid_policy_new (owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap,
                             approved_models_json, updated_at, revision)
  SELECT owner_id, mode, monthly_budget_micro_usd, daily_paid_call_cap,
         approved_models_json, updated_at, revision
    FROM paid_policy;

CREATE TABLE paid_usage_buckets_new (
  owner_id TEXT NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  period TEXT NOT NULL
    CHECK ((length(period) = 13 AND period GLOB 'month:[0-9][0-9][0-9][0-9]-[0-9][0-9]')
        OR (length(period) = 14 AND period GLOB 'day:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
  reserved_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (reserved_micro_usd >= 0),
  recorded_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (recorded_micro_usd >= 0),
  calls INTEGER NOT NULL DEFAULT 0 CHECK (calls >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (owner_id, period)
);

INSERT INTO paid_usage_buckets_new (owner_id, period, reserved_micro_usd, recorded_micro_usd, calls, updated_at)
  SELECT owner_id, period, reserved_micro_usd, recorded_micro_usd, calls, updated_at FROM paid_usage_buckets;

CREATE TABLE paid_confirmations_new (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  owner_id TEXT NOT NULL
    REFERENCES owners_new (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  request_id TEXT NOT NULL CHECK (length(request_id) = 36),
  expires_at INTEGER NOT NULL CHECK (expires_at >= 0),
  used_at INTEGER DEFAULT NULL CHECK (used_at IS NULL OR used_at >= 0)
);

INSERT INTO paid_confirmations_new (token_hash, owner_id, request_id, expires_at, used_at)
  SELECT token_hash, owner_id, request_id, expires_at, used_at FROM paid_confirmations;

-- 2. Drop the old tables, children first ----------------------------------------------

DROP TABLE turn_attachments;
DROP TABLE paid_confirmations;
DROP TABLE paid_usage_buckets;
DROP TABLE paid_policy;
DROP TABLE provider_keys;
DROP TABLE memories;
DROP TABLE usage_buckets;
DROP TABLE turns;
DROP TABLE conversations;
DROP TABLE settings;
DROP TABLE owners;

-- 3. Rename the copies (parents first; references between copies follow the rename) ----

ALTER TABLE owners_new RENAME TO owners;
ALTER TABLE settings_new RENAME TO settings;
ALTER TABLE conversations_new RENAME TO conversations;
ALTER TABLE turns_new RENAME TO turns;
ALTER TABLE usage_buckets_new RENAME TO usage_buckets;
ALTER TABLE memories_new RENAME TO memories;
ALTER TABLE turn_attachments_new RENAME TO turn_attachments;
ALTER TABLE provider_keys_new RENAME TO provider_keys;
ALTER TABLE paid_policy_new RENAME TO paid_policy;
ALTER TABLE paid_usage_buckets_new RENAME TO paid_usage_buckets;
ALTER TABLE paid_confirmations_new RENAME TO paid_confirmations;

-- 4. Indexes (dropped with the old tables) plus the one-owner rule ------------------------

CREATE UNIQUE INDEX ux_owners_one_owner ON owners (role) WHERE role = 'owner';
CREATE INDEX idx_conversations_owner_recent
  ON conversations (owner_id, updated_at DESC, id DESC);
CREATE INDEX idx_turns_owner_status_created ON turns (owner_id, status, created_at);
CREATE UNIQUE INDEX ux_turns_one_active_per_owner
  ON turns (owner_id) WHERE status IN ('accepted', 'dispatching');
CREATE UNIQUE INDEX ux_memories_one_profile ON memories (owner_id) WHERE kind = 'profile';
CREATE INDEX idx_memories_owner ON memories (owner_id, kind, updated_at DESC);
CREATE INDEX idx_turn_attachments_owner ON turn_attachments (owner_id);
CREATE INDEX idx_paid_confirmations_owner_expires ON paid_confirmations (owner_id, expires_at);
