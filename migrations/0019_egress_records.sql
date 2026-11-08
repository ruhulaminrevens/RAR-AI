-- T103 (R36, ADR12 "Data classes and egress gate", 05_Schema.md revision8): one row per request
-- that leaves RAR-AI through the egress gate — class, provider, model, endpoint policy version,
-- size and SHA-256 of what was sent. Never content. P3 never leaves, so it can never appear.
-- channel 'manual_handoff' (R42) has no model and names the app in provider_id. Additive only.

CREATE TABLE egress_records (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL REFERENCES owners (id) ON DELETE CASCADE,
  task_id TEXT DEFAULT NULL CHECK (task_id IS NULL OR length(task_id) = 36),
  turn_id TEXT DEFAULT NULL CHECK (turn_id IS NULL OR length(turn_id) = 36),
  channel TEXT NOT NULL CHECK (channel IN ('api', 'manual_handoff')),
  data_class TEXT NOT NULL CHECK (data_class IN ('P0', 'P1', 'P2')),
  provider_id TEXT NOT NULL CHECK (length(provider_id) BETWEEN 1 AND 40),
  model_id TEXT DEFAULT NULL CHECK (model_id IS NULL OR length(model_id) BETWEEN 1 AND 128),
  endpoint_policy_version TEXT NOT NULL CHECK (length(endpoint_policy_version) BETWEEN 1 AND 200),
  bytes INTEGER NOT NULL CHECK (bytes >= 0),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  CHECK ((channel = 'api' AND model_id IS NOT NULL) OR (channel = 'manual_handoff' AND model_id IS NULL))
);

CREATE INDEX egress_records_owner_time ON egress_records (owner_id, created_at);
