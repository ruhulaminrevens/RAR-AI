-- 0025 Knowledge notes (T151; docs/05_Schema.md). Expand-only: one new table, no rebuild, no existing row
-- changes. Titled notes a person writes about their own projects, websites and work rules; only the few
-- that match a question are sent with it. Older code ignores the table, so a code rollback keeps working.

CREATE TABLE knowledge_notes (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  title TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 120),
  body TEXT NOT NULL CHECK (length(body) BETWEEN 1 AND 2000),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

-- A note is addressed by its title: saving the same title again replaces the text.
CREATE UNIQUE INDEX ux_knowledge_notes_title ON knowledge_notes (owner_id, title);
