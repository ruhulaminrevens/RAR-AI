-- 0021 per-provider monthly caps inside the paid budget (ADR10 amendment 2026-11-10, R32, T87b).
-- Expand-only. paid_policy gains provider_caps_json: {family: micro-USD per calendar month (UTC)},
-- where family is the part of an OpenRouter model ID before "/" (anthropic, openai, ...). A family
-- with no entry has cap 0 and is refused. Existing rows and new rows default to USD 5 each for
-- anthropic and openai. paid_family_usage counts committed and recorded micro-USD per family and
-- month, settled together with paid_usage_buckets. Nothing here is exported.

ALTER TABLE paid_policy ADD COLUMN provider_caps_json TEXT NOT NULL
  DEFAULT '{"anthropic":5000000,"openai":5000000}'
  CHECK (json_valid(provider_caps_json) AND json_type(provider_caps_json) = 'object'
         AND length(provider_caps_json) <= 2000);

CREATE TABLE paid_family_usage (
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  family TEXT NOT NULL CHECK (length(family) BETWEEN 1 AND 40 AND family NOT GLOB '*[^a-z0-9._-]*'),
  period TEXT NOT NULL
    CHECK (length(period) = 13 AND period GLOB 'month:[0-9][0-9][0-9][0-9]-[0-9][0-9]'),
  reserved_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (reserved_micro_usd >= 0),
  recorded_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (recorded_micro_usd >= 0),
  calls INTEGER NOT NULL DEFAULT 0 CHECK (calls >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (owner_id, family, period)
);
