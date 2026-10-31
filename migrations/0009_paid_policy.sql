-- 009 paid policy, paid usage buckets, confirmation tokens and turn billing fields
-- (docs/05_Schema.md revision6, ADR10 eligibility and routing, R32; T85).
-- Expand-only: three new owner-scoped tables and four defaulted turn columns.
-- Nothing here is exported; existing turns become billing_mode 'free'.

CREATE TABLE paid_policy (
  owner_id TEXT PRIMARY KEY NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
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

-- period is 'month:YYYY-MM' or 'day:YYYY-MM-DD' (UTC). reserved_micro_usd is the committed
-- total (open worst-case reservations plus recorded costs) that the budget guard reads.
CREATE TABLE paid_usage_buckets (
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  period TEXT NOT NULL
    CHECK ((length(period) = 13 AND period GLOB 'month:[0-9][0-9][0-9][0-9]-[0-9][0-9]')
        OR (length(period) = 14 AND period GLOB 'day:[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]')),
  reserved_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (reserved_micro_usd >= 0),
  recorded_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (recorded_micro_usd >= 0),
  calls INTEGER NOT NULL DEFAULT 0 CHECK (calls >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (owner_id, period)
);

-- Ask-mode confirmation tokens: only the SHA-256 of the token is stored; single use.
CREATE TABLE paid_confirmations (
  token_hash TEXT PRIMARY KEY NOT NULL CHECK (length(token_hash) = 64),
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  request_id TEXT NOT NULL CHECK (length(request_id) = 36),
  expires_at INTEGER NOT NULL CHECK (expires_at >= 0),
  used_at INTEGER DEFAULT NULL CHECK (used_at IS NULL OR used_at >= 0)
);

CREATE INDEX idx_paid_confirmations_owner_expires ON paid_confirmations (owner_id, expires_at);

ALTER TABLE turns ADD COLUMN billing_mode TEXT NOT NULL DEFAULT 'free'
  CHECK (billing_mode IN ('free', 'paid'));
ALTER TABLE turns ADD COLUMN estimate_micro_usd INTEGER DEFAULT NULL
  CHECK (estimate_micro_usd IS NULL OR estimate_micro_usd >= 0);
ALTER TABLE turns ADD COLUMN actual_micro_usd INTEGER DEFAULT NULL
  CHECK (actual_micro_usd IS NULL OR actual_micro_usd >= 0);
-- Reserved by revision6 for a paid attempt stored as its own turn. ADR10's same-turn switch keeps
-- one row, so T85 leaves it NULL; the column exists so the schema matches 05_Schema.md.
ALTER TABLE turns ADD COLUMN paid_attempt_of TEXT DEFAULT NULL
  REFERENCES turns (id) ON DELETE SET NULL ON UPDATE RESTRICT;
