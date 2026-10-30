-- 004 usage buckets (docs/05_Schema.md). App-local attempt accounting only;
-- never decremented on provider failure and never a source of truth for
-- the provider's remaining quota.

CREATE TABLE usage_buckets (
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  kind TEXT NOT NULL CHECK (kind IN ('day', 'minute')),
  bucket_start INTEGER NOT NULL CHECK (bucket_start >= 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= bucket_start),
  PRIMARY KEY (owner_id, kind, bucket_start)
);
