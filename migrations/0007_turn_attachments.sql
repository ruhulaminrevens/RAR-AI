-- 007 turn attachments (docs/05_Schema.md revision5 migration C2; R29 text now, R30 image metadata later).
-- Expand-only: a new table; older Workers keep working. Raw file bytes are never stored.

CREATE TABLE turn_attachments (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  turn_id TEXT NOT NULL
    REFERENCES turns (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 0 AND 2),
  kind TEXT NOT NULL CHECK (kind IN ('text', 'image')),
  name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  mime TEXT NOT NULL CHECK (mime IN (
    'text/plain', 'text/markdown', 'text/csv', 'application/pdf',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'image/jpeg')),
  bytes INTEGER NOT NULL CHECK (
    (kind = 'text' AND bytes BETWEEN 1 AND 10485760) OR (kind = 'image' AND bytes BETWEEN 1 AND 1572864)),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64 AND sha256 NOT GLOB '*[^0-9a-f]*'),
  chars INTEGER NOT NULL CHECK (chars >= 0),
  text TEXT DEFAULT NULL,
  stored INTEGER NOT NULL DEFAULT 0 CHECK (stored IN (0, 1)),
  UNIQUE (turn_id, ordinal),
  CHECK (
    (kind = 'text' AND text IS NOT NULL AND length(text) BETWEEN 1 AND 32000 AND chars = length(text) AND mime <> 'image/jpeg')
    OR (kind = 'image' AND text IS NULL AND chars = 0 AND stored = 0 AND mime = 'image/jpeg')
  )
);

CREATE INDEX idx_turn_attachments_owner ON turn_attachments (owner_id);
