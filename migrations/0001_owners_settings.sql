-- 001 owners/settings (docs/05_Schema.md). Owner rows are provisioned by the
-- operator setup script (T04), never by migrations or public signup.

CREATE TABLE owners (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  access_sub TEXT NOT NULL UNIQUE CHECK (length(access_sub) > 0),
  singleton_key INTEGER NOT NULL DEFAULT 1 UNIQUE CHECK (singleton_key = 1),
  -- Shared Chat/Agent model-call lease. Not a FK to avoid an acceptance cycle.
  lease_request_id TEXT DEFAULT NULL CHECK (lease_request_id IS NULL OR length(lease_request_id) = 36),
  lease_expires_at INTEGER DEFAULT NULL CHECK (lease_expires_at IS NULL OR lease_expires_at >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  CHECK ((lease_request_id IS NULL) = (lease_expires_at IS NULL))
);

CREATE TABLE settings (
  owner_id TEXT PRIMARY KEY NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  theme TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('system', 'light', 'dark')),
  locale TEXT NOT NULL DEFAULT 'bn' CHECK (locale IN ('bn', 'en')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0)
);
