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

Model-call lease valid only if lease_expires_at > now; shared by Chat turn request IDs and Agent call IDs, never interpreted as identity/session. A separate tasks lease/fence controls execution. No password, API key, JWT or session cookie persisted. Operator resets identity only through reviewed maintenance; cannot edit via browser.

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
| provider_id | TEXT default 'openrouter' | CHECK IN('openrouter','gemini','groq'); configured capability policy also required |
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

Revision2 adds provider_id TEXT NOT NULL default 'openrouter' CHECK IN('openrouter','gemini','groq'). Composite PK(owner_id,provider_id,kind,bucket_start); same PK index supports lookup and retention. Chat and Agent increment the same provider buckets; aggregate app caps are calculated across providers in the guarded reservation. Day and minute rows increment on accepted reservation, atomically with lease/turn. Reject at configured caps; never decrement on provider failure. This is app-local accounting, not source of truth for remaining OpenRouter quota. Cleanup older30days in batches<=100 after an authenticated request; no history cleanup without owner action.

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


## Chat + Personal Agent schema extension (revision2)

All original Chat tables remain; provider_id is added above. Provider registry/free-mode/model capabilities are deployment configuration and bounded cache, not browser-owned records. Device profiles, tasks and reporting persist as below. Exact managed D1 SQLite/batch features still require T00/T03/T29 verification. All new TEXT JSON columns require json_valid and server JSON schema validation; defaults “supplied” mean no SQL default. All new timestamps INTEGER UTC ms >=0; nullable fields explicitly indicated. Common IDs TEXT UUID except cryptographic hashes and opaque pairing handles. Immutable owner fields are backend-derived.

```mermaid
erDiagram
    OWNERS ||--o{ DEVICES : pairs
    DEVICES ||--|| DEVICE_POLICIES : constrains
    DEVICES ||--o{ TASKS : executes
    TASKS ||--o{ TASK_STEPS : plans
    TASK_STEPS ||--o{ STEP_ATTEMPTS : records
    TASK_STEPS ||--o{ APPROVALS : requests
    TASKS ||--o{ TASK_EVENTS : updates
    TASKS ||--o| TASK_REPORTS : concludes
    TASKS ||--o{ TASK_MODEL_CALLS : budgets
```

### devices

| Column | Type/default | Constraints / purpose |
|---|---|---|
| id | TEXT supplied | PK UUID; UNIQUE(owner_id,id) |
| owner_id | TEXT supplied | FK owners CASCADE/RESTRICT |
| name | TEXT supplied | trimmed1..60; not an identity key |
| platform | TEXT supplied | CHECK='windows'; future platforms require migration/spec |
| credential_hash | TEXT supplied | UNIQUE; SHA-256 hex length64 of256bit bearer token; never raw secret |
| credential_prefix | TEXT supplied | nonsecret first8 random-token chars for operator identification |
| status | TEXT default 'active' | active/revoked; no physical delete while tasks reference it |
| revision | INTEGER default0 | >=0; CAS for name/revoke |
| manifest_json | TEXT supplied | JSON<=16KiB; workspace IDs/labels/tool schema hashes, not raw roots |
| local_policy_revision | INTEGER default0 | >=0; mismatch invalidates execution permits |
| last_seen_at | INTEGER nullable NULL | latest accepted heartbeat; no default online assumption |
| local_stop | INTEGER default0 | CHECK IN(0,1) |
| created_at | INTEGER supplied | >=0 |
| revoked_at | INTEGER nullable NULL | required iff status=revoked |

Index(owner_id,status) bounds device selection; max3 active enforced in pairing confirmation batch. Unique(owner_id,id) supports child composite FKs. Revoke changes status/revision and cancels/reconciles nonterminal assigned task; credentials never resurrected on import. Token rotation uses new credential and revision, not redisclosure.

### pairing_requests

| Column | Type/default | Constraints / purpose |
|---|---|---|
| id | TEXT supplied | PK random opaque handle with>=128bits entropy; not sole auth |
| secret_hash | TEXT supplied | UNIQUE length64; hash of256bit pairing secret |
| device_name | TEXT supplied |1..60 |
| fingerprint | TEXT supplied | <=128; verified comparison display value |
| manifest_hash | TEXT supplied | length64; binds local manifest |
| owner_id | TEXT nullable NULL | FK owners CASCADE/RESTRICT; only set by verified owner confirm |
| device_id | TEXT nullable NULL | FK devices RESTRICT/RESTRICT; assigned once at exchange |
| state | TEXT default 'pending' | pending/confirmed/exchanged/expired/rejected |
| created_at | INTEGER supplied | >=0 |
| expires_at | INTEGER supplied | >created_at, <=created_at+300000 |
| confirmed_at | INTEGER nullable NULL | present once confirmed |
| exchanged_at | INTEGER nullable NULL | present iff exchanged |

Index(state,expires_at) for expiry cleanup; max3 pending owner/global account requests in admission, public-IP bucket rate limiter at edge (no stored raw IP). Exchange is conditional one-time transaction; raw device token exists only in one response. Pairing doesn't grant access until owner confirms. Expired/exchanged rows hard-delete after24h by bounded opportunistic cleanup; secret hashes omitted from logs/exports.

### device_policies

| Column | Type/default | Constraints |
|---|---|---|
| device_id | TEXT supplied | PK; composite FK(owner_id,device_id)->devices(owner_id,id) CASCADE/RESTRICT |
| owner_id | TEXT supplied | backend-derived |
| revision | INTEGER default0 | >=0 |
| local_revision | INTEGER supplied | >=0; version of local ceiling reviewed |
| rules_json | TEXT supplied | JSON<=16KiB; approved workspace IDs, tool IDs, read/write-new subtrees, HTTPS origins, recipe IDs, provider set/data categories |
| updated_at | INTEGER supplied | >=0 |

No absolute paths or private credential data. Rules can narrow only; local manifest revision/hash checked at save and each action. Editing increments revision and expires pending approvals. Local root registry is not editable remotely.

### tasks

| Column | Type/default | Constraints / purpose |
|---|---|---|
| id | TEXT supplied | PK UUID; UNIQUE(owner_id,id) |
| owner_id | TEXT supplied | FK owners CASCADE/RESTRICT |
| device_id | TEXT supplied | composite FK(owner_id,device_id)->devices(owner_id,id) RESTRICT/RESTRICT |
| request_id | TEXT supplied | UNIQUE UUID; task creation idempotency |
| request_hash | TEXT supplied | length64; canonical creation body |
| command | TEXT supplied | trimmed1..6000 |
| workspace_id | TEXT supplied |1..120; must exist in approved manifest |
| provider_id | TEXT supplied | openrouter/gemini/groq |
| model_id | TEXT supplied |1..200; live registry validation |
| scope_json | TEXT supplied | JSON<=16KiB; immutable provider/workspace/tool/data budget scope snapshot |
| title | TEXT supplied |1..120 derived without model call |
| status | TEXT default 'queued' | queued/waiting_device/running/needs_input/paused_budget/cancelling/completed/failed/cancelled |
| phase | TEXT nullable NULL | planning/executing/verifying/reporting if active; NULL otherwise |
| revision | INTEGER default0 | >=0; every material task change CAS |
| plan_revision | INTEGER default0 | >=0; committed validated plan version |
| policy_revision | INTEGER supplied | >=0; creation/current approved policy |
| fence | INTEGER default0 | >=0; increment each safe claim |
| lease_expires_at | INTEGER nullable NULL | required while running/cancelling; TTL60s |
| model_attempts | INTEGER default0 |0..8; conservative dispatched/reserved count |
| tool_attempts | INTEGER default0 |0..12; attempted authorization/execution budget |
| active_ms | INTEGER default0 |0..900000; server-checked execution time accumulation, no trust in companion-supplied elapsed alone |
| reconciliation_required | INTEGER default0 |0/1; blocks ordinary resume |
| error_code | TEXT nullable NULL | safe code; no provider/tool raw error |
| created_at / updated_at | INTEGER supplied | updated>=created |
| started_at / finished_at | INTEGER nullable NULL | finished>=started if present; terminal requires finished_at |

Indexes(owner_id,created_at DESC,id DESC) for list and(device_id,status,created_at) for bounded claim; partial unique index(owner_id) WHERE status IN('running','needs_input','paused_budget','cancelling') enforces one occupied task. Waiting-device/queued jobs do not block one online task from a different device until claimed; once executed a task is pinned to original device. No automatic task reassignment. Max10 queued/waiting plus50 stored enforced atomically; admission fails STORAGE_LIMIT without deleting history. Device revocation leaves immutable reference. Agent and Chat have separate execution state; all model calls still share owners lease.

### task_steps

| Column | Type/default | Constraints |
|---|---|---|
| id | TEXT supplied | PK UUID; UNIQUE(task_id,id) |
| task_id | TEXT supplied | FK tasks CASCADE/RESTRICT |
| plan_revision | INTEGER supplied | >=1 |
| ordinal | INTEGER supplied |1..12; UNIQUE(task_id,plan_revision,ordinal) |
| tool_id | TEXT supplied | files.list/files.read_text/files.write_new/web.read_public/project.run_recipe |
| args_json | TEXT supplied | JSON<=16KiB; canonical validated tool parameters |
| action_hash | TEXT supplied | length64; plan/device/policy-bound exact action |
| checks_json | TEXT supplied | JSON<=8KiB; deterministic assertions registry, no executable code |
| status | TEXT default 'proposed' | proposed/permitted/started/succeeded/failed/unknown/skipped |
| error_code | TEXT nullable NULL | safe canonical value |
| created_at / updated_at | INTEGER supplied | updated>=created |

Index(task_id,plan_revision,ordinal) from unique constraint serves timeline. Retain prior executed step revisions for evidence; never edit args of already started step. New plan uses new IDs, no reused approvals; total actual attempts still obey12 cap. Tool IDs enforced both CHECK and versioned registry. Dependencies are previous ordinal in v1; no arbitrary DAG engine.

### step_attempts

| Column | Type/default | Constraints |
|---|---|---|
| id | TEXT supplied | PK UUID, client attempt_id; UNIQUE(step_id,id) |
| task_id / step_id | TEXT supplied | composite FK(task_id,step_id)->task_steps(task_id,id) CASCADE/RESTRICT |
| fence | INTEGER supplied | >=1; must match live task for authorization/commit |
| action_hash | TEXT supplied | length64; exact canonical request |
| state | TEXT default 'authorized' | authorized/started/succeeded/failed/unknown |
| permit_expires_at | INTEGER supplied | <=created_at+30000 |
| receipt_json | TEXT nullable NULL | JSON<=64KiB, safe metadata/tool summary/relative paths/evidence hashes; no raw credential output |
| receipt_hash | TEXT nullable NULL | length64; idempotent resend must match |
| created_at | INTEGER supplied | >=0 |
| finished_at | INTEGER nullable NULL | required for terminal attempt state |

Index(task_id,state) supports reconciliation. Receipt matching is not proof of a trustworthy uncompromised host; report labels evidence as supplied by paired executor. Server validates known assertion types and receipt completeness. Unknown attempt cannot become succeeded from a summary alone; reconciliation must supply expected local artifact/hash/check evidence.

### approvals

| Column | Type/default | Constraints |
|---|---|---|
| id | TEXT supplied | PK UUID |
| task_id / step_id | TEXT supplied | composite FK(task_id,step_id)->task_steps(task_id,id) CASCADE/RESTRICT |
| device_id | TEXT supplied | FK devices RESTRICT/RESTRICT; must match owned task |
| action_hash | TEXT supplied | length64 |
| plan_revision / policy_revision | INTEGER supplied | >=0; must match current values |
| decision | TEXT supplied | approved/rejected |
| created_at / expires_at | INTEGER supplied | expires>created,<=created+600000 |
| consumed_at | INTEGER nullable NULL | once only; <=expires_at at consumption |

Index(step_id,action_hash,expires_at) finds exact valid grant. No browser-supplied owner_id; only human owner can create. Immutable decisions, no model/device modification. Permit creation consumes additional approval atomically when needed. Standing policy doesn't create redundant approval rows. No approvals in imported backups.

### task_events

Columns: task_id TEXT FK tasks CASCADE/RESTRICT; seq INTEGER>0; kind TEXT1..60 from enumerated task/step/policy/input/report event registry; payload_json TEXT valid JSON<=8KiB redacted; created_at INTEGER>=0. PK(task_id,seq), monotonically allocated in same batch as transition. Events never serve as secret storage. At500 events compact into full task snapshot then delete oldest events in bounded batch, retaining current seq/high-water mark. Add tasks.event_seq INTEGER default0>=0 to allocate sequence and signal client gaps. task snapshot includes current steps/report; no need to replay deleted events to reconstruct state.

### task_reports

Columns: task_id TEXT PK FK tasks CASCADE/RESTRICT; schema_version INTEGER default1 CHECK=1; outcome TEXT CHECK IN('completed','failed','cancelled','partial','unknown'); report_json TEXT valid JSON<=256KiB; evidence_bytes INTEGER default0 CHECK0..262144 (aggregate step receipts/report admission budget, conservative combined serialized bytes); created_at INTEGER>=0. No other index needed. Only finalize service writes. completed task requires report.outcome=completed and mandatory checks pass; partial/unknown report maps to failed/cancelled task with clear reconciliation flag as appropriate. Local artifact paths/hashes are references only, not cloud downloads.

### task_model_calls

| Column | Type/default | Constraints |
|---|---|---|
| id | TEXT supplied | PK UUID call_id; unique; service also enforces a disjoint namespace with Chat turn request IDs |
| task_id | TEXT supplied | FK tasks CASCADE/RESTRICT |
| body_hash | TEXT supplied | length64 normalized request hash for idempotency |
| fence | INTEGER supplied | >=1; active claim |
| provider_id / model_id | TEXT supplied | configured provider enum / model length1..200 |
| state | TEXT default 'reserved' | reserved/dispatching/completed/failed/unknown |
| result_json | TEXT nullable NULL | JSON<=32KiB, normalized plan/text; content within approved data scope |
| error_code | TEXT nullable NULL | safe value |
| created_at | INTEGER supplied | >=0 |
| finished_at | INTEGER nullable NULL | present for terminal states |

Index(task_id,created_at) for budget/evidence review. Shared owners model lease ensures at most one Chat/Agent model dispatch at a time. Generation helper also checks request_id collisions across turns and task_model_calls; do not rely on two separate UNIQUE indexes for cross-table uniqueness. Quota buckets and tasks.model_attempts increment atomically before external call; delete task never refunds usage. Unknown result cannot be retried under same call_id.

## Agent authorization and relational checks

| Actor | Pairing | Devices/policy | Tasks/steps/reports | Model broker |
|---|---|---|---|---|
| Anonymous | rate-limited start; exchange only with valid secret after owner confirm | none | none | none |
| Human owner JWT | confirm/reject own | read/narrow/rename/revoke own | create/read/cancel/resume/input/approve/delete-terminal/export own | Chat calls; no device impersonation |
| Paired token | exchange/ack bootstrap only as specified | own heartbeat/manifest; cannot widen cloud grants | claim assigned tasks; fenced plan/authorize/receipt/finalize only for own device | scoped active-task model call only |
| Revoked/other identity | none | none | none | none |

Every device query derives(owner_id,device_id) from verified hash, not payload. Step/approval lookup joins task ownership and assigned device; reject mismatches before reading private content. Additional table FKs enforce parent existence; cross-table same-owner/revision/action invariants checked transactionally by repository and integration tests. SQL native RLS still absent. No tokens in task reports, preferences, local journal or exported chat.

Critical atomic batches: pair confirm/exchange; policy CAS and approval invalidation; task claim/fence/occupied-slot reservation; plan commit plus event; step permit plus one-time approval consume; receipt commit plus check status/event; task report finalization plus lease release; model attempt plus shared lease/quota reservation. Each must be verified against actual D1 binding semantics before enabling execution. Stale fences rejected even on late successful receipts; reconciliation endpoint/state records delayed evidence without enabling another action.

## Local-only data and migrations

Local workspace profile JSON under owner-only ACL contains root mappings, exclusions and trusted recipe executable/args; no cloud root editing. Windows credential store holds raw paired token. Local SQLite journal table step_journal has composite PK(task_id,step_id,attempt_id), action_hash TEXT64, fence INTEGER>=1, state TEXT(authorized/intent/finished/unknown), relative_artifact_path TEXT nullable, receipt_json TEXT nullable, updated_at INTEGER>=0. No provider/API secrets, raw full-file contents or personal browser cookie profiles. Journal preserved until corresponding task terminal+receipt acknowledged, then retain metadata30days for reconciliation; owner local cleanup controls actual files. Re-pair does not blindly replay journaled work.

Migration order extends original001–004:005 turns.provider_id + provider-scoped usage buckets;006 devices/policies/pairing;007 tasks;008 steps/attempts/approvals;009 events/reports/model calls. Schema change planning only, no SQL scripts created. Extend import/export v1 with optional provider_id defaultopenrouter for legacy Chat, never executable Agent state. Structured task report export is separate schema. D1 backup includes hashes/private metadata and must remain encrypted/operator-only; restore invalidates all device credentials and requires re-pair before execution to prevent replay of restored leases. All restored running/started rows become reconciliation_required; never resume automatically from backup.


Additional durable recovery fields: tasks.last_claim_id TEXT nullable defaultNULL, UUID unique when present, for idempotent claim replay; tasks.active_interval_started_at INTEGER nullable defaultNULL, nonnegative when running, for server-side active_ms accounting on renew/pause/finalize; task_reports is the durable snapshot for final outcomes. These fields are part of migration007, not undocumented later additions. Model request namespace collisions are explicitly rejected by the reservation service. Pairing's manifest_hash is rechecked against the first authenticated manifest before enabling tools; an exchange with changed identity/manifest is rejected. Each device policy/pairing approval requires the owner_id associated with the singleton verified identity.
