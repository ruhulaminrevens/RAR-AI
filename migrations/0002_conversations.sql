-- 002 conversations (docs/05_Schema.md). Hard delete only; no archive state.

CREATE TABLE conversations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  title TEXT NOT NULL DEFAULT 'New chat'
    CHECK (title = trim(title) AND length(title) BETWEEN 1 AND 120),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= created_at),
  -- Supports the composite ownership FK from turns.
  UNIQUE (owner_id, id)
);

-- Stable recent-list cursor: updated_at desc, id desc.
CREATE INDEX idx_conversations_owner_recent
  ON conversations (owner_id, updated_at DESC, id DESC);
