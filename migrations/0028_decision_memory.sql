-- T167: owner-controlled decision snapshots and feedback. Expand-only; older code ignores it.
CREATE TABLE decision_memory (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 36),
  owner_id TEXT NOT NULL REFERENCES owners(id) ON DELETE CASCADE ON UPDATE RESTRICT,
  draft_json TEXT NOT NULL CHECK (length(draft_json) BETWEEN 2 AND 10000 AND json_valid(draft_json)),
  result_json TEXT NOT NULL CHECK (length(result_json) BETWEEN 2 AND 4000 AND json_valid(result_json)),
  outcome TEXT NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending','helpful','not_helpful','uncertain')),
  feedback TEXT NOT NULL DEFAULT '' CHECK (length(feedback) <= 500),
  revision INTEGER NOT NULL DEFAULT 0 CHECK (revision >= 0),
  created_at INTEGER NOT NULL CHECK (created_at >= 0),
  updated_at INTEGER NOT NULL CHECK (updated_at >= created_at)
);
CREATE INDEX idx_decision_memory_owner_updated ON decision_memory(owner_id, updated_at DESC, id);
