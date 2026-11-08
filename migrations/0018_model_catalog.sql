-- T98 (ADR12 "Inference plane", 05_Schema.md revision8): dated model catalog. One row per
-- (provider, model) with what the provider's official pages said and when they were read.
-- Prices are micro-USD per million tokens; NULL means unknown (never routable for paid use).
-- Rows older than 30 days, quarantined rows and rows without a recorded retention policy
-- are refused by worker/src/repositories/modelCatalog.ts for paid or P2 use (fail closed).
-- Content-free: no prompt, answer or key ever goes here. Additive only.

CREATE TABLE model_catalog (
  provider_id TEXT NOT NULL
    CHECK (provider_id IN ('openai', 'anthropic', 'gemini', 'deepseek', 'openrouter', 'groq')),
  model_id TEXT NOT NULL CHECK (length(model_id) BETWEEN 1 AND 128),
  capabilities_json TEXT NOT NULL
    CHECK (json_valid(capabilities_json) AND json_type(capabilities_json) = 'object'
           AND length(CAST(capabilities_json AS BLOB)) <= 4096),
  prompt_price_micro_usd INTEGER DEFAULT NULL
    CHECK (prompt_price_micro_usd IS NULL OR prompt_price_micro_usd BETWEEN 0 AND 1000000000),
  completion_price_micro_usd INTEGER DEFAULT NULL
    CHECK (completion_price_micro_usd IS NULL OR completion_price_micro_usd BETWEEN 0 AND 1000000000),
  retention_policy_json TEXT DEFAULT NULL
    CHECK (retention_policy_json IS NULL OR (json_valid(retention_policy_json)
           AND json_type(retention_policy_json) = 'object'
           AND length(CAST(retention_policy_json AS BLOB)) <= 4096)),
  checked_at INTEGER NOT NULL CHECK (checked_at >= 0),
  quarantined_at INTEGER DEFAULT NULL CHECK (quarantined_at IS NULL OR quarantined_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  PRIMARY KEY (provider_id, model_id)
);
