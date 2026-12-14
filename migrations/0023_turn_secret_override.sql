-- 0023 Chat secret protection (T128a, owner approval 2026-12-14; docs/CHAT_SECRET_PROTECTION_DESIGN.md).
-- Expand-only, no rebuild. turns gains secret_override: NULL for an ordinary turn, otherwise a JSON
-- array of the Confirm-tier kinds the person confirmed were not secrets before sending, e.g.
-- ["card_number"]. Kinds only: never the text, a span, a hash or a count. Older code ignores the
-- column, so a code rollback to 31971e7 or later keeps working on this schema.

ALTER TABLE turns ADD COLUMN secret_override TEXT DEFAULT NULL
  CHECK (secret_override IS NULL
         OR (json_valid(secret_override) AND json_type(secret_override) = 'array'
             AND json_array_length(secret_override) BETWEEN 1 AND 3
             AND length(secret_override) <= 80));
