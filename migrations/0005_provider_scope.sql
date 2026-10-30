-- 005 turns.provider_id + provider-scoped usage buckets (docs/05_Schema.md revision2).
-- Expand-style: add defaulted column; rebuild usage_buckets to widen its primary key.
-- No table references usage_buckets, so the rebuild cannot break foreign keys.

ALTER TABLE turns ADD COLUMN provider_id TEXT NOT NULL DEFAULT 'openrouter'
  CHECK (provider_id IN ('openrouter', 'gemini', 'groq'));

CREATE TABLE usage_buckets_v2 (
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  provider_id TEXT NOT NULL DEFAULT 'openrouter'
    CHECK (provider_id IN ('openrouter', 'gemini', 'groq')),
  kind TEXT NOT NULL CHECK (kind IN ('day', 'minute')),
  bucket_start INTEGER NOT NULL CHECK (bucket_start >= 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= bucket_start),
  PRIMARY KEY (owner_id, provider_id, kind, bucket_start)
);

INSERT INTO usage_buckets_v2 (owner_id, provider_id, kind, bucket_start, attempts, updated_at)
  SELECT owner_id, 'openrouter', kind, bucket_start, attempts, updated_at FROM usage_buckets;

DROP TABLE usage_buckets;
ALTER TABLE usage_buckets_v2 RENAME TO usage_buckets;
