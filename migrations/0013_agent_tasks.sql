-- T29 (revision2, docs/05_Schema.md "tasks" plus the durable recovery fields): one durable
-- Agent task per owner command, pinned to one paired device. Additive only.
-- Execution state is separate from Chat; model calls still share the per-user lease in owners.
-- Admission limits (10 queued/waiting, 50 stored per user) live in the admission statement in
-- worker/src/repositories/agent/tasks.ts; one occupied task per user is the partial unique
-- index below. A device referenced by a task cannot be deleted (revocation is a status).

CREATE TABLE tasks (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL
    REFERENCES owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  device_id TEXT NOT NULL,
  request_id TEXT NOT NULL UNIQUE CHECK (length(request_id) = 36),
  request_hash TEXT NOT NULL
    CHECK (length(request_hash) = 64 AND request_hash NOT GLOB '*[^0-9a-f]*'),
  command TEXT NOT NULL
    CHECK (length(trim(command, ' ' || char(9, 10, 13))) > 0 AND length(command) <= 6000),
  workspace_id TEXT NOT NULL CHECK (length(workspace_id) BETWEEN 1 AND 120),
  provider_id TEXT NOT NULL CHECK (provider_id IN ('openrouter', 'gemini', 'groq')),
  model_id TEXT NOT NULL CHECK (length(model_id) BETWEEN 1 AND 200),
  -- Immutable provider/workspace/tool/data/budget scope snapshot taken at creation.
  scope_json TEXT NOT NULL
    CHECK (json_valid(scope_json) AND json_type(scope_json) = 'object'
           AND length(CAST(scope_json AS BLOB)) <= 16384),
  title TEXT NOT NULL CHECK (title = trim(title) AND length(title) BETWEEN 1 AND 120),
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'waiting_device', 'running', 'needs_input', 'paused_budget',
                      'cancelling', 'completed', 'failed', 'cancelled')),
  phase TEXT DEFAULT NULL
    CHECK (phase IS NULL OR phase IN ('planning', 'executing', 'verifying', 'reporting')),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  plan_revision INTEGER NOT NULL DEFAULT 0 CHECK (plan_revision >= 0),
  policy_revision INTEGER NOT NULL CHECK (policy_revision >= 0),
  fence INTEGER NOT NULL DEFAULT 0 CHECK (fence >= 0),
  lease_expires_at INTEGER DEFAULT NULL CHECK (lease_expires_at IS NULL OR lease_expires_at >= 0),
  model_attempts INTEGER NOT NULL DEFAULT 0 CHECK (model_attempts BETWEEN 0 AND 8),
  tool_attempts INTEGER NOT NULL DEFAULT 0 CHECK (tool_attempts BETWEEN 0 AND 12),
  active_ms INTEGER NOT NULL DEFAULT 0 CHECK (active_ms BETWEEN 0 AND 900000),
  reconciliation_required INTEGER NOT NULL DEFAULT 0 CHECK (reconciliation_required IN (0, 1)),
  error_code TEXT DEFAULT NULL CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 60),
  -- Next task_events.seq is event_seq + 1; allocated in the same batch as the transition.
  event_seq INTEGER NOT NULL DEFAULT 0 CHECK (event_seq >= 0),
  -- Idempotent claim replay (POST /device/claim {claim_id}).
  last_claim_id TEXT DEFAULT NULL UNIQUE CHECK (last_claim_id IS NULL OR length(last_claim_id) = 36),
  -- Server-side active_ms accounting on renew/pause/finalize.
  active_interval_started_at INTEGER DEFAULT NULL
    CHECK (active_interval_started_at IS NULL OR active_interval_started_at >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  started_at INTEGER DEFAULT NULL CHECK (started_at IS NULL OR started_at >= created_at),
  finished_at INTEGER DEFAULT NULL,
  FOREIGN KEY (owner_id, device_id)
    REFERENCES devices (owner_id, id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  UNIQUE (owner_id, id),
  CHECK (updated_at >= created_at),
  -- A phase exists only while the task occupies the owner's slot.
  CHECK (phase IS NULL OR status IN ('running', 'needs_input', 'paused_budget', 'cancelling')),
  -- The 60 s execution lease exists exactly while running or cancelling.
  CHECK ((status IN ('running', 'cancelling')) = (lease_expires_at IS NOT NULL)),
  CHECK (active_interval_started_at IS NULL OR status IN ('running', 'cancelling')),
  -- Only a claimed task (fence >= 1) can run, be cancelling or complete.
  CHECK (status NOT IN ('running', 'cancelling', 'completed') OR fence >= 1),
  CHECK (
    (status IN ('completed', 'failed', 'cancelled') AND finished_at IS NOT NULL AND finished_at >= created_at
       AND (started_at IS NULL OR finished_at >= started_at))
    OR (status NOT IN ('completed', 'failed', 'cancelled') AND finished_at IS NULL)
  ),
  CHECK (status <> 'completed' OR started_at IS NOT NULL),
  CHECK (status <> 'failed' OR error_code IS NOT NULL)
);

CREATE INDEX idx_tasks_owner_recent ON tasks (owner_id, created_at DESC, id DESC);
CREATE INDEX idx_tasks_device_status_created ON tasks (device_id, status, created_at);
CREATE UNIQUE INDEX ux_tasks_one_occupied_per_owner
  ON tasks (owner_id) WHERE status IN ('running', 'needs_input', 'paused_budget', 'cancelling');
