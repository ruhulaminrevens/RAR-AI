-- T29 (revision2, docs/05_Schema.md "task_events", "task_reports", "task_model_calls"): the
-- ordered task timeline, the final structured report and the per-task model-call ledger.
-- Additive only. Events are redacted and never hold secrets; at 500 events the task is
-- compacted into its snapshot (later task). Model-call IDs must not collide with Chat turn
-- request IDs: the reservation service checks both tables in the same batch.

CREATE TABLE task_events (
  task_id TEXT NOT NULL
    REFERENCES tasks (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  seq INTEGER NOT NULL CHECK (seq > 0),
  kind TEXT NOT NULL CHECK (length(kind) BETWEEN 1 AND 60 AND kind NOT GLOB '*[^a-z0-9_.]*'),
  payload_json TEXT NOT NULL
    CHECK (json_valid(payload_json) AND json_type(payload_json) = 'object'
           AND length(CAST(payload_json AS BLOB)) <= 8192),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  PRIMARY KEY (task_id, seq)
);

CREATE TABLE task_reports (
  task_id TEXT PRIMARY KEY NOT NULL
    REFERENCES tasks (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  schema_version INTEGER NOT NULL DEFAULT 1 CHECK (schema_version = 1),
  outcome TEXT NOT NULL CHECK (outcome IN ('completed', 'failed', 'cancelled', 'partial', 'unknown')),
  report_json TEXT NOT NULL
    CHECK (json_valid(report_json) AND json_type(report_json) = 'object'
           AND length(CAST(report_json AS BLOB)) <= 262144),
  -- Conservative combined serialized bytes of step receipts plus report (admission budget).
  evidence_bytes INTEGER NOT NULL DEFAULT 0 CHECK (evidence_bytes BETWEEN 0 AND 262144),
  created_at INTEGER NOT NULL CHECK (created_at >= 0)
);

CREATE TABLE task_model_calls (
  -- Companion call_id; disjoint from turns.request_id (checked by the reservation service).
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  task_id TEXT NOT NULL
    REFERENCES tasks (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  body_hash TEXT NOT NULL
    CHECK (length(body_hash) = 64 AND body_hash NOT GLOB '*[^0-9a-f]*'),
  fence INTEGER NOT NULL CHECK (fence >= 1),
  provider_id TEXT NOT NULL CHECK (provider_id IN ('openrouter', 'gemini', 'groq')),
  model_id TEXT NOT NULL CHECK (length(model_id) BETWEEN 1 AND 200),
  state TEXT NOT NULL DEFAULT 'reserved'
    CHECK (state IN ('reserved', 'dispatching', 'completed', 'failed', 'unknown')),
  result_json TEXT DEFAULT NULL
    CHECK (result_json IS NULL OR (json_valid(result_json) AND json_type(result_json) = 'object'
                                   AND length(CAST(result_json AS BLOB)) <= 32768)),
  error_code TEXT DEFAULT NULL CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 60),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  finished_at INTEGER DEFAULT NULL,
  CHECK (
    (state IN ('completed', 'failed', 'unknown') AND finished_at IS NOT NULL AND finished_at >= created_at)
    OR (state IN ('reserved', 'dispatching') AND finished_at IS NULL)
  ),
  CHECK (state <> 'completed' OR result_json IS NOT NULL),
  CHECK (state NOT IN ('failed', 'unknown') OR error_code IS NOT NULL)
);

CREATE INDEX idx_task_model_calls_task_created ON task_model_calls (task_id, created_at);
