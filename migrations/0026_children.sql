-- 0026 Children (T152; docs/05_Schema.md): site bots that may ask RAR-AI. Expand-only: two new tables and
-- one new column that is off for every existing note. Older code ignores all three, so a code rollback
-- keeps working. No question, answer or person of a child is ever stored here.

CREATE TABLE children (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) BETWEEN 2 AND 40),
  enabled INTEGER NOT NULL DEFAULT 0 CHECK (enabled IN (0, 1)),
  daily_limit INTEGER NOT NULL DEFAULT 30 CHECK (daily_limit BETWEEN 1 AND 200),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

-- AI calls per child and UTC day; rows older than 30 days are removed.
CREATE TABLE child_usage (
  child_id TEXT NOT NULL REFERENCES children (id) ON DELETE CASCADE,
  day INTEGER NOT NULL CHECK (day >= 0),
  attempts INTEGER NOT NULL CHECK (attempts >= 0),
  PRIMARY KEY (child_id, day)
);

ALTER TABLE knowledge_notes ADD COLUMN shared INTEGER NOT NULL DEFAULT 0 CHECK (shared IN (0, 1));
