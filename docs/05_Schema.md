# 05 — Data schema, integrity and authorization

Design only; no tables or migrations created. Database: Cloudflare D1 managed SQLite-compatible engine. Exact observed SQLite version: VERIFICATION REQUIRED at T00. D1 native foreign keys enforced; native RLS not available, so Worker repositories enforce owner predicates on every read/write.

## Type conventions

TEXT UUIDs generated server-side except idempotent conversation/request IDs validated from browser. Timestamps INTEGER UTC Unix milliseconds, never local text dates. Booleans represented0/1 if introduced, none needed below. All fields NOT NULL unless explicitly nullable. Defaults listed explicitly; “supplied” means no SQL default. Bounds use Unicode character count for product text and UTF-8 byte count for payload totals. UUID canonical lowercase format checked by API; database length/uniqueness constraints still required.

```mermaid
erDiagram
    OWNERS ||--|| SETTINGS : has
    OWNERS ||--o{ CONVERSATIONS : owns
    OWNERS ||--o{ USAGE_BUCKETS : reserves
    CONVERSATIONS ||--o{ TURNS : contains
    TURNS o|--o{ TURNS : retries
```

## owners

Singleton provisioned by operator after verified identity. No auto-registration.

| Column | Type/default | Constraints/purpose |
|---|---|---|
| id | TEXT supplied | PK, UUID |
| access_sub | TEXT supplied | UNIQUE; nonempty; matches configured verified JWT sub |
| singleton_key | INTEGER default1 | UNIQUE CHECK=1 ensures one owner |
| lease_request_id | TEXT nullable default NULL | UUID of active dispatch; deliberately not FK to avoid acceptance circular dependency; validate in guarded batch |
| lease_expires_at | INTEGER nullable default NULL | Both lease fields null or both present; >=0 |
| created_at | INTEGER supplied | >=0 |

Lease valid only if expires_at > now; never interpreted as identity/session. No password, API key, JWT or session cookie persisted. Operator resets identity only through reviewed maintenance; cannot edit via browser.

## settings

| Column | Type/default | Constraints |
|---|---|---|
| owner_id | TEXT supplied | PK and FK owners.id ON DELETE CASCADE ON UPDATE RESTRICT |
| theme | TEXT default 'system' | CHECK IN('system','light','dark') |
| locale | TEXT default 'bn' | CHECK IN('bn','en') |
| revision | INTEGER default0 | >=0 |
| updated_at | INTEGER supplied | >=0 |

One row per owner; created during provisioning. Preferences are server-authoritative, cached only in memory. Default Bengali is an assumption adjustable on Settings.

## conversations

| Column | Type/default | Constraints |
|---|---|---|
| id | TEXT supplied | PK, UUID |
| owner_id | TEXT supplied | FK owners.id CASCADE/RESTRICT; immutable |
| title | TEXT default 'New chat' | trimmed length1..120 |
| revision | INTEGER default0 | >=0, increment acceptance, terminal transition and rename |
| created_at | INTEGER supplied | >=0 |
| updated_at | INTEGER supplied | >=created_at |

Unique(owner_id,id) supports composite ownership FK from turns. Index(owner_id,updated_at DESC,id DESC) for stable recent-list cursor. Title search uses bounded LIKE with escaped percent/underscore/backslash and owner filter; no full-text index needed at100 conversations. No soft-delete or archive states.

## turns

A turn stores one user prompt and one assistant attempt together; no separate messages table or tool messages in MVP.

| Column | Type/default | Constraints/purpose |
|---|---|---|
| id | TEXT supplied | PK UUID; public turn ID |
| request_id | TEXT supplied | UNIQUE, validated UUID; idempotency across devices |
| owner_id | TEXT supplied | composite FK (owner_id,conversation_id) -> conversations(owner_id,id), ON DELETE CASCADE / UPDATE RESTRICT |
| conversation_id | TEXT supplied | also indexed through order index |
| ordinal | INTEGER supplied | >0; UNIQUE(conversation_id,ordinal); order independent of clock |
| input_text | TEXT supplied | trimmed nonblank, length<=12,000 |
| output_text | TEXT default '' | length<=32,000; completed requires nonempty |
| requested_model | TEXT supplied | nonempty length<=200; policy checked outside DB against live registry |
| actual_model | TEXT nullable NULL | length<=200 if present; informational, never trusted as future allowlist entry |
| status | TEXT default 'accepted' | CHECK IN('accepted','dispatching','completed','failed','interrupted') |
| error_code | TEXT nullable NULL | safe canonical code only; failed/interrupted requires code |
| retry_of | TEXT nullable NULL | self-FK turns.id ON DELETE SET NULL ON UPDATE RESTRICT; repository enforces same conversation and owner |
| created_at | INTEGER supplied | >=0 |
| finished_at | INTEGER nullable NULL | terminal states require >=created_at; active states require NULL |

Indexes: (conversation_id,ordinal DESC) supplies bounded page/context retrieval; (owner_id,status,created_at) locates stale active attempts. UNIQUE request_id is the idempotency index. Logical invariant at most one active turn per owner, enforced by singleton lease and guarded acceptance batch, with a partial UNIQUE(owner_id) WHERE status IN('accepted','dispatching') where D1 compatibility confirms support. If partial-index support fails verification, resolve equivalent enforcement in T03 before proceeding. Output cap stops collection beyond32,000 chars; mark interrupted/OUTPUT_LIMIT without pretending completion. Retried input stored independently and counted as another provider attempt.

## usage_buckets

| Column | Type/default | Constraints |
|---|---|---|
| owner_id | TEXT supplied | FK owners.id CASCADE/RESTRICT |
| kind | TEXT supplied | CHECK IN('day','minute') |
| bucket_start | INTEGER supplied | UTC bucket start ms, nonnegative; normalized by backend |
| attempts | INTEGER default0 | >=0 |
| updated_at | INTEGER supplied | >=bucket_start |

Composite PK(owner_id,kind,bucket_start); same PK index supports lookup and retention. Day and minute rows increment on accepted reservation, atomically with lease/turn. Reject at configured caps; never decrement on provider failure. This is app-local accounting, not source of truth for remaining OpenRouter quota. Cleanup older30days in batches<=100 after an authenticated request; no history cleanup without owner action.

## State and transaction invariants

Allowed turn transitions: accepted -> dispatching -> completed/failed/interrupted; accepted -> failed/interrupted; completed/failed/interrupted terminal. Transition guards include current state, owner and matching lease. Dispatch to provider only after acceptance batch commits and dispatching transition succeeds. Duplicate request_id with same normalized body returns original turn, never runs inference; mismatch returns409 even if original completed. Compare body against stored input/model/conversation/retry_of; current revision need not match on replay of an already accepted identical request.

Acceptance batch: stale recovery if lease expired (mark prior active interrupted); compare conversation revision; reserve lease; allocate ordinal; insert turn; increment conversation revision/updated_at; increment quota buckets. All guarded writes must belong to same winning operation, with rollback on statement constraint failure. Validate actual D1 batch semantics in T03 with concurrent tests, not just mocked SQL. Do not issue external request from inside SQL transaction. Terminal batch finalizes turn, increments conversation revision and releases only matching lease. Unmatched finalization cannot overwrite winner.

Rename uses revision compare-and-set. Deletion requires owned revision and no active lease for that conversation; deletes turns via cascade. Usage metadata retained on conversation deletion so delete cannot reset quota. Clearing all conversations does not delete owner/settings/usage. Import runs one atomic batch within verified binding limits, mapping new conversation/turn UUIDs, statuses terminal only, retry_of NULL. Enforce total exportability cap and no active generation before import. Export executes consistent owned snapshot including settings and terminal turns; excludes active turns explicitly. See TRD request bounds.

## Authorization matrix

| Entity/operation | Anonymous / non-owner | Owner API | Operator |
|---|---|---|---|
| owners | none | read via sanitized /me; no direct CRUD | provision/reset during maintenance |
| settings | none | read/update own | restore backup |
| conversations | none | create/read/rename/delete own | controlled recovery only |
| turns | none | create through generation/import; read own; cancel active; no arbitrary edit | controlled recovery only |
| usage_buckets | none | sanitized aggregate read only | configure limits; inspect safe counts |

Every repository takes verified owner_id as a trusted argument. Never derive owner_id from request JSON/cursor/import. Query conversation by both id and owner_id; turn lookup joins owned conversation; nonexistent and other-owned IDs return identical404. JWT sub checked against deployment config and owners row; no identity switch via client. Privileged D1 binding is only in Worker; no browser database access and no RLS simulation solely in UI. No multi-tenancy beyond explicit owner boundary; a future multi-user version needs a new review.

## Retention, privacy and audit

History until explicit hard delete. Import/export contains readable text; no tokens or model secrets. Encrypted infrastructure/operator backups handled outside repo; no end-to-end encryption claim. Prompt/output not in audit logs. Safe operational events include request ID, route template, duration and error category in Worker logs; no persisted audit table needed. Request IDs are not authentication credentials. Records in managed provider backups may outlive deletion until retention expires; disclose chosen provider retention at deployment.

## Migration and recovery ordering

Planned migrations: 001 owners/settings; 002 conversations; 003 turns/indexes; 004 usage buckets. These are descriptions only; no SQL files generated now. Insert singleton owner/settings via secure setup separate from migration source. For upgrades, add nullable/defaulted fields before deploying readers; backfill bounded batches; enforce constraints only after validation. Verify D1 foreign-key behavior, constraints and atomic batches in staging. Rollback prefers prior code against compatible schema; destructive changes require verified backup and explicit migration review. Restore backup to a new DB, verify owner mapping, counts, Unicode fidelity and turn state, then switch binding. Never overwrite production to test restore.

Example logical record: conversation title 'বাংলা প্রশ্ন', revision2, one completed turn ordinal1; initial acceptance increments revision0->1 and completion1->2. No real personal chats or identity values are included in documents.
