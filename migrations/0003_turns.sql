-- 003 turns/indexes (docs/05_Schema.md). One prompt + one assistant attempt per row.

CREATE TABLE turns (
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
    REFERENCES turns (id) ON DELETE SET NULL ON UPDATE RESTRICT,
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  finished_at INTEGER DEFAULT NULL,
  FOREIGN KEY (owner_id, conversation_id)
    REFERENCES conversations (owner_id, id) ON DELETE CASCADE ON UPDATE RESTRICT,
  -- Order independent of clock; also serves (conversation_id, ordinal DESC) paging.
  UNIQUE (conversation_id, ordinal),
  CHECK (status <> 'completed' OR length(output_text) > 0),
  CHECK (status NOT IN ('failed', 'interrupted') OR error_code IS NOT NULL),
  CHECK (
    (status IN ('accepted', 'dispatching') AND finished_at IS NULL)
    OR (status IN ('completed', 'failed', 'interrupted') AND finished_at IS NOT NULL AND finished_at >= created_at)
  )
);

-- Locates stale active attempts for lease recovery.
CREATE INDEX idx_turns_owner_status_created ON turns (owner_id, status, created_at);

-- At most one active turn per owner (defence in depth beside the owner lease).
CREATE UNIQUE INDEX ux_turns_one_active_per_owner
  ON turns (owner_id) WHERE status IN ('accepted', 'dispatching');
