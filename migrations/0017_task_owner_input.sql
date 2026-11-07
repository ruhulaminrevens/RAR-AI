-- Owner decision 2026-11-07 (T41b, R10/F09 "Respond"; docs/04_TRD.md POST /tasks/:id/input):
-- the owner's latest added instruction for a task, up to 6,000 characters like the command,
-- kept in its own column because task events are capped at 8 KiB. The model sees it next to
-- the command on the next run; it never runs anything by itself. Additive only.

ALTER TABLE tasks ADD COLUMN owner_input TEXT DEFAULT NULL
  CHECK (owner_input IS NULL OR (length(trim(owner_input, ' ' || char(9, 10, 13))) > 0
         AND length(owner_input) <= 6000));

ALTER TABLE tasks ADD COLUMN owner_input_at INTEGER DEFAULT NULL
  CHECK (owner_input_at IS NULL OR owner_input_at >= 0);
