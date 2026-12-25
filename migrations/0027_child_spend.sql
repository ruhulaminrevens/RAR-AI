-- 0027 Child model spend (T163, ADR18; docs/05_Schema.md): the money reserved for the site bots' paid model,
-- per UTC month, so that RAR-AI itself stops them at the owner's monthly cap. Expand-only: one new table;
-- older code ignores it, so a code rollback keeps working. No question, answer or person is stored here.

CREATE TABLE child_spend (
  month INTEGER PRIMARY KEY NOT NULL CHECK (month >= 0),
  reserved_micro_usd INTEGER NOT NULL DEFAULT 0 CHECK (reserved_micro_usd >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);
