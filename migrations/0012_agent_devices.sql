-- T29 (revision2, docs/05_Schema.md "devices", "pairing_requests", "device_policies"):
-- paired Windows executors, the pairing bootstrap and the server-side policy ceiling.
-- Additive only: no existing table is rebuilt. Raw device tokens and pairing secrets are
-- never stored, only their SHA-256 (lowercase hex). Absolute paths never reach the cloud:
-- manifests and rules carry workspace IDs, labels and schema hashes.
-- Limits enforced by the admission statements in worker/src/repositories/agent/*.ts, not by
-- the schema: at most 3 active devices per user and 3 unexpired pending pairings overall.

CREATE TABLE devices (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  name TEXT NOT NULL CHECK (name = trim(name) AND length(name) BETWEEN 1 AND 60),
  platform TEXT NOT NULL CHECK (platform = 'windows'),
  credential_hash TEXT NOT NULL UNIQUE
    CHECK (length(credential_hash) = 64 AND credential_hash NOT GLOB '*[^0-9a-f]*'),
  credential_prefix TEXT NOT NULL CHECK (length(credential_prefix) = 8),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  manifest_json TEXT NOT NULL
    CHECK (json_valid(manifest_json) AND json_type(manifest_json) = 'object'
           AND length(CAST(manifest_json AS BLOB)) <= 16384),
  local_policy_revision INTEGER NOT NULL DEFAULT 0 CHECK (local_policy_revision >= 0),
  last_seen_at INTEGER DEFAULT NULL CHECK (last_seen_at IS NULL OR last_seen_at >= 0),
  local_stop INTEGER NOT NULL DEFAULT 0 CHECK (local_stop IN (0, 1)),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  revoked_at INTEGER DEFAULT NULL,
  CHECK ((status = 'revoked') = (revoked_at IS NOT NULL)),
  CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  -- Supports the composite ownership foreign keys from device_policies and tasks.
  UNIQUE (owner_id, id)
);

CREATE INDEX idx_devices_owner_status ON devices (owner_id, status);

CREATE TABLE pairing_requests (
  -- Opaque random handle (>= 128 bits, base64url); never the only credential.
  id TEXT PRIMARY KEY NOT NULL
    CHECK (length(id) BETWEEN 22 AND 64 AND id NOT GLOB '*[^A-Za-z0-9_-]*'),
  secret_hash TEXT NOT NULL UNIQUE
    CHECK (length(secret_hash) = 64 AND secret_hash NOT GLOB '*[^0-9a-f]*'),
  device_name TEXT NOT NULL
    CHECK (device_name = trim(device_name) AND length(device_name) BETWEEN 1 AND 60),
  fingerprint TEXT NOT NULL CHECK (length(fingerprint) BETWEEN 1 AND 128),
  manifest_hash TEXT NOT NULL
    CHECK (length(manifest_hash) = 64 AND manifest_hash NOT GLOB '*[^0-9a-f]*'),
  -- Set only by the verified owner's confirmation.
  owner_id TEXT DEFAULT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  -- Assigned once at exchange.
  device_id TEXT DEFAULT NULL
    REFERENCES devices (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  state TEXT NOT NULL DEFAULT 'pending'
    CHECK (state IN ('pending', 'confirmed', 'exchanged', 'expired', 'rejected')),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  expires_at INTEGER NOT NULL,
  confirmed_at INTEGER DEFAULT NULL,
  exchanged_at INTEGER DEFAULT NULL,
  CHECK (expires_at > created_at AND expires_at <= created_at + 300000),
  CHECK (state <> 'pending' OR (owner_id IS NULL AND confirmed_at IS NULL)),
  CHECK (state NOT IN ('confirmed', 'exchanged') OR (owner_id IS NOT NULL AND confirmed_at IS NOT NULL)),
  CHECK (confirmed_at IS NULL OR confirmed_at >= created_at),
  CHECK ((state = 'exchanged') = (exchanged_at IS NOT NULL)),
  CHECK ((state = 'exchanged') = (device_id IS NOT NULL)),
  CHECK (exchanged_at IS NULL OR exchanged_at >= confirmed_at)
);

CREATE INDEX idx_pairing_state_expires ON pairing_requests (state, expires_at);

CREATE TABLE device_policies (
  device_id TEXT PRIMARY KEY NOT NULL,
  owner_id TEXT NOT NULL,
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  -- Version of the local ceiling this policy was reviewed against.
  local_revision INTEGER NOT NULL CHECK (local_revision >= 0),
  -- Approved workspace IDs, tool IDs, read/write-new subtrees, HTTPS origins, recipe IDs,
  -- provider set and data categories. Validated against the strict schema in the Worker.
  rules_json TEXT NOT NULL
    CHECK (json_valid(rules_json) AND json_type(rules_json) = 'object'
           AND length(CAST(rules_json AS BLOB)) <= 16384),
  updated_at INTEGER NOT NULL CHECK (updated_at >= 0),
  FOREIGN KEY (owner_id, device_id)
    REFERENCES devices (owner_id, id) ON DELETE CASCADE ON UPDATE RESTRICT
);
