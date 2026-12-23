-- 0024 Profile photo (T149; docs/05_Schema.md). Expand-only: one new table, no rebuild, no existing row
-- changes. One small square JPEG per person, shown only to that person. Older code ignores the table, so
-- a code rollback keeps working on this schema.

CREATE TABLE profile_photos (
  owner_id TEXT PRIMARY KEY NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  jpeg BLOB NOT NULL CHECK (typeof(jpeg) = 'blob' AND length(jpeg) BETWEEN 4 AND 65536),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);
