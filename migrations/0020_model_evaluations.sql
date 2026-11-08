-- T105 (R38, 05_Schema.md revision8): one row per completed evaluation run of one model on one
-- versioned set. Scores and latencies only; prompts live in the repository (version + SHA-256),
-- answers are judged and dropped. failed_item_ids_json lists item IDs, never text. Additive only.

CREATE TABLE model_evaluations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  provider_id TEXT NOT NULL
    CHECK (provider_id IN ('openai', 'anthropic', 'gemini', 'deepseek', 'openrouter', 'groq')),
  model_id TEXT NOT NULL CHECK (length(model_id) BETWEEN 1 AND 128),
  task_class TEXT NOT NULL CHECK (task_class IN ('bangla_general', 'technical')),
  set_version TEXT NOT NULL CHECK (length(set_version) BETWEEN 1 AND 60),
  set_sha256 TEXT NOT NULL CHECK (length(set_sha256) = 64 AND set_sha256 NOT GLOB '*[^0-9a-f]*'),
  items INTEGER NOT NULL CHECK (items BETWEEN 1 AND 100),
  score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 1000),
  failures INTEGER NOT NULL CHECK (failures >= 0 AND failures <= items),
  provider_errors INTEGER NOT NULL CHECK (provider_errors >= 0 AND provider_errors <= failures),
  p50_ms INTEGER DEFAULT NULL CHECK (p50_ms IS NULL OR p50_ms >= 0),
  p95_ms INTEGER DEFAULT NULL CHECK (p95_ms IS NULL OR (p95_ms >= 0 AND p95_ms >= COALESCE(p50_ms, 0))),
  failed_item_ids_json TEXT NOT NULL
    CHECK (json_valid(failed_item_ids_json) AND json_type(failed_item_ids_json) = 'array'
           AND length(CAST(failed_item_ids_json AS BLOB)) <= 4096),
  approval_run_id TEXT NOT NULL CHECK (length(approval_run_id) = 36),
  run_at INTEGER NOT NULL CHECK (run_at >= 0),
  evidence_ref TEXT DEFAULT NULL CHECK (evidence_ref IS NULL OR length(evidence_ref) <= 300)
);

CREATE INDEX model_evaluations_model_class_time
  ON model_evaluations (provider_id, model_id, task_class, run_at);
