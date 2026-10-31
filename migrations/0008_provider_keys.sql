-- 008 provider keys (docs/05_Schema.md revision6, ADR10 key vault, R32; T84).
-- Owner-entered paid-provider keys stored only as AES-256-GCM ciphertext; the
-- key-encryption key is the Worker secret KEY_ENCRYPTION_KEY, never in D1.
-- Expand-only: a new table. Nothing here is exported.

CREATE TABLE provider_keys (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  provider_id TEXT NOT NULL CHECK (provider_id IN ('openrouter')),
  ciphertext BLOB NOT NULL CHECK (length(ciphertext) BETWEEN 17 AND 1024),
  iv BLOB NOT NULL CHECK (length(iv) = 12),
  last4 TEXT NOT NULL CHECK (length(last4) = 4),
  provider_limit_micro_usd INTEGER DEFAULT NULL CHECK (provider_limit_micro_usd IS NULL OR provider_limit_micro_usd >= 0),
  provider_limit_remaining_micro_usd INTEGER DEFAULT NULL,
  provider_limit_reset TEXT DEFAULT NULL CHECK (provider_limit_reset IS NULL OR length(provider_limit_reset) <= 20),
  provider_limit_checked_at INTEGER NOT NULL CHECK (provider_limit_checked_at >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  UNIQUE (owner_id, provider_id),
  CHECK (updated_at >= created_at)
);
