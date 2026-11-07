-- T31 (ADR06 local ceiling): a companion that reports a different workspace manifest does not
-- replace the reviewed one. The new manifest waits here until the owner accepts it; accepting
-- can only narrow the device policy. Additive only.

ALTER TABLE devices ADD COLUMN pending_manifest_json TEXT DEFAULT NULL
  CHECK (pending_manifest_json IS NULL OR (json_valid(pending_manifest_json)
         AND json_type(pending_manifest_json) = 'object'
         AND length(CAST(pending_manifest_json AS BLOB)) <= 16384));
