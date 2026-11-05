-- T90 (ADR11 "Leases and quota", R34): account-wide free pool and concurrency for the owner
-- plus invited members. Additive only: no existing table is rebuilt.
--
-- account_settings: one row, owner-editable in the admin panel.
--   free_daily_pool: OpenRouter free answers per UTC day for the whole account; the Worker
--     also caps it at the configured DAILY_ATTEMPT_LIMIT (<= 45, the verified provider limit
--     without purchased credits). Members' daily_free_limit values must sum to <= the pool;
--     the remainder is the owner's.
--   max_concurrent_generations: live model-call leases across all people (1-3).
-- account_usage_buckets: free/paid attempts of everyone together, per provider, kind and
--   bucket. No foreign key to owners, so deleting a member never gives today's pool back.

CREATE TABLE account_settings (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  free_daily_pool INTEGER NOT NULL DEFAULT 45 CHECK (free_daily_pool BETWEEN 1 AND 1000),
  max_concurrent_generations INTEGER NOT NULL DEFAULT 3 CHECK (max_concurrent_generations BETWEEN 1 AND 3),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);

INSERT INTO account_settings (id, updated_at) VALUES (1, 0);

CREATE TABLE account_usage_buckets (
  provider_id TEXT NOT NULL CHECK (provider_id IN ('openrouter', 'gemini', 'groq')),
  kind TEXT NOT NULL CHECK (kind IN ('day', 'minute')),
  bucket_start INTEGER NOT NULL CHECK (bucket_start >= 0),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= bucket_start),
  PRIMARY KEY (provider_id, kind, bucket_start)
);

-- Today's and recent attempts already recorded per person count toward the account from the start.
INSERT INTO account_usage_buckets (provider_id, kind, bucket_start, attempts, updated_at)
  SELECT provider_id, kind, bucket_start, SUM(attempts), MAX(updated_at)
    FROM usage_buckets
   GROUP BY provider_id, kind, bucket_start;
