# 05 — Data schema, integrity and authorization

Migrations 0001-0005 implemented in T03 (2026-10-30); 0006–0011 by the Chat tasks listed in their sections; the revision2 Agent tables by 0012–0015 in T29 (2026-11-07); later migrations remain design only. Database: Cloudflare D1 managed SQLite-compatible engine. D1 rejects sqlite_version(), so the engine is characterised by integration tests rather than a version string. D1 native foreign keys enforced; native RLS not available, so Worker repositories enforce owner predicates on every read/write.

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

T41b (owner decision 2026-11-07, migration 0017_task_owner_input.sql): tasks.owner_input TEXT nullable, 1–6,000 characters after trimming (CHECK), the owner's latest added instruction for the next run; tasks.owner_input_at INTEGER nullable ≥ 0. Only POST /tasks/:id/input writes them, in the same batch that moves plan_revision on.

### task_reports

Columns: task_id TEXT PK FK tasks CASCADE/RESTRICT; schema_version INTEGER default1 CHECK=1; outcome TEXT CHECK IN('completed','failed','cancelled','partial','unknown'); report_json TEXT valid JSON<=256KiB; evidence_bytes INTEGER default0 CHECK0..262144 (aggregate step receipts/report admission budget, conservative combined serialized bytes); created_at INTEGER>=0. No other index needed. Only finalize service writes. completed task requires report.outcome=completed and mandatory checks pass; partial/unknown report maps to failed/cancelled task with clear reconciliation flag as appropriate. Local artifact paths/hashes are references only, not cloud downloads. T40: step receipts of a task are admitted up to 192 KiB so the report (≤ 64 KiB) always fits; evidence_bytes = receipts + report; a task finalized another way gets its deterministic report written on first read.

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

Local workspace profile JSON under owner-only ACL contains root mappings, exclusions and trusted recipe executable/args; no cloud root editing. Windows credential store holds raw paired token. Local SQLite journal table step_journal has composite PK(task_id,step_id,attempt_id), action_hash TEXT64, fence INTEGER>=1, state TEXT(authorized/intent/finished/unknown), relative_artifact_path TEXT nullable, receipt_json TEXT nullable, updated_at INTEGER>=0, action_json TEXT nullable (T39: the permitted registry action, a write's args hold only the content hash and size), acknowledged_at INTEGER nullable (T39: the server recorded or definitively refused the final receipt; recovery resends exactly the rows where it is NULL). No provider/API secrets, raw full-file contents or personal browser cookie profiles. Journal preserved until corresponding task terminal+receipt acknowledged, then retain metadata30days for reconciliation; owner local cleanup controls actual files. Re-pair does not blindly replay journaled work.

Migration order extends original001–004:005 turns.provider_id + provider-scoped usage buckets; then (renumbered after the Chat migrations 0006–0011) 0012_agent_devices.sql devices/pairing_requests/device_policies; 0013_agent_tasks.sql tasks with event_seq, last_claim_id and active_interval_started_at; 0014_agent_steps.sql task_steps/step_attempts/approvals; 0015_agent_events.sql task_events/task_reports/task_model_calls — implemented in T29 (2026-11-07), additive only. Extend import/export v1 with optional provider_id defaultopenrouter for legacy Chat, never executable Agent state. Structured task report export is separate schema. D1 backup includes hashes/private metadata and must remain encrypted/operator-only; restore invalidates all device credentials and requires re-pair before execution to prevent replay of restored leases. All restored running/started rows become reconciliation_required; never resume automatically from backup.


T29 implementation notes (2026-11-07, local D1 binding; staging re-verification belongs to the Agent deployment gate): JSON size limits are UTF-8 bytes (length(CAST(x AS BLOB))) and every JSON column must be an object (arrays for checks_json); hashes are lowercase hex; pairing handles are 22–64 base64url characters. Row-shape CHECKs added beyond the table text, all implied by it: tasks.lease_expires_at is present exactly while running or cancelling; phase only while the task occupies the slot; running, cancelling and completed need fence ≥ 1; completed needs started_at; failed needs error_code; active_interval_started_at only while running or cancelling; pairing state pending has no owner, confirmed/exchanged need owner and confirmed_at, exchanged needs device_id and exchanged_at; a succeeded attempt needs a receipt and receipt_json/receipt_hash are both present or both absent; consumed_at only on an approved grant; a completed model call needs result_json and failed/unknown need error_code. Counted caps live in admission statements (worker/src/repositories/agent/): 3 active devices per user, 3 unexpired pending pairings overall, 10 waiting and 50 stored tasks per user; one occupied task per user is ux_tasks_one_occupied_per_owner. Foreign keys to devices are ON DELETE RESTRICT (a referenced device cannot be deleted; revocation is a status), and deleting a user still cascades all their Agent rows in one statement (tested). Approval immutability and single consumption are repository rules (consumeApproval updates only consumed_at, once); no triggers are used, so the T25 restore import stays plain DDL plus rows. Batch primitive abortUnless(): a guard SELECT that raises "integer overflow" when its condition is false, which rolls back every write of the same db.batch(); tested against rollback, admission caps and constraint failures.

T31 additions (2026-11-07): migration 0016_device_pending_manifest.sql adds devices.pending_manifest_json (nullable JSON object ≤ 16 KiB): a heartbeat manifest that differs from the reviewed manifest_json is kept there and never replaces it until the owner accepts it, which narrows the policy. device_policies.rules_json v1 = {schema_version: 1, workspaces[{id, read[subtree], write_new[subtree]}] ≤ 20 (≤ 10 subtrees each, '' = whole workspace), web_origins[exact https origin] ≤ 20, recipes[{workspace_id, recipe_id}] ≤ 20, providers ⊆ {openrouter, gemini, groq}, data_categories ⊆ {file_names, file_text, web_text}}; the pairing default '{}' reads as the empty policy; every grant must be offered by the manifest (server narrows only). tasks.scope_json v1 = {schema_version: 1, workspace_id, tools, providers, data_categories, web_origins, data_policy_versions {provider: YYYY-MM-DD}} built from policy ∩ manifest at creation (data_policy_versions added in T32 from the Agent registry). approvals are valid only while approvals.policy_revision equals the device's current device_policies.revision (not the task's creation revision), so any policy or manifest change invalidates every older grant without editing rows. task_steps.action_hash = SHA-256 of canonical {v: 1, task_id, plan_revision, device_id, policy_revision, tool_id, args}; it is recomputed at approval and at permit time.

Additional durable recovery fields: tasks.last_claim_id TEXT nullable defaultNULL, UUID unique when present, for idempotent claim replay; tasks.active_interval_started_at INTEGER nullable defaultNULL, nonnegative when running, for server-side active_ms accounting on renew/pause/finalize; task_reports is the durable snapshot for final outcomes. These fields are part of migration007, not undocumented later additions. Model request namespace collisions are explicitly rejected by the reservation service. Pairing's manifest_hash is rechecked against the first authenticated manifest before enabling tools; an exchange with changed identity/manifest is rejected. Each device policy/pairing approval requires the owner_id associated with the singleton verified identity.


## Team Workflow schema extension (revision3)

Requirements R19–R24 add role stages and review findings on existing owned tasks. No new user/credential/executor-per-role. Same D1-managed SQLite verification gate applies. Role catalog/templates are immutable versioned repository configuration served by Worker; task snapshot persists exact version/bindings, so no mutable global prompt table needed. No additional runtime/database engine.

### tasks additions (migration010)

| Column | Type/default | Constraints / purpose |
|---|---|---|
| workflow_type | TEXT default 'single' | CHECK IN('single','team'); immutable after create |
| workflow_template_id | TEXT nullable NULL | required for team,1..120; NULL for single |
| workflow_template_version | INTEGER nullable NULL | required for team,>=1; NULL for single |
| workflow_snapshot_json | TEXT nullable NULL | required for team,valid JSON<=16KiB; template hash/schema versions,bindings/specialist,shared scope,default stage order; NULL single |
| remediation_count | INTEGER default0 | CHECK IN(0,1); only guarded coordinator transition increments |

Index(owner_id,workflow_type,created_at DESC,id DESC) supports mode-filtered cursor list. Existing one occupied task/owner rule includes Team. All task budgets/retention apply across modes. One task command request_hash includes full normalized workflow snapshot request. Upgrading/importing old Chat/tasks never promotes type to team automatically. Existing tasks.provider_id/model_id designate default/Planner binding; exact per-stage model must match snapshot and stage record.

### task_role_stages (migration011)

| Column | Type/default | Constraints / purpose |
|---|---|---|
| id | TEXT supplied | PK UUID; UNIQUE(task_id,id) |
| task_id | TEXT supplied | FK tasks CASCADE/RESTRICT; must be team |
| ordinal | INTEGER supplied |1..6; UNIQUE(task_id,ordinal) |
| stage_kind | TEXT supplied | CHECK IN('planner','worker','reviewer','reporter') |
| specialist_role | TEXT nullable NULL | one of14catalog keys only for worker, otherwise NULL |
| pass_index | INTEGER default1 | CHECK IN(1,2);2only worker/reviewer; UNIQUE(task_id,stage_kind,pass_index) |
| provider_id | TEXT supplied | openrouter/gemini/groq; snapshot-bound |
| requested_model | TEXT supplied |1..200; verified mode/capability/grant |
| actual_model | TEXT nullable NULL |<=200if reported, informational only |
| status | TEXT default 'pending' | pending/running/completed/failed/unknown/skipped; mandatory stages never skipped to satisfy release |
| input_refs_json | TEXT supplied | valid JSON<=8KiB; task-source/evidence/predecessor hashes, no unrelated context |
| input_hash | TEXT nullable NULL | length64once started; immutable start context |
| output_json | TEXT nullable NULL | valid JSON<=32KiB; normalized declared schema, not hidden reasoning |
| output_hash | TEXT nullable NULL | length64iff output present, canonical SHA-256; immutable for completed instance |
| verdict | TEXT nullable NULL | pass/changes_requested/unknown only reviewer, otherwiseNULL |
| reviewed_stage_id | TEXT nullable NULL | composite FK(task_id,reviewed_stage_id)->task_role_stages(task_id,id) RESTRICT/RESTRICT; reviewer targets worker |
| reviewed_output_hash | TEXT nullable NULL | length64 iff reviewer; matches current worker version |
| error_code | TEXT nullable NULL |safe code only |
| revision | INTEGER default0 | >=0, CAS transitions |
| created_at | INTEGER supplied | >=0 |
| started_at / finished_at | INTEGER nullable NULL | terminal requires finished_at>=started_at; pending timestamps NULL |

Index(task_id,status,ordinal) supports next-stage/reconciliation; unique ordinal supports ordered timeline. No native RLS; repository joins task->owner/device for every read/write. Self-FK RESTRICT with CASCADE task cleanup requires ordered deletion: remove workflow findings, null same-task reviewer self-links in bounded transactional cleanup, then cascade task deletion; verify D1 foreign-key behavior in migration tests. Cross-task reviewer references rejected by composite FK. Missing/untrusted actual_model remainsNULL, never fabricated from role label.

Linear stage order with one repair: Planner ordinal1,Worker1ordinal2,Reviewer1ordinal3,Reporter ordinal6reserved until review satisfied; optional Worker2ordinal4 and Reviewer2ordinal5 appended if remediation_count transitions0->1. Reporter does not run just because ordinal4/5 don't exist; coordinator checks review gate on current Worker output. Skipped optional placeholders do not satisfy mandatory gates. max6instances,4role identities. Stage kind/pass template validated by backend beyond SQL checks.

### workflow_findings (migration012)

| Column | Type/default | Constraints |
|---|---|---|
| id | TEXT supplied | PK UUID; findings<=20/task |
| task_id | TEXT supplied | FK tasks CASCADE/RESTRICT |
| reviewer_stage_id | TEXT supplied | composite FK(task_id,reviewer_stage_id)->task_role_stages(task_id,id) CASCADE/RESTRICT |
| finding_key | TEXT supplied |1..80; UNIQUE(reviewer_stage_id,finding_key) |
| severity | TEXT supplied | blocking/warning/info |
| description | TEXT supplied |1..2000 |
| requested_change | TEXT supplied |0..2000 |
| evidence_refs_json | TEXT supplied |valid JSON<=4KiB; total normalized finding<=8KiB |
| reviewed_output_hash | TEXT supplied |length64 |
| status | TEXT default 'open' | open/resolved; no owner “force pass” state |
| resolution_refs_json | TEXT nullable NULL |valid JSON<=4KiB; required when resolved |
| resolved_by_stage_id | TEXT nullable NULL | composite FK(task_id,resolved_by_stage_id)->task_role_stages(task_id,id) RESTRICT/RESTRICT; rereviewer pass2 only |
| created_at | INTEGER supplied |>=0 |
| resolved_at | INTEGER nullable NULL |>=created_at iff resolved |

Index(task_id,severity,status) serves blocking-gate checks; unique reviewer/key gives idempotent finding insertion. Only validated rereviewer results tied to corrected Worker output/check evidence resolve findings, never arbitrary model/owner direct CRUD. Warning/info may remain open if report discloses them; all open blocking findings prevent completed. Unverified absence of findings cannot be treated as pass. Repeated same review output returns same records; changed body under same completed stage409.

### Existing entity extensions

- task_model_calls.stage_id TEXT nullable defaultNULL, composite FK(task_id,stage_id)->task_role_stages(task_id,id) RESTRICT/RESTRICT; required for Team calls, NULL for single. Index(stage_id,created_at) for bounded role call accounting. Server verifies provider/model/stage against task snapshot.
- task_steps.role_stage_id TEXT nullable defaultNULL, composite FK(task_id,role_stage_id)->task_role_stages(task_id,id) RESTRICT/RESTRICT; Team steps require running Worker stage, NULL for single. Index(role_stage_id,ordinal) supports provenance. Existing task_steps.plan_revision remains tool-plan revision; do not confuse with role output version/pass_index.
- task_reports.report_json retains schema_version1 with optional workflow section required for Team. Scalar outcome still deterministic, aggregate256KiB cap unchanged; no per-role budget expansion.
- task_events.kind registry adds workflow.stage_started/stage_completed/review_blocked/remediation_started/stale_handoff. Existing seq500cap/snapshot behavior stays; role stages/findings included in snapshot.
- Device/local journal remains task/step/attempt keyed. Role stage IDs do not issue new execution identities; original fence,permit,action_hash and checks still required. Local journal includes optional role_stage_id TEXT for evidence reference, no model secret or reasoning.

### Transaction and review invariants

Task creation atomically persists Team snapshot and four default stages with reserved ordinals1/2/3/6. Stage start CAS requires current fence,correct predecessor hashes,role and remaining budget; duplicate same input_hash retrieves state. Provider dispatch requires running stage and call limits, counts toward same task/provider budgets. Stage complete validates output schema/call refs/evidence ownership, computes canonical hash server-side, inserts review findings and updates event/task/stage versions in one conditional batch. Role output alone never finalizes a tool step.

Remediation CAS increments count once and inserts Worker2/Reviewer2, not a second workflow/task. Changed worker output invalidates previous review and dependent prepared Reporter input. Immutable completed outputs retained; corrected pass2 references prior Worker pass and selected findings. Reviewer2 pass must refer to Worker2 exact hash and resolution evidence; initial blocking findings resolved only through validated linked findings. No third pass. Reporter uses latest valid reviewed output and findings snapshot; finalization checks it again atomically, so stale “pass” cannot race a mutation into task.completed.

Deletes: remove references in dependency order (reports/findings/model-call and tool-step stage links) before role-stage deletion/task cascade; do not disable foreign keys. Exact cleanup batching validated before release. Backup/restore follows Agent credential invalidation; in-progress role stages become unknown, final verified outputs retained, no automatic review/model/tool replay. Task report export has no runnable template/permission import. Schema migrations010–012 planning only; no migrations were generated in this request.

### Team permissions

Human owner can select validated template/bindings at creation, inspect handoffs/findings/reports and use existing cancel/input/resume. Snapshot, reviewer verdict/check outcome and finding resolution are not direct owner-editable endpoints. Assigned device token may start/complete only current task stages under fence; non-Worker stage cannot authorize tools. Other-device/anonymous has no stage/report access. Backend finalization service alone derives outcome. Role prompts are never principals and cannot grant permission.


## Research provenance extension (revision4)

R25–R27 add research-intelligence to allowed specialist keys. No new identity/privilege. Source/claim metadata is separate from full artifacts and obeys existing task ownership/fence/caps. Four new relational tables support versioned provenance and idempotent evidence ingestion. All columns NOT NULL unless explicitly nullable;timestamps INTEGER UTC milliseconds>=0;TEXT UUIDs backend validated. Managed D1/SQLite compatibility gate still applies;no actual migrations generated.

### tasks.research_spec_json (migration013)

TEXT nullable defaultNULL;valid JSON<=8KiB if present. Snapshot backend='public_web' or disabled candidate='perplexity',allowed origins/seed URLs,as_of,claim topics and required claim keys. At creation candidate selection rejected unless explicit future verification gate passes;current configuration public_web only. Spec immutable and narrows existing task/device/data scope. New provider scopes require new task. No API secret or embedded executable configuration.

### task_research_sources (migration014)

| Column | Type/default | Constraints/purpose |
|---|---|---|
| id | TEXT supplied | PK UUID;UNIQUE(task_id,id) |
| task_id | TEXT supplied | FK tasks CASCADE/RESTRICT |
| source_key | TEXT supplied | canonical URL SHA-256 hex64;group versions without duplicate semantic identities |
| source_version | INTEGER default1 |>=1;UNIQUE(task_id,source_key,source_version);max20source rows incl versions/task |
| original_url | TEXT supplied |safe http/https URL<=2048;HTTPS required when fetching;no userinfo/secret params |
| final_url | TEXT nullableNULL |safe normalized URL<=2048 after allowed redirect |
| title | TEXT nullableNULL |<=300chars |
| published_at | INTEGER nullableNULL |known validated publication time;never guessed from retrieval |
| retrieved_at | INTEGER nullableNULL |required iff retrieved;server-correlated receipt timestamp |
| status | TEXT default 'discovered' |discovered/provider_returned/retrieved/failed |
| origin_backend | TEXT supplied |public_web/perplexity;Perplexity records not accepted while backend disabled |
| tool_attempt_id | TEXT nullableNULL |FK step_attempts.id RESTRICT/RESTRICT;server verifies same owned task and permitted web tool;required for retrieved/failed |
| content_sha256 | TEXT nullableNULL |64hex if retrieved;computed tool evidence,not model guess |
| snippet | TEXT nullableNULL |<=240Unicode chars;bounded evidence summary/quote,total source metadata<=2KiB |
| verification_note | TEXT nullableNULL |<=500safe chars |
| created_at | INTEGER supplied |>=0 |

Index(task_id,status) for evidence panel/gates;unique source key/version for exact source snapshots. Retrieved requires actual successful current-task web receipt plus hash/time. Provider returned URL alone cannot set retrieved. Versions immutable after persisted;new retrieval with changed content creates new version and marks dependent claims stale transactionally. Failed source record includes safe note only. Source cap includes failed/discovered versions;retrieved pages still<=5/task. Citation link does not itself authorize fetching URL.

### task_research_claims (migration014)

| Column | Type/default | Constraints/purpose |
|---|---|---|
| id | TEXT supplied |PK UUID;UNIQUE(task_id,id) |
| task_id | TEXT supplied |FK tasks CASCADE/RESTRICT |
| claim_key | TEXT supplied |1..80;UNIQUE(task_id,claim_key);max20/task |
| claim_text | TEXT supplied |1..1000Unicode chars |
| as_of | INTEGER supplied |>=0;claim scope timestamp distinct from source date |
| support_status | TEXT default 'unverified' |supported/conflicting/unverified/stale |
| is_inference | INTEGER default0 |CHECK IN(0,1) |
| rationale | TEXT supplied |0..1000chars;explicit uncertainty,not hidden reasoning |
| checked_by_call_id | TEXT nullableNULL |FK task_model_calls.id RESTRICT/RESTRICT;required for supported/conflicting;server validates owned task/model scope |
| checked_by_stage_id | TEXT nullableNULL |composite FK(task_id,checked_by_stage_id)->task_role_stages(task_id,id) RESTRICT/RESTRICT;Team reviewer/worker verification stage when present |
| revision | INTEGER default0 |>=0;CAS claim updates |
| created_at / updated_at | INTEGER supplied |updated>=created |

Index(task_id,support_status) supports required-claim gate. Support is task evidence-reviewed assessment,not external truth certification. Team review must bind latest claim/source hash snapshot;single-agent verification may reference its permitted model assessment call instead of a role stage. New source version invalidates affected assessment until reviewed. Current-sensitive required claim must have source fetched in same task;no importing a previous supported flag. No human/UI direct force-supported endpoint.

### task_claim_sources (migration014)

Columns:task_id TEXT FK tasks CASCADE/RESTRICT;claim_id TEXT;source_id TEXT;source_hash TEXT nullableNULL (64hex when retrieved source required);relationship TEXT CHECK IN('supports','contradicts','context');created_at INTEGER>=0. Composite PK(claim_id,source_id,relationship). Composite FK(task_id,claim_id)->task_research_claims(task_id,id) CASCADE/RESTRICT and(task_id,source_id)->task_research_sources(task_id,id) CASCADE/RESTRICT. Index(source_id,claim_id) finds stale claims when source changes;max40links/task. Supports/contradicts require current retrieved source hash;unopened citations can only context. Conflicting status needs both disclosed support and contradictory evidence or explicit reviewer conflict rationale with linked retrieved sources;never fabricate a second source to satisfy count.

### research_evidence_batches (migration014)

Columns:id TEXT PK UUID (evidence_batch_id);task_id TEXT FK tasks CASCADE/RESTRICT;body_hash TEXT64;fence INTEGER>=1;task_revision INTEGER>=0;result_json TEXT valid JSON<=4KiB (ack/counts only);created_at INTEGER>=0. Index(task_id,created_at) for retention/cleanup;max12batches/task matching bounded worker work,duplicate exact ID/hash returns ack without duplicate source/claim rows. Changed replay409. Table does not store raw page/model content. Delayed receipt re-ack follows existing fence/idempotency rules and never authorizes another fetch.

### Integrity,auth,export and recovery

Sources/claims/batches only written by assigned active Worker/single Agent device with valid task fence after existing typed tools/model checks. Human owner reads through task/research/report endpoints and controls existing task scope;no public citation-ingest or frontend-only authorization. Backend joins task->owner->device and validates same-task receipt/call/stage;FK alone insufficient to prove tool permissions/content support. Cross-role prompts cannot set checked status outside deterministic reference checks.

Atomic evidence batch validates bounds/URL policy/attempts/call references,creates versioned sources,updates or invalidates claims/links,persists ack and appends research.evidence_updated event/task revision. Source changes make previous referenced hashes stale;old evidence preserved within20row cap,not silently replaced. Terminal report snapshot freezes exact source/claim versions;later task uses new IDs,not copied verified status. New evidence cannot mutate terminal task's final report. Required claim gate checked again in finalization transaction.

Task report/export optional research section contains bounded public source metadata/claim mapping/as_of/limitations;no raw HTML,API key,device credential or private query data. Same aggregate256KiB report/evidence ceiling;no extra allowance per source. Delete in order:research links/claims (clearing stage/model refs as needed),sources (release attempt refs),batches,then existing reports/steps/model calls/role stages/task cleanup. Test actual D1 foreign-key deletion order without disabling FKs. Backup restore preserves historical metadata but marks unfinished research unverified/stale until explicitly resumed/retrieved;no automated API replay. No research execution via JSON import.

## Implementation notes (T03, 2026-10-30)

migrations/0001_owners_settings.sql to 0005_provider_scope.sql implement the Chat tables above plus migration 005 (turns.provider_id and provider-scoped usage_buckets), because the Chat API contracts in T10-T13 already use provider_id and no later task owns 005. 0005 rebuilds usage_buckets to widen its primary key; nothing references that table. The partial unique index ux_turns_one_active_per_owner is supported by local D1. The (conversation_id, ordinal DESC) paging index is served by the UNIQUE(conversation_id, ordinal) index rather than a duplicate index. Local workerd/D1 tests prove constraints, composite ownership FK, cascades, batch rollback and lease guards; staging must repeat the batch checks (T05/T21).


## Chat inputs and memory extension (revision5, R29–R31)

T77 implemented migration C1 as migrations/0006_memories.sql (2026-10-31); T80 implemented C2 as migrations/0007_turn_attachments.sql (2026-10-31: row IDs are server-generated because a retry may resend the same client attachment IDs; text attachments store stored=1 with their extracted text; each text row is at most 32,000 code points; storage admission now also counts attachment and memory text); the Agent/Team/Research migrations described above as 006–014 are logical order labels and take the next free numbers when implemented. Migrations add tables and a defaulted column only, so older Worker code keeps working against the new schema.

### settings addition (migration C1)

| Column | Type/default | Constraints/purpose |
|---|---|---|
| memory_enabled | INTEGER default1 | CHECK IN(0,1); revision rules of settings apply; export/import v2 carries it |

### memories (migration C1)

| Column | Type/default | Constraints/purpose |
|---|---|---|
| id | TEXT supplied | PK; lowercase UUID from browser for idempotent create |
| owner_id | TEXT supplied | FK owners.id ON DELETE CASCADE ON UPDATE RESTRICT |
| kind | TEXT supplied | CHECK IN('profile','note'); partial UNIQUE(owner_id) WHERE kind='profile' |
| text | TEXT supplied | length 1–500 for note, 1–1500 for profile (CHECK by kind); NFC-normalised, control characters except newline rejected in validation |
| created_at / updated_at | INTEGER supplied | >=0; updated_at>=created_at |
| revision | INTEGER default0 | >=0; conditional UPDATE ... WHERE revision=? RETURNING |

Index (owner_id, kind, updated_at DESC). Count ≤100 notes and total characters ≤8,000 are enforced in the same guarded batch as the insert/update (INSERT ... SELECT ... WHERE aggregate check), so two devices cannot jointly exceed the cap. Hard delete only.

### turn_attachments (migration C2)

| Column | Type/default | Constraints/purpose |
|---|---|---|
| id | TEXT supplied | PK UUID |
| turn_id | TEXT supplied | FK turns.id ON DELETE CASCADE; composite ownership check through turns→conversations→owner in repository |
| owner_id | TEXT supplied | FK owners.id ON DELETE CASCADE; denormalised for owner predicates |
| ordinal | INTEGER supplied | 0–2; UNIQUE(turn_id, ordinal) |
| kind | TEXT supplied | CHECK IN('text','image') |
| name | TEXT supplied | 1–120 chars after sanitising path separators/control characters |
| mime | TEXT supplied | CHECK against the allowlist (text/plain, text/markdown, text/csv, application/pdf, docx and xlsx MIME types, image/jpeg) |
| bytes | INTEGER supplied | 1–10,485,760 (text kinds) or 1–1,572,864 (image) |
| sha256 | TEXT supplied | 64 lowercase hex of the original file |
| chars | INTEGER supplied | >=0; equals length of text for kind text; 0 for image |
| text | TEXT nullable | required for kind text; NULL for image |
| stored | INTEGER default0 | CHECK IN(0,1); always 0 for image under the proposed default (bytes not kept) |

Attachments are inserted in the same guarded acceptance batch as their turn (turn, attempt and lease rows), so a turn never exists without its attachments or vice versa; a request_id replay compares the attachment hashes as part of the identical-body check. Each attachment row stays below the D1 row limit (32,000 chars ×4 bytes worst case is well under 2 MB). Storage admission adds attachment and memory text bytes to the existing estimate. Conversation delete cascades attachments. Export/import v2: conversations[].turns[].attachments[] (text kind with text; image kind as metadata only) plus memories {enabled, profile, notes}; import regenerates IDs, validates every row and remains atomic; v1 imports produce no attachments and leave memory unchanged.

Authorization: every read/write carries owner_id from the verified identity; there is no cross-owner path. Attachment text and memory text are never logged.


T18b note (2026-11-04): conversations.title is written NFC-normalized from now on (create, rename, import); rows written earlier are not rewritten (no migration) and are matched by a Bangla fold at search time, so the existing CHECK (length 1–120, trimmed) is unchanged.

## Paid fallback extension (revision6, R32)

Design only until T84/T85. Expected as the next Chat migrations after revision5 (0008_provider_keys.sql, 0009_paid_policy.sql). Tables are owner-scoped; nothing here is exported.

provider_keys: id TEXT PK UUID; owner_id FK owners CASCADE; provider_id TEXT CHECK IN('openrouter') (extended only with new adapters); ciphertext BLOB (AES-256-GCM output including tag, ≤1 KiB); iv BLOB (12 bytes); last4 TEXT (4 chars); provider_limit_micro_usd INTEGER nullable; provider_limit_checked_at INTEGER; created_at INTEGER; revision INTEGER default0; UNIQUE(owner_id, provider_id). Implemented by T84 as migrations/0008_provider_keys.sql (2026-10-31) with three additions recorded here: provider_limit_remaining_micro_usd INTEGER nullable and provider_limit_reset TEXT nullable (≤20 chars), both from GET /api/v1/key, and updated_at INTEGER (≥ created_at). The record ID stays the same when the key is replaced, because it is part of the encryption's additional data. provider_keys references owners, so the T89 full rebuild includes it.

paid_policy: owner_id PK FK owners CASCADE; mode TEXT default 'off' CHECK IN('off','ask','auto'); monthly_budget_micro_usd INTEGER default0 CHECK>=0; daily_paid_call_cap INTEGER default0 CHECK 0–500; approved_models_json TEXT default '[]' (≤20 entries {provider_id, model_id, prompt_price, completion_price, approved_at}, validated in the Worker); revision INTEGER default0.

paid_usage_buckets: owner_id FK; period TEXT ('month:YYYY-MM' or 'day:YYYY-MM-DD', UTC); reserved_micro_usd INTEGER default0; recorded_micro_usd INTEGER default0; calls INTEGER default0; PK(owner_id, period). Reservation is a guarded UPDATE ... WHERE reserved_micro_usd + ? <= budget (and calls + 1 <= cap) in the acceptance batch; completion adjusts reserved to recorded.

paid_confirmations: token_hash TEXT PK (SHA-256 of the token); owner_id FK; request_id TEXT; expires_at INTEGER; used_at INTEGER nullable. Single use enforced by conditional update; expired rows purged opportunistically.

turns additions: billing_mode TEXT default 'free' CHECK IN('free','paid'); estimate_micro_usd INTEGER nullable; actual_micro_usd INTEGER nullable; paid_attempt_of TEXT nullable (self-reference within the same conversation). Export v2 includes billing_mode and the cost figures for history, never keys, tokens or policy.

Implemented by T85 as migrations/0009_paid_policy.sql (2026-11-01) with these details: paid_policy adds updated_at, CHECK monthly_budget_micro_usd ≤ 10,000,000,000 (US$10,000) and approved_models_json must be a JSON array of ≤20 entries (≤16,000 chars); approval prices are integer micro-USD per million tokens; paid_usage_buckets adds updated_at and a period format CHECK; paid_confirmations has an (owner_id, expires_at) index and token_hash is 64 hex chars; turns.paid_attempt_of references turns(id) ON DELETE SET NULL and stays NULL because ADR10's same-turn switch keeps one row. All three tables reference owners, so the T89 full rebuild includes them.


## Invited members extension (revision7, R33–R34)

owners becomes the users table — implemented by migrations/0010_members.sql in T89 (2026-11-05); account_usage_buckets and account_settings are implemented by migrations/0011_account_quota.sql in T90 (2026-11-05). The name is kept as owners in SQL to avoid touching every foreign key, documented as "users". (The Team/Research "migration010–014" labels above are descriptive; their files will take the next free numbers after 0010.)

| Column | Type/default | Constraints/purpose |
|---|---|---|
| id | TEXT supplied | PK UUID (unchanged for the existing owner) |
| access_sub | TEXT nullable | UNIQUE when present; NULL until an invited member first signs in |
| email | TEXT nullable for the owner only | lowercase and trimmed, UNIQUE, CHECK 3–254 chars with '@'; CHECK role='owner' OR email IS NOT NULL. The invited address for members; the owner row (provisioned by sub only) gets the verified Access email at the owner's next sign-in (T89 decision instead of an operator backfill) |
| display_name | TEXT default '' | ≤60 chars |
| role | TEXT default 'member' | CHECK IN('owner','member'); partial UNIQUE index WHERE role='owner' keeps exactly one owner |
| status | TEXT default 'active' | CHECK IN('active','suspended'); the owner is always active (CHECK role='member' OR (access_sub IS NOT NULL AND status='active')) |
| daily_free_limit | INTEGER default0 | CHECK 0–1000; ignored for the owner (owner gets the remainder) |
| lease_request_id / lease_expires_at | as before | now per user |
| last_active_at | INTEGER nullable | updated at most once per hour |
| revision | INTEGER default0 | for member admin edits |
| created_at | INTEGER supplied | >=0 |

T89 implementation: the partial unique index is ux_owners_one_owner ON owners(role) WHERE role='owner'; there is no separate bound flag column — bound means access_sub IS NOT NULL. Removing a member without data deletion sets status suspended (the record stays and keeps its daily share); with data deletion the member's conversations are deleted in batches of 25 and then the record, cascading into every other row of theirs. The singleton_key column and its CHECK are removed by the rebuild, which (owner-approved 2026-10-31 after the T88 gate) recreates owners together with all dependent tables in one migration, because a parent-only rebuild cascades and silently deletes child rows on D1 (tests/integration/d1-rebuild-gate.test.ts); row counts per table and PRAGMA foreign_key_check must match before and after on local and staging D1. account_usage_buckets holds everyone's attempts together — T90 shape (instead of the earlier single period key, because the pool applies per provider): provider_id TEXT CHECK IN('openrouter','gemini','groq'), kind TEXT CHECK IN('day','minute'), bucket_start INTEGER UTC ms, attempts INTEGER ≥0, updated_at INTEGER ≥ bucket_start, PK(provider_id, kind, bucket_start); no FK to owners, so a deleted member's use stays counted for the day; backfilled from usage_buckets by 0011; 30-day retention like usage_buckets. The existing usage_buckets stay per user. account_settings (singleton: id INTEGER PK CHECK id=1, free_daily_pool INTEGER default45 CHECK 1–1000, max_concurrent_generations INTEGER default3 CHECK 1–3, revision, updated_at; row inserted by 0011; a missing row fails closed) is owner-editable. Member data rows (settings, conversations, turns, memories, attachments, paid tables) already carry owner_id and therefore isolate per person without new columns. Deleting a member with delete_data cascades through owner_id foreign keys in bounded batches; deleting without data is a status change to suspended plus email unbinding is not allowed (the record stays so access stays blocked).


## Router extension (revision8 and 8.1, R35–R42) — proposed

Design only until T97–T108; exact DDL, CHECKs and indexes are fixed in each task's migration and recorded here then. Migrations stay additive after 0011; each one follows the T25 backup/restore drill before staging.

provider_keys (existing, revision6): provider_id CHECK extended to the providers T97 verifies (planned: openai, anthropic, gemini, deepseek, openrouter, groq); adds key_kind TEXT CHECK IN('api_key') — any other kind is refused before insert.

connections: owner_id FK; provider_id; use_chat INTEGER 0/1; use_router INTEGER 0/1; monthly_budget_micro_usd; ticket_cap_micro_usd; safety_margin_pct (default 10); endpoint_policy_version; revision; PK(owner_id, provider_id). A paid connection with use_router=1 requires budget > 0.

model_catalog (IMPLEMENTED T98, migration 0018_model_catalog.sql, 2026-11-08): provider_id TEXT CHECK IN('openai','anthropic','gemini','deepseek','openrouter','groq'); model_id TEXT 1–128 characters; capabilities_json TEXT NOT NULL, JSON object ≤ 4 KiB {text, vision, context_tokens|null, tools}; prompt_price_micro_usd and completion_price_micro_usd INTEGER NULL (NULL = unknown) 0–1,000,000,000 per million tokens; retention_policy_json TEXT NULL, JSON object ≤ 4 KiB {source_url (https), checked_at, classes_allowed ⊆ {P0,P1,P2} without duplicates, zdr, safety_retention}; checked_at INTEGER ≥ 0; quarantined_at INTEGER NULL; updated_at INTEGER ≥ 0; PRIMARY KEY (provider_id, model_id). No foreign keys and no personal content. The application parser is stricter than the CHECKs (exact keys); a stored row that no longer parses is treated as absent. Rows older than 30 days are not routable for paid or P2 use (worker/src/services/providers/catalogPolicy.ts).

model_evaluations (IMPLEMENTED T105, migration 0020_model_evaluations.sql, 2026-11-08): id TEXT(36) PK; provider_id (the six catalog providers); model_id 1–128; task_class CHECK IN('bangla_general','technical'); set_version; set_sha256 (64 hex, canonical JSON of the whole set); items 1–100; score 0–1000 (passed per thousand); failures ≤ items; provider_errors ≤ failures; p50_ms, p95_ms NULL or ≥ 0 with p95 ≥ p50; failed_item_ids_json (JSON array of item IDs ≤ 4 KiB, never text); approval_run_id TEXT(36); run_at; evidence_ref ≤ 300 NULL; index (provider_id, model_id, task_class, run_at). No prompts or answers.

router_usage: owner_id, provider_id, period 'month:YYYY-MM', reserved_micro_usd, settled_micro_usd, reconciled_at nullable; PK(owner_id, provider_id, period); reservations are guarded UPDATEs like paid_usage_buckets.

egress_records (IMPLEMENTED T103, migration 0019_egress_records.sql, 2026-11-08): id TEXT(36) PK; owner_id FK owners ON DELETE CASCADE; task_id, turn_id TEXT(36) NULL; channel CHECK IN('api','manual_handoff'); data_class CHECK IN('P0','P1','P2'); provider_id TEXT 1–40 (the app for manual_handoff, R42); model_id TEXT 1–128 NULL, required for api and NULL for manual_handoff (table CHECK); endpoint_policy_version TEXT 1–200 (`provider/model@<policy checked_at>`, `…@no-policy` or `uncatalogued`); bytes INTEGER ≥ 0; sha256 TEXT, 64 lower-case hex; created_at; index (owner_id, created_at). Never content; P3 never reaches this table because it never leaves. Written by worker/src/services/egressGate.ts before the single request; no record, no request.

tasks / task_role_stages / task_events (revision2–3): tasks.kind adds 'router'; status adds needs_input, awaiting_approval, paused_budget, reconciliation_required where missing; task_role_stages adds provider_id and model_id bound at approval; task_events gains types review_request, finding, answer and owner_input with sender_role, target_role and max_followups; owner_input carries kind (text, handoff_answer, handoff_limit, handoff_skip, paid_confirm), step_id and plan_hash, and a handoff_answer is stored as untrusted text with source 'handoff:<app>' (R42). Plan steps record rung ('rar','free','handoff','paid') and skip_reason.

## Per-provider caps (implemented 2026-11-10, T87b, migration 0021; supersedes the planned paid_provider_caps table)

paid_policy.provider_caps_json TEXT NOT NULL DEFAULT '{"anthropic":5000000,"openai":5000000}' CHECK valid JSON object ≤ 2,000 chars ({family: micro-USD per UTC month}; validated again in the Worker: ≤ 10 families, ^[a-z0-9][a-z0-9._-]{0,39}$, 0–10,000,000,000). paid_family_usage: owner_id FK owners CASCADE; family TEXT 1–40 chars [a-z0-9._-]; period 'month:YYYY-MM'; reserved_micro_usd, recorded_micro_usd, calls INTEGER ≥ 0; updated_at; PRIMARY KEY (owner_id, family, period). Not exported.

### Original plan (kept for history)

paid_provider_caps: owner_id FK owners CASCADE; family TEXT CHECK lower-case [a-z0-9-]{1,40}; monthly_cap_micro_usd INTEGER CHECK 0–10,000,000,000; revision INTEGER default 0; updated_at TEXT; PRIMARY KEY (owner_id, family). Usage per family per month lives in paid_usage_buckets with a family-scoped key (exact shape fixed in T87b). Additive migration (next free number, 0021 expected); not exported; included in the T89-style owners rebuild list.

## Provider CHECK widened for Cloudflare Workers AI (implemented 2026-11-10, T96b, migration 0022)

turns.provider_id, usage_buckets.provider_id and account_usage_buckets.provider_id now CHECK IN('openrouter','gemini','groq','cloudflare'). SQLite cannot alter a CHECK, so 0022 rebuilds these three tables plus turn_attachments (its ON DELETE CASCADE to turns would otherwise empty it during DROP) with the T89 method: new copies with explicit column lists, old tables dropped children first, renames, indexes idx_turns_owner_status_created, ux_turns_one_active_per_owner and idx_turn_attachments_owner recreated. Columns, defaults, other CHECKs and keys are unchanged. Agent tables (tasks, task_model_calls) keep CHECK IN('openrouter','gemini','groq'). tests/integration/migration-0022.test.ts proves identical rows, valid foreign keys, restored indexes and the cascade on a populated pre-0022 database.

## Chat secret override metadata (implemented 2026-12-14, T128a, migration 0023)

turns.secret_override TEXT DEFAULT NULL, CHECK NULL or a JSON array of 1–3 items, at most 80 characters. It holds only the Confirm-tier kinds (`card_number`, `password`, `account_number`) the person confirmed as "not a secret" before the turn was accepted, e.g. `["card_number"]`; never text, spans, hashes or counts. Additive `ALTER TABLE … ADD COLUMN`, no rebuild; older code ignores it. Not exported or imported yet (export/import unchanged; T128b decides the "sent after a secret warning" marker). Block-tier secrets are never stored: those turns are refused before the acceptance batch (04_TRD.md "T128a implementation").

## Profile photo (T149, migration 0024; on staging since 2026-12-23)

profile_photos: owner_id TEXT PK, FK owners ON DELETE CASCADE; jpeg BLOB, 4 to 65,536 bytes; updated_at INTEGER ≥ 0, which only grows and serves as photo_version. One 256px square JPEG per person, redrawn on the device so location and other metadata are dropped. Readable only by that person. New table only: no rebuild, no existing row changes, older code ignores it. The personal JSON export does not contain it; the operator backup does. The name uses the existing owners.display_name.

## Knowledge notes (T151, migration 0025; on staging since 2026-12-24)

knowledge_notes: id TEXT(36) PK; owner_id FK owners ON DELETE CASCADE; title TEXT 1–120; body TEXT 1–2,000; updated_at INTEGER ≥ 0; UNIQUE(owner_id, title), which is also the owner index. Caps in the guarded write: 200 notes and 200,000 characters of titles and texts per person. New table only: no rebuild, no existing row changes, older code ignores it. The personal JSON export does not contain these notes; the page downloads them as .md.

## Site bots (T152, migration 0026; live on staging since 2026-12-24)

- children: id TEXT PK, 2–40 characters (ids are listed in shared/contracts/children.ts); enabled 0/1 default 0; daily_limit 1–200 default 30; revision; updated_at. A child without a row is off.
- child_usage: child_id FK children ON DELETE CASCADE; day (UTC day start in ms); attempts ≥ 0; PK(child_id, day). Rows older than 30 days are removed when the child asks.
- knowledge_notes.shared INTEGER NOT NULL DEFAULT 0 (0/1): the site bots may use this note. Replacing a note's text keeps it.

Additive: two new tables and one column, no rebuild; older code ignores them. Not in the personal JSON export.

## Child model spend (T163, migration 0027; not migrated yet)

- child_spend: month INTEGER PK (UTC month start in ms); reserved_micro_usd INTEGER ≥ 0 (worst case reserved before each paid child call, replaced by the provider-reported cost after it); updated_at. Rows are kept for the owner's history; no person, question or answer.
- `children` gains no column; the new child id `nabiad-shop` is in shared/contracts/children.ts.

Additive: one new table, no rebuild; older code ignores it. Not in the personal JSON export.

## Revision9 extension (R44–R51) — proposed, not migrated

Approved for documentation on 2026-11-10; **no migration may run until the owner separately approves implementation** (decision file Part C item 3). Planned numbering from 0028 (0023 is used by T128a, 0024 by T149, 0025 by T151, 0026 by T152, 0027 by T163); exact DDL is written in tasks T114–T120 and reviewed there. Additive only: no existing table is rebuilt and no existing row changes.

| Table | Key columns and constraints | Notes |
|---|---|---|
| tenants | id PK, type CHECK IN('personal','own','client'), name, status CHECK IN('active','disabled'), created_by FK owners, created_at, revision | 'client' rows refused by the application (D9-02) |
| tenant_memberships | tenant_id FK, principal_id FK owners, role CHECK IN('tenant_owner','business_admin','analyst','approver','member'), status, created_at, revision; UNIQUE(tenant_id, principal_id) | personal tenant: the person as tenant_owner of their own tenant only |
| business_workspaces | id, tenant_id FK, name, timezone, currency, status, revision; PK(id); UNIQUE(tenant_id, id) | composite target for child foreign keys |
| workspace_roles | tenant_id, workspace_id, principal_id, role CHECK IN('business_admin','analyst','approver'), revision; FK (tenant_id, workspace_id); UNIQUE(workspace_id, principal_id) | explicit assignment required (D9-03) |
| assets | id, tenant_id, workspace_id, asset_type CHECK IN('woocommerce_store'), external_id, display_name, status; FK (tenant_id, workspace_id); UNIQUE(asset_type, external_id) | one store belongs to one tenant |
| connections | id, tenant_id, asset_id FK, provider CHECK IN('woocommerce'), scopes_json (read-only set), health, checked_at, revoked_at, revision | credential never in this row |
| connector_keys | id, connection_id FK, ciphertext, iv, last4, created_at | ADR14 construction; deleted on revoke |
| metric_snapshots | id, tenant_id, asset_id, range_start, range_end, timezone, currency, metrics_json, sources_json, record_counts_json, input_sha256, retrieved_at | numbers for ADR16 reports |
| audit_events | id, tenant_id, principal_id, action, resource_type, resource_id, decision CHECK IN('allowed','denied'), reason_code, request_id, created_at | append-only; purge after 180 days (D9-08); no content, secrets or customer fields |

Backfill (one migration after the tables): one personal tenant and membership per existing person; one own-business tenant with the owner as tenant_owner. Verification per RUNBOOK: backup drill → row counts before → apply locally, then staging → existing table counts equal, new counts as expected → `PRAGMA foreign_key_check` empty. Rollback: older code ignores the new tables; Time Travel bookmark and the encrypted backup. The personal JSON export is unchanged; the operator backup includes the new tables.

## T166 — Decision intelligence

No schema change. Decision preview uses bounded request metadata and returns an ephemeral result; it creates no receipt, decision-memory or approval row. Existing authentication may update ordinary activity metadata.

## T167 — `decision_memory` (migration 0028, code only)

New expand-only table: client UUID primary key, `owner_id` FK → owners (cascade delete); `draft_json` validated immutable question (800 characters), domain and 2–10 options (label 120, numeric 0–100 ratings, risk, reversibility); `result_json` immutable server-computed contract result; `outcome` pending/helpful/not_helpful/uncertain; feedback up to 500 characters; revision (initial 0), created_at/updated_at epoch milliseconds. JSON validity/size, status, revision and time constraints; index owner_id, updated_at DESC, id. API uses owner predicates, prepared SQL, atomic per-owner cap of 100 and revision-checked feedback/deletion. Decision records are separate from Chat memory; no automatic context injection. Export is owner-requested JSON, not a restore/import feature. No remote migration run.

## T168 — ASI Command Center

No schema change and no migration. `GET /api/v1/admin/command-center` performs read-only `SELECT` aggregations over existing migrations `0001`–`0028` (`decision_memory`, `tasks`, `task_steps`, `approvals`, `devices`, `children`, `child_usage`, `child_spend`, `knowledge_notes`, `memories`, `model_catalog`, `model_evaluations`) with zero writes and strict `owner_id` filtering on per-user tables.

## T169 — Tally Read-Only Office OS

No schema change, no migration, and zero D1 mutations. `POST /api/v1/admin/office/tally-reconcile` computes ephemeral in-memory reconciliation and BOM wastage audit results bound by SHA-256 digests without persisting business or accounting data to D1.

## T170 — L0–L4 Cascade Plan Preview

No schema change, no migration, and zero D1 mutations. `POST /api/v1/admin/cascade-preview` reads existing owner-scoped `devices`, `paid_policy`, `paid_usage_buckets`, and account-wide `model_catalog`/`model_evaluations` tables via a single read-only batch.

## T171 — Personal Jarvis Daily Briefs

No schema change, no migration, and zero D1 mutations. `GET /api/v1/admin/jarvis/daily-brief` performs read-only owner-scoped `SELECT` count queries over existing migrations `0001`–`0028` (`decision_memory`, `tasks`, `task_steps`, `approvals`, `devices`, `conversations`, `memories`, `children`, `child_usage`).

## T172 — Business OS Economics Simulator

No schema change, no migration, and zero D1 mutations. `POST /api/v1/admin/business/economics-simulate` computes ephemeral in-memory unit-economics and 3-scenario simulations bound by SHA-256 without storing financial data in D1.

## T173 — Governed RSI Evolution Studio

No schema change, no migration, and zero D1 mutations. `GET /api/v1/admin/rsi/studio` reads owner-isolated aggregates via existing migrations `0001`–`0028` (reusing `readCommandCenterTelemetry`), and `POST /api/v1/admin/rsi/evaluate` produces ephemeral SHA-256 bound proposal packets without writing to D1.

