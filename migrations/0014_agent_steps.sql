-- T29 (revision2, docs/05_Schema.md "task_steps", "step_attempts", "approvals"): the
-- validated plan, every authorized attempt with its receipt, and owner action approvals.
-- Additive only. Ownership is the parent task's owner_id; repositories join through tasks.
-- Approvals are immutable apart from the single consumption timestamp (repository rule,
-- tested in tests/integration/agent-schema.test.ts).

CREATE TABLE task_steps (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  task_id TEXT NOT NULL
    REFERENCES tasks (id) ON DELETE CASCADE ON UPDATE RESTRICT,
  plan_revision INTEGER NOT NULL CHECK (plan_revision >= 1),
  ordinal INTEGER NOT NULL CHECK (ordinal BETWEEN 1 AND 12),
  tool_id TEXT NOT NULL
    CHECK (tool_id IN ('files.list', 'files.read_text', 'files.write_new', 'web.read_public',
                       'project.run_recipe')),
  args_json TEXT NOT NULL
    CHECK (json_valid(args_json) AND json_type(args_json) = 'object'
           AND length(CAST(args_json AS BLOB)) <= 16384),
  action_hash TEXT NOT NULL
    CHECK (length(action_hash) = 64 AND action_hash NOT GLOB '*[^0-9a-f]*'),
  -- Deterministic assertion descriptors from the versioned registry; never executable code.
  checks_json TEXT NOT NULL
    CHECK (json_valid(checks_json) AND json_type(checks_json) = 'array'
           AND length(CAST(checks_json AS BLOB)) <= 8192),
  status TEXT NOT NULL DEFAULT 'proposed'
    CHECK (status IN ('proposed', 'permitted', 'started', 'succeeded', 'failed', 'unknown', 'skipped')),
  error_code TEXT DEFAULT NULL CHECK (error_code IS NULL OR length(error_code) BETWEEN 1 AND 60),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL,
  CHECK (updated_at >= created_at),
  UNIQUE (task_id, id),
  -- Also serves the timeline order (task_id, plan_revision, ordinal).
  UNIQUE (task_id, plan_revision, ordinal)
);

CREATE TABLE step_attempts (
  -- Companion-generated attempt_id.
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  task_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  fence INTEGER NOT NULL CHECK (fence >= 1),
  action_hash TEXT NOT NULL
    CHECK (length(action_hash) = 64 AND action_hash NOT GLOB '*[^0-9a-f]*'),
  state TEXT NOT NULL DEFAULT 'authorized'
    CHECK (state IN ('authorized', 'started', 'succeeded', 'failed', 'unknown')),
  permit_expires_at INTEGER NOT NULL,
  -- Safe metadata only: tool summary, relative paths, evidence hashes; never credentials.
  receipt_json TEXT DEFAULT NULL
    CHECK (receipt_json IS NULL OR (json_valid(receipt_json) AND json_type(receipt_json) = 'object'
                                    AND length(CAST(receipt_json AS BLOB)) <= 65536)),
  receipt_hash TEXT DEFAULT NULL
    CHECK (receipt_hash IS NULL OR (length(receipt_hash) = 64 AND receipt_hash NOT GLOB '*[^0-9a-f]*')),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  finished_at INTEGER DEFAULT NULL,
  FOREIGN KEY (task_id, step_id)
    REFERENCES task_steps (task_id, id) ON DELETE CASCADE ON UPDATE RESTRICT,
  UNIQUE (step_id, id),
  CHECK (permit_expires_at > created_at AND permit_expires_at <= created_at + 30000),
  CHECK ((receipt_json IS NULL) = (receipt_hash IS NULL)),
  CHECK (
    (state IN ('succeeded', 'failed', 'unknown') AND finished_at IS NOT NULL AND finished_at >= created_at)
    OR (state IN ('authorized', 'started') AND finished_at IS NULL)
  ),
  CHECK (state <> 'succeeded' OR receipt_json IS NOT NULL)
);

CREATE INDEX idx_step_attempts_task_state ON step_attempts (task_id, state);

CREATE TABLE approvals (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  task_id TEXT NOT NULL,
  step_id TEXT NOT NULL,
  device_id TEXT NOT NULL
    REFERENCES devices (id) ON DELETE RESTRICT ON UPDATE RESTRICT,
  action_hash TEXT NOT NULL
    CHECK (length(action_hash) = 64 AND action_hash NOT GLOB '*[^0-9a-f]*'),
  plan_revision INTEGER NOT NULL CHECK (plan_revision >= 0),
  policy_revision INTEGER NOT NULL CHECK (policy_revision >= 0),
  decision TEXT NOT NULL CHECK (decision IN ('approved', 'rejected')),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  expires_at INTEGER NOT NULL,
  consumed_at INTEGER DEFAULT NULL,
  FOREIGN KEY (task_id, step_id)
    REFERENCES task_steps (task_id, id) ON DELETE CASCADE ON UPDATE RESTRICT,
  CHECK (expires_at > created_at AND expires_at <= created_at + 600000),
  CHECK (consumed_at IS NULL OR (decision = 'approved' AND consumed_at >= created_at
                                 AND consumed_at <= expires_at))
);

CREATE INDEX idx_approvals_step_action_expires ON approvals (step_id, action_hash, expires_at);
