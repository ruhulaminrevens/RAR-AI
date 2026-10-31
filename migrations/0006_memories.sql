-- 006 owner-controlled memory (docs/05_Schema.md revision5, R31; T77).
-- Expand-only: a defaulted settings column and a new table; older Workers keep working.

ALTER TABLE settings ADD COLUMN memory_enabled INTEGER NOT NULL DEFAULT 1
  CHECK (memory_enabled IN (0, 1));

CREATE TABLE memories (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('profile', 'note')),
  text TEXT NOT NULL
    CHECK (length(text) >= 1 AND ((kind = 'note' AND length(text) <= 500)
                                  OR (kind = 'profile' AND length(text) <= 1500))),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= created_at)
);

-- One profile per owner.
CREATE UNIQUE INDEX ux_memories_one_profile ON memories (owner_id) WHERE kind = 'profile';
CREATE INDEX idx_memories_owner ON memories (owner_id, kind, updated_at DESC);
