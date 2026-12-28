# 06 — Atomic implementation roadmap and execution tracker

Status: implementation authorized by the owner on 2026-10-30. Revision8 (2026-11-06) adds the multi-AI Router as T97–T110 (Milestone R); revision8.1 adds the provider ladder and subscription handoff as T111. Revision5 (2026-10-31) adds Chat inputs and memory as T76–T82, revision6 adds opt-in paid fallback for Chat as T83–T87 and revision7 adds invited family members as T88–T92 (member Agent T94 in Milestone B), all Chat items before T23. **87 of 155 DONE on 2026-12-14.** 63 TODO and 5 BLOCKED (T44, T105 and T125–T127). The task rows and [approval register](APPROVAL_REGISTER.md) govern scope. Staging is last verified at schema 0022. [Migration 0023](RUNBOOK.md#9-staging-migration-0023), live acceptance and production deployment remain separate.

References: [PRD](01_PRD.md), [Flows](02_AppFlow.md), [UI](03_UI_Spec.md), [TRD](04_TRD.md), [Schema](05_Schema.md).

## Execution rules

Read all six docs and agent file; select one task whose dependencies are DONE; inspect existing code; implement smallest increment; run listed verification; update this tracker with date/result/evidence; then report next task. Missing prerequisite, credentials or failed checks means BLOCKED, not DONE. Do not guess versions or bypass failed auth/cost gates. T00 is the next eligible planning/verification task after separate implementation authorization. Atomic tasks group only one feature boundary; where failures require more work, append child tasks with dependency and verification rather than mark parent complete.

Task priority is release importance, not permission to skip prerequisites. Every task includes phase, priority, requirement traceability, exact expected result, verification and Definition of Done. Tests run with provider mocks except T26's explicitly invoked smoke. No paid service/purchase is authorized by this document.

## Milestone A — Chat foundation

Tasks T00–T27 retain the Chat baseline. Shared foundation supports Agent; Chat release T27 is optional before Agent implementation and is not an Agent dependency.

## Phase 0 — Project Foundation

### T00 — Verify proposed assumptions, authorization to implement, exact versions, free-tier eligibility, Access hostname and D1 capacity.

- Phase / priority / status: 0 / P0 / DONE
- Dependencies: —
- PRD: R01,R03,R05,R07; specifications: 04_TRD.md.
- Expected outcome: Decision register with source URLs, exact compatible package patches, account/hostname proof and documented import limits; no guessed pins.
- Verification: Manual official-doc/account review; no app code before authorization.
- Definition of Done: Gate record complete; owner scope decisions captured; otherwise BLOCKED.
- Evidence / blockers: 2026-10-30. Owner authorized implementation in chat. Gate register recorded in 04_TRD.md "T00 verification gate register": G1 exact pins from npm peer/engine metadata and nodejs.org; G3 D1 limits, batch-transaction and Time Travel docs; G4 OpenRouter free limits, free router and /models pricing schema; G5 authorized. G2 owner account/hostname proof split into child task T00b (BLOCKED) so it gates T05, not code foundation. Documentation review only; no app test claimed.

### T00b — Owner Cloudflare account, Access team/audience and hostname proof (G2 child of T00).

- Phase / priority / status: 0 / P0 / DONE
- Dependencies: T00
- PRD: R01,R07; specifications: 04_TRD.md T00 register G2.
- Expected outcome: Owner's Cloudflare account with Zero Trust Free enabled, team domain, Worker-level or hostname Access application on the workers.dev hostname, AUD tag, verified owner sub, D1 database created; all values kept private (never committed).
- Verification: Manual dashboard/account review with the owner; no purchase.
- Definition of Done: Private values available to the operator; proof that workers.dev + Access works at $0; otherwise BLOCKED with an alternative for review.
- Evidence / blockers: 2026-10-31 DONE (owner dashboard, screenshots reviewed in chat; no purchase): Zero Trust Free active at $0/month (50 seats); team domain chosen; Cloudflare identity provider; workers.dev subdomain set; D1 database `rar-ai-staging` created; self-hosted Access application on the staging workers.dev hostname with a single Allow policy limited to the owner's email, 24h session; AUD tag recorded; owner sub obtained from `/cdn-cgi/access/get-identity` after a real login. Account identifiers are kept only in the git-ignored `wrangler.staging.jsonc` (template `wrangler.staging.example.jsonc`) and are not recorded here.

### T01 — Create runtime/package foundation and repository folders.

- Phase / priority / status: 0 / P0 / DONE
- Dependencies: T00
- PRD: R01,R02,R07; specifications: 04_TRD.md.
- Expected outcome: Exact package pins, lockfile, Node/npm pin, verified compatibility_date; no production secrets.
- Verification: npm ci; npm run typecheck; npm run build
- Definition of Done: Clean reproducible build with version evidence in TRD.
- Evidence / blockers: 2026-10-30 commit beaf4cd. `npm ci` OK (92 packages); `npm run typecheck` OK (web, worker, node, integration projects); `npm run build` OK (vite build + `wrangler deploy --dry-run`). `wrangler dev` probe: unknown /api path -> JSON 404 with no-store and CSP; deep link -> SPA HTML. Pins and compatibility_date 2026-10-23 recorded in 04_TRD.md. Local runtime Node 22.23.4 (sandbox); pinned Node 26.13.0 runs in CI.

### T02 — Add validation tooling and CI contracts.

- Phase / priority / status: 0 / P0 / DONE
- Dependencies: T01
- PRD: R01,R03; specifications: 04_TRD.md.
- Expected outcome: Lint/type/unit/integration/build script definitions; mock-only CI; pinned action SHAs.
- Verification: npm run lint; npm run typecheck; npm run test:unit
- Definition of Done: CI passes without provider credentials; secret scan clean.
- Evidence / blockers: 2026-10-30 commit d54f364. `npm run lint` (ESLint 0 warnings + Prettier) OK; `npm run typecheck` OK; `npm run test:unit` 3/3 passed; `npm run test:integration` passed in workerd; `npm run secret-scan` clean. CI workflow .github/workflows/ci.yml uses pinned action SHAs, contents:read, no credentials, mock-only. CI result on GitHub recorded in the completion report.

### T03 — Implement D1 migrations and transactional repository primitives.

- Phase / priority / status: 1 / P0 / DONE
- Dependencies: T02
- PRD: R04,R05,R06,R08; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: All schema constraints/indexes, guarded batch helper, snapshot and partial-index support proven.
- Verification: npm run test:integration -- schema
- Definition of Done: Actual local D1/Workers binding tests prove rollback, lease and concurrent guard behavior.
- Evidence / blockers: 2026-10-30 commit f5875b1. `npm run test:integration -- schema` 15/15 passed on local workerd/D1 (Miniflare via @cloudflare/vitest-plugin): constraints, Unicode title bounds, composite ownership FK, cascade + retry SET NULL, partial unique one-active-turn index, provider-scoped buckets, batch rollback on later constraint failure, lease loser writes nothing, stale revision blocks writes, expired-lease reclaim/holder-only release, 1 winner of 6 concurrent acceptance batches, batch snapshot reads. `wrangler d1 migrations apply DB --local` applied 0001-0005. Includes migration 0005 (see 05_Schema.md notes). Staging D1 re-verification remains in T05/T21.

### T04 — Implement owner provisioning and JWT validation.

- Phase / priority / status: 1 / P0 / DONE
- Dependencies: T03
- PRD: R01; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: Trusted issuer/JWKS/audience/subject checking; no public enrollment or runtime auth bypass.
- Verification: npm run test:integration -- auth
- Definition of Done: Forged/expired/wrong-sub/aud and missing tokens denied; valid owner accepted.
- Evidence / blockers: 2026-10-30 commit 8d7331a. `npm run test:integration -- auth` 13/13 passed: valid owner accepted; missing, expired, not-yet-valid, wrong audience, wrong issuer, forged same-kid, alg none, HS256, tampered payload -> 401; other identity and unprovisioned owner -> 403; spoofed identity headers ignored; misconfigured team domain and JWKS failure deny; production entry denies test-signed tokens. scripts/provision-owner.mjs verified locally (invalid sub rejected; second owner rejected by singleton constraint).

### T05 — Configure staging Access topology and validate direct-origin protection.

- Phase / priority / status: 1 / P0 / DONE
- Dependencies: T04,T00b
- PRD: R01,R07; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: Same-origin protected hostname, preview restrictions, PWA session behavior and logout procedure.
- Verification: Manual real-host Access and direct-origin negative tests
- Definition of Done: Owner login succeeds on Windows/Android; no direct-origin data or quota access; no unapproved purchases.
- Evidence / blockers: 2026-10-31 DONE. Staging deploy authorized by the owner in chat (staging only); production not deployed. Executed on the owner's Windows PC: `npm run deploy:staging` (wrangler 4.156.0) succeeded; `node scripts/provision-owner.mjs --remote --config wrangler.staging.jsonc` executed 2 commands on remote staging D1 (owners + settings rows, proving migration 0001 tables exist); `preview_urls` false; workers.dev is the only hostname (no custom route). Windows Chrome: owner Access login succeeded; authenticated `GET /api/v1/test` returned JSON `NOT_FOUND` with request_id, proving Access JWT verification (RS256/JWKS/iss/aud), OWNER_SUB match and owners-row lookup on real Cloudflare. Unauthenticated `curl.exe` to `/api/v1/test` returned `302` to the team's Access login (no app data or JSON body). `/cdn-cgi/access/logout` showed "You successfully logged out" and the next visit required login again. Android Chrome: login via the Cloudflare identity provider succeeded and the app shell loaded. Session 24h; PWA install behavior is verified later in T16/T22. Full remote migration list (0002-0005) is re-checked at the first staging step of T06 and in T21.

### T06 — Implement /me and settings persistence.

- Phase / priority / status: 1 / P0 / DONE
- Dependencies: T05
- PRD: R01,R09; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: Sanitized bootstrap, validated preferences and revision CAS.
- Verification: npm run test:integration -- settings
- Definition of Done: Defaults, invalid enums, conflicts and unauthorized access covered.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1; staging redeploy by the owner pending). Added GET /api/v1/me, GET/PATCH /api/v1/settings, exact-match owner router, same-origin/Fetch-Metadata guard and bounded strict JSON reader (see 04_TRD.md T06 notes). `npm run test:integration -- settings` 22/22 passed: sanitized /me (no sub/owner ID), 401/403 identity checks, provisioning defaults system/bn/0, update + revision+1 persisted, stale revision 409 with no write, 2 concurrent writers -> exactly one 200 and one 409, invalid enums/missing/unknown/owner fields 400, malformed JSON 400, text/plain 415, >16 KiB 413, missing/foreign/look-alike Origin and cross-site Fetch Metadata 403 with no write, unauthenticated PATCH 401, unsupported method JSON 404. `npm run test:unit` 16/16 (13 new validation cases); full `npm run test:integration` 53/53; `npm run typecheck`, `npm run lint`, `npm run build`, `npm run secret-scan` OK.

## Phase 2 — Core Backend & API

### T07 — Implement conversation create/list/read endpoints.

- Phase / priority / status: 2 / P1 / DONE
- Dependencies: T06
- PRD: R04,R05; specifications: 04_TRD.md.
- Expected outcome: Idempotent UUID create, escaped title search, stable cursor and older-turn paging.
- Verification: npm run test:integration -- conversation-read
- Definition of Done: Owner filtering and pagination verified with Unicode fixture.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1). POST/GET /api/v1/conversations and GET /api/v1/conversations/:id with a parameterised owner router. `npm run test:integration -- conversation-read` 31/31 passed: 201 default title and revision 0; trimmed Bangla/emoji title; 120 code points (240 UTF-16 units) accepted and 121 rejected; same owned ID returns the existing row 200 unchanged; invalid/non-canonical UUID, blank, multi-line, lone-surrogate, non-string title and unknown/owner fields 400 with no write; Origin 403 and missing JWT 401; updated_at desc + id desc tie-break paging with no gaps/duplicates; default 30 per page; literal search for %, _ and \\ and Bangla substrings; cursor bound to normalized query, tampered/foreign cursors 400; limit 0/31/abc/-1/1.5 rejected; query >120 code points 400; 250-turn Unicode fixture returns latest 100 in display order then 100 and 50 older turns; cursor from another conversation 400; unknown/malformed IDs JSON 404; repository owner filter proven with a non-owner ID (list empty, read null, create IDEMPOTENCY_CONFLICT, row unchanged). `npm run test:unit` 20/20; full integration 84/84; typecheck, lint, build, secret-scan OK. Open item: conversation-count storage admission (100-conversation export bound, STORAGE_LIMIT) is not enforced on create yet; STORAGE_LIMIT is not in the shared error catalog and is decided with the import/export tasks.

### T08 — Implement rename/delete and revision guards.

- Phase / priority / status: 2 / P1 / DONE
- Dependencies: T07
- PRD: R04,R05; specifications: 04_TRD.md.
- Expected outcome: CAS mutation, active-generation delete block and hard-delete cascade.
- Verification: npm run test:integration -- conversation-write
- Definition of Done: Concurrent rename/delete and stale revisions cannot silently overwrite.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1). PATCH and DELETE /api/v1/conversations/:id. `npm run test:integration -- conversation-write` 24/24 passed: rename trims Unicode title, revision+1, updated_at advances; stale rename 409 REVISION_CONFLICT keeps the winner; 2 concurrent renames -> one 200 + one 409; invalid title/revision/unknown fields 400 with no write; unknown/malformed ID 404; foreign Origin 403; delete hard-deletes and cascades only that conversation's turns while other conversations, settings and usage_buckets remain; stale delete 409; live generation (active turn holding an unexpired owner lease) -> 409 BUSY with nothing deleted; a live generation in another conversation does not block; an active turn with an expired (stale) lease does not block; concurrent rename+delete -> exactly one winner; 2 concurrent deletes -> 200 + 404; missing body 400, text/plain 415, missing Origin and cross-site 403. Full integration 108/108, unit 20/20, typecheck, lint, build, secret-scan OK. Finding: local D1 counts cascaded child deletes in meta.changes, so delete detects its row with RETURNING (recorded in 04_TRD.md).

### T09 — Implement free-only model registry.

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T06
- PRD: R03; specifications: 04_TRD.md.
- Expected outcome: Strict upstream URL, sanitized text-only model allowlist,5-minute cache and fail-closed behavior.
- Verification: npm run test:unit -- model-policy
- Definition of Done: Paid IDs, stale registry, malformed prices, plugins/fallback injection rejected.
- Evidence / blockers: 2026-10-31 DONE (mock upstream only; no real key or quota used). Policy re-verified against official docs the same day: /api/v1/models schema (pricing strings incl. request/image/web_search/internal_reasoning/cache fields, `discount` number, `overrides` array; architecture input/output modalities) and `openrouter/free` listed with zero prompt/completion pricing. `npm run test:unit -- model-policy` 13/13 passed: only `openrouter/free` and lowercase `vendor/model:free` IDs (<=200) qualify; allowlist drops paid IDs/duplicates; every present price field must be a zero string (non-zero request/web_search/internal_reasoning/unknown price, numeric prices, -1 router prices, non-empty overrides rejected); allowlist intersected with text-in/text-out registry entries; malformed payload never means 'all allowed'; labels sanitized; snapshot older than 5 minutes or from the future rejected; fixed URL https://openrouter.ai/api/v1/models with bearer auth; 5-minute cache with single in-flight fetch; cold/expired cache, HTTP error, malformed, >8 MiB or redirect responses fail closed with MODEL_UNAVAILABLE; missing key fails closed without calling upstream; completion body builder emits only model/messages/stream/max_tokens (models fallback arrays, plugins, provider, tools, transforms dropped; max_tokens clamped to 2048). `npm run test:integration -- models` 4/4: GET /api/v1/models returns only the verified-free subset with checked_at, 503 MODEL_UNAVAILABLE on registry failure or missing key, 401 before any upstream call. Full unit 33/33, integration 112/112, typecheck, lint, build, secret-scan OK. Open: per-entry Agent mode eligibility field is defined with the Agent model broker (T32); `provider.allow_fallbacks` is not sent until T11 verifies its semantics with the free router.

### T10 — Implement turn reservation and local quota API.

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T07,T09
- PRD: R02,R05,R08; specifications: 04_TRD.md.
- Expected outcome: Atomic idempotency, owner lease, UTC day/minute accounting and stale recovery.
- Verification: npm run test:integration -- turn-reservation
- Definition of Done: Concurrent devices and duplicate request IDs produce one accepted dispatch; quota does not reset on delete.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1; no provider calls). reserveTurn/recoverStaleTurns/markDispatching repositories and GET /api/v1/usage. `npm run test:integration -- turn-reservation` 23/23 passed: one batch creates the accepted turn, claims the 120 s lease, bumps revision and increments UTC day+minute buckets; live lease -> BUSY with nothing written; ordinals increase after finalization; identical duplicate request_id replays the stored turn (even completed) with no new turn or quota; changed text/model/provider/retry_of/conversation -> IDEMPOTENCY_CONFLICT; 6 concurrent devices -> exactly 1 accepted, 1 turn, 1 attempt, revision 1; 6 concurrent duplicates of one request_id -> one acceptance and five replays of the same turn; stale revision 409 and unknown conversation 404 with no lease/turn/quota; daily cap summed across providers (40+5) and a lower operator cap -> LOCAL_QUOTA, next UTC day fresh; 10/minute cap -> LOCAL_QUOTA, next minute fresh; deleting the conversation keeps day usage; expired-lease active turn recovered as interrupted/LEASE_EXPIRED with its conversation revision bumped and attempt preserved, never replayed; a device holding the pre-recovery revision gets 409; live lease not recovered; active turn not holding the lease recovered; retry_of only for a terminal turn in the same conversation; markDispatching once and only for the live holder; GET /usage sums today across providers, limit 45, provider_limit_known false, prunes rows older than 30 days; 401 without JWT. `npm run test:unit -- turn-validation` 13/13 (request body, 12,000 code-point bound, UTC buckets, daily cap never above 45). Full unit 46/46, integration 135/135, typecheck, lint, build, secret-scan OK. Proposed (nonblocking, review with owner): stale-recovery error code `LEASE_EXPIRED` and `utc_day` as a YYYY-MM-DD string.

### T11 — Implement provider streaming adapter and context assembly.

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T10
- PRD: R02,R03,R08; specifications: 04_TRD.md.
- Expected outcome: Bounded successful-turn context; safe SSE parsing, timeouts, no hidden retries or tools.
- Verification: npm run test:unit -- provider-stream
- Definition of Done: Chunk split/error/DONE/empty/context-limit fixtures pass with mocked upstream.
- Evidence / blockers: 2026-10-31 DONE (mocked upstream only). Streaming format re-checked against https://openrouter.ai/docs/api-reference/streaming the same day (`: OPENROUTER PROCESSING` comments, `data: [DONE]`, pre-stream HTTP errors with JSON `error`, mid-stream `error` event with `finish_reason: "error"` on HTTP 200, top-level `model` per chunk, abort stops supported providers). `npm run test:unit -- provider-stream` 30/30 passed: one POST to the fixed /chat/completions URL with bearer auth and only model/messages/stream/max_tokens; text reassembled across 3-byte chunks splitting UTF-8, CRLF and keep-alive comments; stops at [DONE]; usage-only final chunk is not output; mid-stream error keeps partial text and never exposes the upstream message; numeric 429/402 mid-stream codes mapped; finish_reason error without object fails; malformed chunk fails (no corrupted 'completed'); stream ending without [DONE]/finish reason fails; empty or whitespace output -> PROVIDER_EMPTY; HTTP 400 context-length -> CONTEXT_LIMIT, 400/401/502/503 -> PROVIDER_ERROR, 402 -> UPSTREAM_ACCOUNT_REQUIRED, 404 -> MODEL_UNAVAILABLE, 408 -> PROVIDER_TIMEOUT, 429 -> PROVIDER_RATE_LIMIT; network failure not retried (1 fetch); idle timeout and overall deadline (even with keep-alives) -> PROVIDER_TIMEOUT; caller abort -> aborted with partial text; 32,000 code-point cap -> OUTPUT_LIMIT with exactly 32,000 kept; unsafe actual-model ignored; reasoning fields ignored; context: system + oldest-first successful turns + new text, max 12 turns with omission flag, whole oldest turns dropped to stay <= 24,000 code points, new 12,000-code-point text never trimmed, no gaps. Full unit 76/76, integration 135/135, typecheck, lint, build, secret-scan OK.

### T12 — Connect generation finalization/status/cancel.

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T11
- PRD: R02,R05,R08; specifications: 04_TRD.md.
- Expected outcome: Durable terminal states, request status reconciliation, cancel/complete race and no replay.
- Verification: npm run test:integration -- generation
- Definition of Done: At most one terminal transition; DB failure never emits completed; crash test never auto-replays.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1, mocked upstream; no real provider call). POST /api/v1/conversations/:id/turns (SSE), GET /api/v1/turns/:id, POST /api/v1/turns/:id/cancel. `npm run test:integration -- generation` 21/21 passed (and 3 repeated runs of the race-sensitive suites, 68/68 each): accepted -> deltas -> completed with conversation_revision 1 then 2 and the terminal DB commit before `completed`; lease released; prior completed turns sent as context while failed turns are excluded; duplicate identical request returns stored turn as JSON with no provider call or quota; changed body 409 before any call; paid, non-allowlisted model and disabled provider -> 503 MODEL_UNAVAILABLE with no turn/quota; unreachable registry fails closed; live lease -> HTTP 409 BUSY without a stream; provider 429/402, mid-stream error (partial text kept), empty output and context rejection persist failed turns with error events, one attempt and one upstream call; >32,000 code points -> interrupted/OUTPUT_LIMIT with 32,000 kept; simulated D1 failure at finalization emits STORAGE_UNAVAILABLE and never `completed`, the turn stays dispatching and after lease expiry GET /turns reconciles it to interrupted/LEASE_EXPIRED with no second provider call; cancel during streaming wins (interrupted/CANCELLED, revision 2, lease released) and the late stream emits a CANCELLED error instead of overwriting; cancel is idempotent and leaves completed turns unchanged; client disconnect -> interrupted/CLIENT_DISCONNECTED with partial text and lease released; GET /turns returns turn + conversation_revision, unknown/malformed 404; foreign Origin/cross-site 403, non-empty cancel body 400, >128 KiB turn body 413. Full unit 76/76, integration 156/156, typecheck, lint, build, secret-scan OK. Proposed (nonblocking): turn error codes CANCELLED and CLIENT_DISCONNECTED; turn status DTO {turn, conversation_revision}.

### T13 — Implement consistent JSON export.

- Phase / priority / status: 2 / P1 / DONE
- Dependencies: T08,T12
- PRD: R06; specifications: 04_TRD.md.
- Expected outcome: Versioned owned snapshot and explicit active-turn omission; no identity/key/usage export.
- Verification: npm run test:integration -- export
- Definition of Done: Unicode round trip and snapshot integrity verified; oversized exports fail explicitly.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1). GET /api/v1/export. `npm run test:integration -- export` 6/6 passed: schema_version 1 document with exported_at, settings {theme, locale}, conversations (title, created_at, terminal turns with input/output/model_id/provider_id/status/created_at) read in one batch snapshot; exact round trip of Bangla, emoji, quotes, backslash, newline and tab; attachment filename rar-ai-backup-YYYY-MM-DD.json, no-store; active turn omitted with omitted_active_count 1 and its text absent; no owner/sub/conversation/request IDs, lease, revision or usage in the file; empty conversations exported; 101 conversations and >5 MiB content both fail explicitly with 413 EXPORT_TOO_LARGE (no truncation); 401 without JWT, 403 cross-site. Full unit and integration suites, typecheck, lint, build, secret-scan OK. Proposed (nonblocking): EXPORT_TOO_LARGE uses HTTP 413 and STORAGE_LIMIT (for T14) uses HTTP 507; both codes are named in 04_TRD.md but had no status, so they were added to the shared error catalog. The export response is the raw document (not wrapped in {data}) so the file can be imported unchanged.

### T14 — Implement validated atomic import and storage admission.

- Phase / priority / status: 2 / P1 / DONE
- Dependencies: T13
- PRD: R06; specifications: 04_TRD.md.
- Expected outcome: Preview contract, regenerated IDs, strict bounds/unknown fields and exportability reservation.
- Verification: npm run test:integration -- import
- Definition of Done: Bad single record rolls back entire import; cap/race tests pass; no provider requests.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1; staging batch-size check pending). POST /api/v1/import, shared validator shared/validation/backup.ts (same code for the T19 preview) and storage admission for conversations, turns and imports. `npm run test:integration -- import` 30/30 passed: exported file (with exported_at/omitted_active_count) imports unchanged and re-exports identically incl. Unicode; IDs/ownership regenerated, importing twice makes new copies, retry_of NULL, finished_at = created_at, failed/interrupted stored with error_code IMPORTED; settings-only import applies settings and bumps revision; 19 invalid documents (one bad turn among good ones, active status, completed with blank output, unknown fields at each level, wrong schema version, title/input/output/model bounds, unknown provider, negative or >24 h future timestamps, 101 conversations, 1,001 turns, empty document, non-object) -> 400 with nothing written; 100 conversations / 1,000 turns imported in one atomic batch (~1,100 statements) and still exportable; >5 MiB body 413; 90 existing + 11 imported -> 507 STORAGE_LIMIT with nothing written, 10 fits; two racing 60-conversation imports -> one 200, one 507, 60 stored; live generation -> 409 BUSY; new conversation at 100 -> 507 and new turn at 1,000 turns -> STORAGE_LIMIT; foreign Origin 403, text/plain 415; no provider request made. Full unit 76/76, integration 192/192 (repeated full runs stable after ordering export by created_at, rowid; CI run 41119439932 for commit 2cea2dc failed in the integration step on that order-dependent round-trip test, and the fix commit 7796ebd passed CI), typecheck, lint, build, secret-scan OK. Staging gate (T21): confirm a ~1,100-statement D1 batch and the byte-budget estimate on real D1. Proposed (nonblocking): imported failed/interrupted turns use error_code IMPORTED; admission uses an estimated byte budget of 90% of 5 MiB with 200/100-byte row overheads and reserves 128,000 bytes for a new turn's answer.

## Phase 3 — Frontend & UI Integration

### T15 — Implement tokens, locale dictionaries and shared controls.

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T02,T06
- PRD: R07,R09; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Exact UI tokens, keyboard dialogs, safe Markdown and light/dark/system theme.
- Verification: npm run test:unit -- ui
- Definition of Done: Shared states, locale key parity and hostile Markdown fixtures pass.
- Evidence / blockers: 2026-10-31 DONE (unit level; visual/keyboard checks in a real browser follow in T16/T22). web/src/styles/tokens.css + base.css, bn/en dictionaries, I18nProvider, theme helpers, Markdown (react-markdown 10.1.0 + remark-gfm 4.0.1, pinned exactly) and shared controls (Button, TextInput/TextArea/Select, InlineAlert, ConfirmDialog on native <dialog>, StatusToast, Skeleton, local SVG icons). `npm run test:unit -- ui` 41/41 passed: tokens.css parsed and compared with the 03_UI_Spec.md tables (14 colors x light/dark/system-dark, type, space, radius, shadow, focus, layout incl. taskMax, z-index, motion, fonts, weights); no raw colors outside tokens.css; automated WCAG contrast for 13 text/boundary pairs in both themes (all >= 4.5:1 or 3:1); bn/en identical keys, no empty strings, identical placeholders, every API and turn error code has a recovery message, Bengali script for core labels, Asia/Dhaka date and Bengali digit formatting; 18 hostile Markdown fixtures (script/img/iframe/style/svg/details/on* handlers, javascript:/vbscript:/data: links in any case, javascript autolink, javascript and remote images, relative /api link) produce no active HTML, no unsafe href/src and no remote image; safe links get target=_blank rel=noopener noreferrer nofollow; Bengali/emoji paragraphs, GFM tables and fenced code preserved as escaped text; disabled button has linked adjacent reason, loading keeps label, icon-only tooltip, field label/hint/error wiring, alert roles/icon/reference, destructive dialog renders Cancel first, saved theme overrides system. Full unit 117/117, typecheck (5 projects), lint, build, secret-scan OK.

### T16 — Implement app shell, routing and auth lifecycle.

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T05,T15
- PRD: R01,R07; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Deep links, denied/expired/logout flows, drawer and help screen.
- Verification: npm run test:e2e -- auth-navigation
- Definition of Done: No private data after logout or HTML API fallbacks; mobile navigation usable.
- Evidence / blockers: 2026-10-31 DONE (browser e2e against the built SPA with mocked same-origin API; real Access flow was verified on staging in T05). App routes /, /chat, /chat/:id, /history, /settings, /help, /access-denied and not-found; lazy SessionProvider (private routes only call /me + /settings); API client with redirect:'manual', JSON-envelope-only parsing and no browser storage; ShellFrame with skip link, header, sidebar >= 768px and drawer below; fixed Access logout path. Installed exact pins selected in 04_TRD.md: @playwright/test 1.64.1, @axe-core/playwright 4.14.0 (axe-core 4.14.0). `npm run test:e2e -- auth-navigation` 27 passed, 1 skipped (mobile-only case on desktop) across desktop 1440px and mobile 360px: saved dark/en settings applied to <html> with aria-current nav; deep links /chat/:id and /history render the shell; landing redirects a signed-in owner; session expiry as 401 JSON, an Access 302 to the identity provider and an HTML gateway page all show a non-dismissable sign-in alert, never render the HTML and stop before /settings; 403 -> /access-denied with only one API call; /help and /access-denied make zero API calls; network failure -> Retry recovers; logout navigates to /cdn-cgi/access/logout with localStorage+sessionStorage empty before and after; unknown path -> not-found with Home; skip link is the first Tab stop; axe (WCAG 2.0/2.1/2.2 A+AA) finds no serious/critical violations on /chat and /help; mobile drawer aria-expanded, Escape closes and returns focus, navigation closes it, no horizontal overflow at 360px. CI now installs Playwright Chromium and runs `npm run test:e2e`. Unit 117/117, integration 192/192, typecheck (6 projects), lint, build, secret-scan OK.

### T17 — Implement model picker, composer and streamed message UI.

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T12,T16
- PRD: R02,R03,R08; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: IME-safe send, request IDs, Stop, Copy, explicit retry and unsaved-output state.
- Verification: npm run test:e2e -- chat
- Definition of Done: Accepted/delta/completed/error and offline interruption UI match AppFlow.
- Evidence / blockers: 2026-10-31 DONE (Playwright against the built SPA with mocked SSE/API; the real Worker stream is covered by T12 integration tests). ChatPage on one optional-segment route (/chat/:id?) so a new chat keeps its live stream when it receives its ID; ModelPicker (native select, Free badge, provider, Retry models); IME-safe Composer with counter from 80% of 12,000 code points; MessageList (user text plain, assistant via safe Markdown, actual model, Copy, failure label, explicit Retry); client SSE reader; per-session in-memory provider-data notice. `npm run test:e2e -- chat` 24/24 passed on desktop 1440px and mobile 360px (plus auth-navigation 27 passed/1 skipped, repeated twice): first send requires the provider notice (Cancel keeps the draft and sends nothing), creates the conversation with the first-prompt title, posts turn with UUID request_id/model/expected_revision 0, moves to /chat/:id, renders streamed Markdown with actual model and one completion announcement, clears the draft only after acceptance; Enter sends, Shift+Enter adds a line, Enter during IME composition does not send; provider error shows the localized failure and Retry sends retry_of with a new request_id and the latest revision; STORAGE_UNAVAILABLE after deltas labels the answer unsaved and does not refetch; a stream that ends without a terminal event triggers exactly one GET /turns/:id and no new POST; a request lost before acceptance retries only with the same request_id (server replay); Stop replaces Send, aborts and keeps the unaccepted draft without calling cancel; registry failure disables Send with a visible reason until Retry models succeeds; offline disables Send with an explanation; 12,001 code points shows counter and error and blocks Send; hostile output (img onerror, javascript: link) stays inert and Copy copies the plain Markdown text; a deleted conversation redirects to /chat with a notice. `npm run test:unit -- sse` 3/3 (chunk/UTF-8/CRLF/comment/malformed SSE, 60-code-point single-line title). Unit 120/120, typecheck, lint, secret-scan OK. CI for commit 932b73e failed in the e2e step (order-dependent mock in the lost-request test, reproduced locally 1 in 3 runs on mobile); fixed in 4dc750c, whose CI passed.

### T17b — Show a loading state for the model list in the composer (child of T17).

- Phase / priority / status: 3 / P2 / DONE
- Dependencies: T17
- PRD: R02,R09; specifications: 03_UI_Spec.md ModelPicker and Composer states.
- Expected outcome: While GET /models is still loading, the model picker shows a loading state and the composer hint says the models are loading, instead of "Choose an available free model first." (which reads like an error); the failed and empty states stay as they are.
- Verification: npm run test:e2e (delayed /models response shows the loading text, then the model and Free badge); npm run lint; npm run typecheck
- Definition of Done: No error-like message is shown while the list is loading; screen readers hear the loading state once.
- Evidence / blockers: Found 2026-11-05 during the T88 owner check: right after sign-in in a new incognito window the picker was empty with "Choose an available free model first." while the first /models request (cold registry fetch, up to 8 s) was still running. 2026-11-08 DONE (web only). ChatPage: while the first (or a retried) GET /models is running — no list yet and no failure — the Send and Retry reasons read "Loading free models…" / "Free model খোঁজা হচ্ছে…" (new key model.loading, en/bn) instead of chat.disabled.noModel; ModelPicker gets a `loading` prop and shows the same text as plain text with no selector. The composer's existing polite status line is the only live region carrying the text, so a screen reader hears it once. Failed and empty lists keep "No free model is available right now." with Retry models, and the "choose a model" text remains for a loaded list with no selection. tests/e2e/chat.spec.ts: 2 new tests × desktop+mobile = 4 passed — a held /models response shows the loading text, no selector, Send disabled, neither the "choose a model" nor the "unavailable" text, exactly one live region with the text; after release the Model selector, the Free badge and an enabled Send appear and the loading text is gone; Retry models after a failure shows the loading state again, then the model. Mutation checks (each reverted): 3 caught (hint back to the old text; picker loading branch removed, caught after adding the no-selector assertion; picker text made a second live region). Commands (2026-11-08): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 348 passed; `npm run test:integration` 539 passed; `npm run test:e2e` 329 passed + 3 skipped; `npm run check:bundle` OK; `npm run secret-scan` clean.

### T18 — Implement history, search and multi-device reconciliation.

- Phase / priority / status: 3 / P1 / DONE
- Dependencies: T08,T17
- PRD: R04,R05; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Cursor pagination, rename/delete, focus refresh, draft-safe conflict UI.
- Verification: npm run test:e2e -- history-sync
- Definition of Done: Two contexts see revision updates and preserve unsent draft on conflict.
- Evidence / blockers: 2026-10-31 DONE (Playwright with a stateful in-test conversation server shared by two browser contexts; Worker CAS/BUSY semantics are covered by T08 integration tests). HistoryPage (250 ms debounced title search, cursor Load more, empty vs no-results states, overflow menu with Rename/Delete, focus refresh), shared RenameDialog/DeleteDialog (also on the chat page), and ChatPage focus reconciliation. `npm run test:e2e -- history-sync` 16/16 passed on desktop and mobile: newest-first list and Bangla title search; empty state offers New chat; 35 items page 30 + 5, an invalid cursor reloads the first page; keyboard-opened overflow menu, rename dialog Escape cancels, blank title shows an inline error, Enter saves; a rename conflict from a second device keeps the typed title and saves after Reload; delete dialog shows the exact title with Cancel focused, deletes, and a live generation (409 BUSY) is explained without deleting; a revision change from another device appears on focus, keeps the unsent draft and blocks Send until acknowledged; a conversation deleted on another device returns to /chat with a notice and the draft kept. Full e2e 67 passed/1 skipped twice (after fixing an order-dependent mock in the T17 lost-request test), unit 120/120, typecheck, lint, secret-scan OK.

### T18b — Normalize Bangla text for conversation search and titles (child of T18).

- Phase / priority / status: 3 / P1 / DONE
- Dependencies: T18
- PRD: R04,R05; specifications: 04_TRD.md Common API rules (GET /conversations query), 05_Schema.md conversations.title.
- Expected outcome: Title search matches Bangla text whatever the keyboard produced. য়, ড় and ঢ় exist both as single code points (U+09DF, U+09DC, U+09DD) and as base letter + nukta (U+09AF/U+09A1/U+09A2 + U+09BC); today `title LIKE ?` compares neither side normalized, so a title typed on one keyboard can be missed by a query typed on another. Normalize the query and every title write (create, rename, first-turn title, import) to NFC with one shared helper, normalize existing titles once in a bounded, revision-safe batch, and keep the cursor bound to the normalized query. Prompt and answer text are stored as typed (not searched).
- Verification: npm run test:unit (helper: each variant pair, mixed script, idempotent); npm run test:integration (search finds precomposed and decomposed titles with either query form; rename/import store NFC; existing rows normalized; cursor stability); npm run test:e2e -- history-sync; npm run lint; npm run typecheck
- Definition of Done: Both forms of য়/ড়/ঢ় in either the title or the query return the same results; no title content other than its normalization changes.
- Evidence / blockers: Found 2026-11-01 while reviewing ECC's bengali-reviewer checklist against RAR-AI (memory and backup text are already NFC-normalized; search and titles are not). 2026-11-04 DONE. Verified first that NFC maps য় ড় ঢ় (composition exclusions) to letter + nukta and ো ৌ two-part forms to single code points. shared/validation/normalize.ts `nfc()` is used for every title write — worker parseTitle (create, rename; the 120 code point limit is checked after normalizing), backup import titles (shared/validation/backup.ts) and the browser's first-message title and rename dialog — and for the search query (worker parseListQuery and the history page), so the cursor binds the normalized query. Deviation from the planned "normalize existing titles once": D1 has no NFC function and a rewrite could push a stored title past its 120 code point CHECK, so existing rows are left as written and search compares `banglaFold(title)` (worker/src/repositories/conversations.ts: nested replace() applying the five Bangla NFC mappings; a no-op for titles written since T18b; at most 100 conversations per owner). Non-Bangla titles stored decomposed before T18b are not folded (rare; new writes are full NFC). Prompt and answer text stay as typed. Also fixed a flaky e2e (history-sync rename conflict: the test typed before the dialog had filled in the current title, so the two joined; CI run 41233273767 failed on it); the test now waits for the prefilled value and passed 20 of 20 repeats. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 200 passed (new tests/unit/bangla-normalize.test.ts 3 tests + 1 title test); `npm run test:integration` 361 passed (new tests/integration/bangla-search.test.ts 4 tests: old titles in either encoding found with either query form for য়/ড়/ো/ৌ, stored text untouched, cursor works across query encodings and is refused for another query, create/rename store NFC with the limit after normalizing, import normalizes titles but keeps turn text; with the fold removed 2 of the 4 fail); `npm run test:e2e` 231 passed, 3 project-skipped (new history test: a single-code-point য় query finds a letter+nukta title against a non-normalizing fake server); `npx playwright test history-sync -g "rename conflict" --repeat-each 10` 20 passed; `npm run secret-scan` clean; `npm run build` OK.

### T19 — Implement settings and backup preview/import/export UI.

- Phase / priority / status: 3 / P1 / DONE
- Dependencies: T14,T18
- PRD: R06,R09; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Theme/language controls, readable backup notice and import confirmation.
- Verification: npm run test:e2e -- backup-settings
- Definition of Done: File cancellation, invalid JSON, duplicate copies and failed save keep valid state.
- Evidence / blockers: 2026-10-31 DONE (Playwright with mocked API; import/export semantics are covered by T13/T14 integration tests). SettingsPage: theme and language native selects with optimistic preview and rollback, CAS conflict reload, local usage estimate, readable-backup warning, Export (attachment download), Import (5 MB pre-check, JSON parse, shared parseBackup preview with counts, duplicates and settings notice, busy dialog), and Logout. `npm run test:e2e -- backup-settings` 20/20 passed on desktop and mobile: theme previews immediately and PATCHes {theme, locale, expected_revision 0}; a failed save restores the previous theme and value; a 409 reloads settings and explains; language switches labels and html lang; export downloads rar-ai-backup-2026-10-31.json with identical JSON; EXPORT_TOO_LARGE shown inline; cancelled picker, invalid JSON, unknown top-level field ($) and an active turn ($.conversations[0].turns[0]) change nothing and send nothing; >5 MB rejected before upload; preview shows Bengali counts and copy notice, Cancel sends nothing, Confirm posts the exact document and applies imported settings; a 507 STORAGE_LIMIT import is reported and the page stays usable. Full e2e 87 passed/1 skipped, unit 120/120, typecheck, lint, secret-scan OK.


### T19b — Export or share one chat: Markdown/HTML download, clean print to PDF, phone share (child of T19).

- Phase / priority / status: 3 / P1 / DONE (2026-11-10)
- Dependencies: T19
- PRD: R43; specifications: 02_AppFlow.md "Single chat export", 03_UI_Spec.md "Chat export menu", 04_TRD.md "T19b single chat export".
- Expected outcome: Owner decision 2026-11-10. The chat title ⋮ menu offers Download Markdown (.md), Download HTML (self-contained, escaped, no scripts, no external requests) and Print / Save as PDF (print stylesheet without sidebar, composer or buttons); on devices with the Web Share API a Share action passes the file. The export is built in the browser from the owner's own conversation read through the existing owner-scoped API, paged until complete; it states complete or partial with the reason; it contains turn text, time, model label and error status, never keys, system instructions, memory text or attachment contents (attachment names only). No public share link (out of scope). Nothing is sent to any provider.
- Verification: npm run test:unit; npm run test:e2e -- chat-export; npm run lint; npm run typecheck
- Definition of Done: 1, 100 and 250-turn chats export completely or say partial; Bangla, code fences, tables and emoji survive; HTML escaping test with hostile markup; print preview hides navigation; axe light/dark; members export only their own chats.
- Evidence / blockers: 2026-11-10. web/src/features/chat/exportChat.ts (pure, Node-tested): collectConversation pages GET /api/v1/conversations/:id with limit 100 and the cursor until none is left, keeping the newest turns when a cap is hit — 2 MiB of UTF-8 text (partial "size") or 60 pages (partial "pages") — and the file then states the reason; toMarkdown and toHtml carry title, export time (Asia/Dhaka through the locale formatter), each turn's text and time, attachment names only, the model label with free/paid, or "not completed: <error>" / "answer still being written"; nothing else (no keys, system instruction, memory text or attachment contents). toHtml escapes every text node, has no script, link or remote URL, and declares its own CSP `default-src 'none'; style-src 'unsafe-inline'`. File names are ASCII only, `rar-ai-chat[-ascii-part]-YYYY-MM-DD.md|html`, because Chromium on Linux replaced a Bangla download name with "download" in testing; the Bangla title stays inside the file. exportDom.ts: Blob download (URL revoked after 1 s) and Web Share detection. ChatPage title ⋮ menu: Download Markdown, Download HTML, Print / PDF, Share (only when navigator.canShare accepts a file); disabled while an answer is being written; errors show export.failed and download nothing. Print renders PrintableChat with the app stylesheet (production CSP unchanged, no inline styles) and a body class that limits printing to that view in system colours (CanvasText on Canvas); it is removed on afterprint. New icons print and share; bn/en strings. Members export their own chats through the same owner-scoped API. Tests: tests/unit/chat-export.test.ts (6: 250 turns over 3 pages complete; size cap partial keeps newest; page cap; Bangla, code fence, table, attachment, error and paid labels in Markdown; hostile HTML escaped with CSP; ASCII names); tests/e2e/chat-export.spec.ts (6 × desktop/mobile: 130-turn Markdown complete in 2 pages oldest first; HTML escapes and runs nothing when opened; print shows only the chat and cleans up; Share passes the .md file; no Share without the API, axe clean with the menu open; a failed page read downloads nothing). Commands (2026-11-10): `npm run lint` exit 0; `npm run typecheck` exit 0 (first run failed: DOM helpers were in the Node-tested module → moved to exportDom.ts); `npm run test:unit` 389 passed (first run failed the raw-colour token test on the print CSS → system colours); `npm run test:integration` 557 passed; `npm run test:e2e` 347 passed, 3 skipped; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean.
### T20 — Implement installable PWA and public-only offline shell.

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T16,T17
- PRD: R07; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Manifest/icons, service-worker asset-only cache and update notice.
- Verification: npm run build; manual Windows/Android install tests
- Definition of Done: No private API or transcript cached; deep-link install/update/auth tested.
- Evidence / blockers: 2026-10-31 automated part DONE; manual Windows/Android install and Access deep-link/update checks on staging pending (owner device). Added web/public/manifest.webmanifest (start_url /chat, standalone, theme #1D4ED8 / background #F8FAFC from tokens), PNG icons 192/512/maskable 512/apple-touch generated reproducibly by scripts/generate-icons.py from token colors, web/sw-template.js turned into dist/client/sw.js by a Vite build plugin with the exact precache list and a content-hash version, production-only registration and an in-app update notice. The service worker never handles /api, /cdn-cgi, non-GET, cross-origin, redirected or opaque responses; navigations are network-first (Access login/expiry always reaches the browser) and fall back to the cached empty shell only when offline. `npm run build` OK (sw.js 2.8 kB). `npm run test:e2e -- pwa` 7 passed/1 skipped: manifest fields and three icon URLs (200 image/png); after real use with API calls every cached entry is in the build precache list and none is /api or /cdn-cgi; offline navigation to /help renders the public shell with offline status; changing the served sw.js produces the update notice and Update now reloads into the new worker. Full e2e 94 passed/2 skipped, unit 120/120, integration 192/192, typecheck, lint, secret-scan OK. 2026-10-31 06:02-06:07 staging (owner screenshots): after `git pull`, `npm ci`, `wrangler secret put OPENROUTER_API_KEY` and `npm run deploy:staging`, the app shell, /chat, /history, /settings and /help rendered on Windows Chrome and Android Chrome (mobile drawer visible); Install app / Add to Home screen not yet performed. 06:10-06:11: Windows Chrome offered only the generic "Install page as app" (installed window works, blue title bar) and Android Chrome reported "This app cannot be installed" with a default letter icon: the manifest request is sent without credentials and Cloudflare Access redirects it to login. Fix: `<link rel="manifest" crossorigin="use-credentials">` (pwa e2e asserts it); re-test after the next staging deploy. If icons still fail, an Access bypass for /manifest.webmanifest and /icons/* is the fallback (owner dashboard change). 06:15-06:18 after redeploying 6973f59 (owner screenshots): Android Chrome offered Install with the RAR-AI chat-bubble icon; the installed app appears on the home screen as RAR-AI, opens standalone with the #1D4ED8 theme color, passes Access with the existing session, shows the provider-data notice once per session, and streams Bengali answers (actual models nvidia/nemotron-3-ultra-550b-a55b:free and dots-studio/dots-3-note-preview:free) with the previous turn used as context. Windows Chrome: installed app window (Chrome Apps > RAR-AI, desktop shortcut) runs the chat with history. DONE.

## Phase 4 — Edge Cases, Security & Quality Assurance

### T21 — Run security and integrity regression suite.

- Phase / priority / status: 4 / P0 / DONE
- Dependencies: T19,T20
- PRD: R01,R03,R05,R06; specifications: 01_PRD.md + 04_TRD.md + 05_Schema.md.
- Expected outcome: JWT/CSRF/IDOR/XSS/import/model-price/cancel/quota race evidence; fix failures in isolated increments.
- Verification: npm run test:unit; npm run test:integration; npm run test:e2e
- Definition of Done: Every negative case has executed evidence; no skipped critical failures.
- Evidence / blockers: 2026-10-31 DONE (local workerd/D1 + Chromium; report docs/audits/2026-10-31-owasp-t21.md). New `tests/integration/security.test.ts` 36/36: CSRF matrix on all 7 mutating routes (missing, foreign, `null`, look-alike and https-variant Origin, cross-site Fetch Metadata -> 403; text/plain, form-urlencoded, multipart -> 415; DB fingerprint unchanged; no provider call); every read and mutation 401 without a verified JWT (incl. forged/tampered tokens) and spoofed identity/proxy headers ignored; turn IDOR via a foreign owner ID (status, cancel, request-id replay and reservation all refused, turn unchanged); path confusion (encoded slash, double slash, trailing slash, case, uppercase UUID, extra segments, unknown version) -> JSON 404, WHATWG dot-segment normalization documented and still authenticated; unsupported methods -> 404 without writes; every API route sets no-store, nosniff, X-Frame-Options DENY, CSP frame-ancestors, request ID and no CORS, and bodies never contain SQL, stack, subject or key text; a corrupt-database error returns generic 503 STORAGE_UNAVAILABLE; prototype-pollution, constructor, duplicate-key, invalid UTF-8, array and null bodies -> 400 without writes; a model that becomes priced is dropped once the 5-minute snapshot expires; paid/auto/URL/comma-list model IDs and smuggled models/plugins/provider/tools fields rejected before quota or provider; structured logs carry only safe fields and neutralize URL log injection. `tests/e2e/security.spec.ts`: hostile title renders as text in history, heading and rename field, no script runs, no browser storage or readable cookie. OWASP Top 10:2025 static audit: no Critical/High; A09-001 Medium (no security logging) FIXED with worker/src/log.ts + `observability.enabled` (Workers Logs Free plan 200,000 events/day, 3-day retention, verified 2026-10-31; pricing change announced for 2026-12-01 must be re-checked); A02-001 Low owner check (Access cookie HTTP Only); 3 informational. Full unit 120/120, integration 228/228, e2e 96 passed/2 project-skipped, typecheck, lint, build, secret-scan OK. The large D1 batch (~1,100 statements) on real staging D1 moves to T25 (restore into a separate database) so the owner's staging history is not filled to the cap.

### T22 — Apply approved হালখাতা redesign; verify accessibility and responsive Bengali rendering.

- Phase / priority / status: 4 / P0 / DONE (automated 2026-10-31; owner staging and screen-reader review pending)
- Dependencies: T21
- PRD: R02,R07,R09; specifications: 01_PRD.md revision5 + 03_UI_Spec.md Revision5 + 04_TRD.md.
- Expected outcome: Owner-approved direction 1 (2026-10-31 design canvas, no double margin rule) applied: new light/dark tokens and fonts in 03_UI_Spec.md and tokens.css together, new chat layout (sidebar recents, 760px thread, aligned user messages, unboxed answers, overflow menu, compact composer with slots for revision5 controls), mobile composer overlap fixed. Then Axe plus keyboard/screen-reader checks, 200% zoom, 320px reflow and 360/768/1440 screenshots in light and dark.
- Verification: npm run lint; npm run typecheck; npm run test:unit; npm run test:e2e (including axe); screenshot review; manual assistive-tech/device review
- Definition of Done: Spec, tokens and token test agree; WCAG issues triaged and release-blocking issues fixed; no clipped Bangla; owner sees the redesign on staging.
- Evidence / blockers: 2026-10-31. Tokens: 17 colour tokens (added borderSubtle, userBubble, brand) plus font.heading and layout.threadMax in 03_UI_Spec.md and tokens.css together; tests/unit/ui/tokens.test.ts extended to 17 tokens and 20 contrast pairs per theme (all ≥4.5:1 text, ≥3:1 boundaries). Fonts: @fontsource/noto-sans-bengali 5.3.0 and @fontsource/tiro-bangla 5.3.0 (OFL-1.1, npm view checked 2026-10-31, `npm audit --omit=dev` 0 vulnerabilities), self-hosted woff2 subsets, CSP font-src 'self' unchanged. Layout: sidebar with brand mark, New chat, recent conversations (first 12, refreshed on navigation/focus/rename/delete) and History/Settings/Help; mobile header + drawer; 760px thread, right-aligned owner messages, unboxed answers with model/Copy meta line, title overflow menu for Rename/Delete, docked composer card with auto-growing text area, model chip, status line and icon Send/Stop; quiet icon-only buttons; latest turn scrolled into view above the composer on open and on each new turn; code blocks focusable for keyboard scrolling (axe scrollable-region-focusable found and fixed); decorative borders use borderSubtle; PWA icons, manifest and theme-color recoloured. New tests/e2e/a11y-visual.spec.ts: axe (wcag2a/aa, 21aa, 22aa) on chat with content, empty chat, history and settings in light and dark on 1440 and 360 px; layout assertions; 320×640, 768×1024 and 720×450 (1440×900 at 200% zoom) without horizontal scroll; keyboard overflow menu. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 120 passed; `npm run test:integration` 228 passed; `npm run test:e2e` 105 passed, 3 project-skipped. Build: main JS 151.3 KiB gzip (budget 200). Screenshots reviewed in light/dark at 1440, 360 and 320 px. Pending: owner redeploy to staging and look on Windows/Android; manual screen-reader pass (NVDA/TalkBack) not executed here.

## Phase 4b — Chat inputs and memory (revision5, R28–R31)

### T76 — Verify revision5 gates: speech, extraction libraries, free image models, storage growth.

- Phase / priority / status: 4b / P1 / DONE (2026-10-31; speech device check moves to T79, staged image call to T81)
- Dependencies: T21
- PRD: R28,R29,R30,R31; specifications: 04_TRD.md ADR09.
- Expected outcome: Dated gate rows in 04_TRD.md: speech recognition support and Bangla/English behaviour on the owner's Windows Chrome/Edge and Android Chrome; exact versions, licences, advisories, maintenance and lazy bundle size for the PDF, docx and xlsx extraction libraries (or a documented reason to drop a format); OpenRouter model data showing which zero-price models accept image input and one real staged image call within quota; whether openrouter/free accepts images; Workers AI document conversion applicability recorded as candidate only; D1 growth estimate for attachments and memory.
- Verification: npm view/registry metadata and official docs with URLs and dates; one manually invoked staging image call; owner device checks
- Definition of Done: Every gate VERIFIED, PARTIAL or BLOCKED with evidence; a failed gate disables its feature rather than being worked around; owner confirms the proposed defaults.
- Evidence / blockers: 2026-10-31. Gate register "Revision5 gate register (T76)" in 04_TRD.md with sources: `npm view` and `npm audit` in a scratch folder for pdfjs-dist 6.4.299, mammoth 1.13.0, read-excel-file (pin 9.3.12 by the two-week rule) and xlsx 0.18.5 (excluded: two unfixed high advisories); gzip sizes measured from the packages; MDN SpeechRecognition (server-based in Chrome, on-device option); Gemini 3.8 Flash image input free on the Free Tier; OpenRouter openrouter/free lists image input; Workers AI conversion recorded as candidate only; D1 growth estimated. Owner confirmed all four proposed defaults by phone on 2026-10-31. Documentation/verification only; no app code changed.

### T77 — Implement memory backend: migration, API, settings flag, context block, backup v2.

- Phase / priority / status: 4b / P1 / DONE
- Dependencies: T76
- PRD: R31,R06; specifications: 04_TRD.md ADR09 Memory, 05_Schema.md revision5.
- Expected outcome: memories table and settings.memory_enabled; GET/POST/PATCH/DELETE /memories and PUT /memories/profile with strict validation, revisions and cap enforced in one guarded batch; context assembly adds the labelled memory block only when enabled; export/import v2 with memory, v1 still importable.
- Verification: npm run test:integration (memory CRUD, two-device conflict, caps race, toggle excluded from next context, import v1/v2, no memory text in logs)
- Definition of Done: No model call writes memory; caps cannot be exceeded concurrently; Agent/Team paths cannot read memory.
- Evidence / blockers: 2026-10-31. migrations/0006_memories.sql (settings.memory_enabled default 1; memories table with kind/length CHECKs, one-profile partial unique index, owner index). worker/src/repositories/memories.ts (caps inside the guarded INSERT/UPDATE statements; idempotent create by UUID; revision CAS for edit/delete/profile), worker/src/api/memories.ts and routes GET/POST /api/v1/memories, PATCH/DELETE /api/v1/memories/:id, PUT /api/v1/memories/profile; PATCH /settings accepts optional memory_enabled (omitted keeps the stored value so existing clients stay valid); context.ts adds one labelled memory system block, counted before history; generation loads memory only when enabled; backup schema_version 2 exports {profile, notes}, import accepts v1 and v2, adds notes as new rows, fills the profile only when empty, and rejects the whole import with MEMORY_LIMIT when caps would be exceeded; new error MEMORY_LIMIT (409) with bn/en text. `npm run deploy:staging` now applies D1 migrations before deploying. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 143 passed; `npm run test:integration` 255 passed (14 new memory tests: CRUD, replay/conflict, validation, cap race at 100 notes, exact 8,000-character cap, profile lifecycle, context on/off, no memory text in logs, 404 for foreign IDs, export/import v2, import cap rejection, v1 compatibility; settings/export/import tests updated); `npm run test:e2e` 107 passed, 3 project-skipped; `npm run secret-scan` clean. No model call writes memory; Agent/Team code paths do not exist yet and will not read memory.

### T78 — Implement memory UI: memory page, save-from-message, composer indicator.

- Phase / priority / status: 4b / P1 / DONE
- Dependencies: T77,T22
- PRD: R31,R09; specifications: 02_AppFlow.md F21, 03_UI_Spec.md Revision5.
- Expected outcome: Settings → স্মৃতি page (profile, notes, usage, switch, provider notice), editable "Save to memory" dialog on messages, MemoryIndicator; bn/en strings.
- Verification: npm run test:e2e (memory flows, conflict reload, limit message, keyboard and axe)
- Definition of Done: Chat text alone never saves memory; every state reachable by keyboard and announced correctly.
- Evidence / blockers: 2026-10-31. web/src/features/memory/ (memoryApi.ts; MemoryPage.tsx at /settings/memory with on/off switch that PATCHes settings with the current revision and keeps theme/locale, profile text area, add/edit/delete notes with ConfirmDialog, usage line, provider notice; RememberDialog.tsx opened by a "স্মৃতিতে রাখুন" button on each completed turn's meta line, prefilled with the owner's prompt clipped to 500 code points, editable, one idempotency UUID per text; MemoryIndicator.tsx chip after the model chip, "স্মৃতি চালু"/"স্মৃতি বন্ধ", hidden when memory is off and empty); Settings has a memory card linking to the page; apiSend accepts PUT. On a revision conflict the list reloads and an unsaved edit stays in its field (never silently discarded). Memory is written only by these explicit owner actions. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 143 passed; `npm run test:integration` 255 passed; `npm run test:e2e` 121 passed, 3 project-skipped (new tests/e2e/memory.spec.ts, 7 tests × 2 projects: create/edit/delete with Cancel focus, switch by click and Space with revision, conflict reload keeping the draft, MEMORY_LIMIT keeping the typed note, save-from-turn with Escape cancel, indicator on/off/hidden, axe light/dark on page and dialog at 360px with no horizontal overflow; two history-sync tests now wait for the loaded conversation before simulating another device, which removed a timing race seen under parallel load); `npm run secret-scan` clean. Visual check at 360px: composer row keeps model chip, Free badge, memory chip and Send without overlap.

### T79 — Implement voice dictation.

- Phase / priority / status: 4b / P1 / DONE
- Dependencies: T76,T22
- PRD: R28; specifications: 02_AppFlow.md F18, 03_UI_Spec.md Revision5, 04_TRD.md ADR09 Voice.
- Expected outcome: Feature-detected MicButton, bn-BD/en-US recognition into the composer at the caret, first-use notice, specific error states, 60-second and silence stop, never auto-send.
- Verification: unit tests with a mocked recognition object; npm run test:e2e (hidden when unsupported, insertion, errors); owner check on Windows and Android
- Definition of Done: No audio reaches the Worker; no AI quota used; unsupported browsers see no broken control.
- Evidence / blockers: 2026-10-31 (automated part). web/src/features/chat/dictation.ts: feature detection of SpeechRecognition / webkitSpeechRecognition (no control when absent); bn-BD or en-US from the app language; continuous interim recognition; stop on owner action, 8 s without a new result, or 60 s; error mapping not-allowed/service-not-allowed → permission, no-speech, network, audio-capture → no microphone, language-not-supported, other → failed, aborted silent; on-device processing only when `available()` reports the language available; first-use notice acknowledged per device in localStorage (a non-secret flag; blocked storage just shows the notice again). Composer: MicButton (aria-pressed), "শুনছি…" in the polite status, text area read-only and Send disabled while listening, final text spliced at the saved caret with single spaces, unfinished interim text dropped, focus and caret restored, never sent automatically; errors in a role=alert line linked by aria-describedby; draft kept on every error. No RAR-AI request is made by dictation (e2e asserts no POST). A real bug found by e2e and fixed: browser timers called with a foreign `this` threw "Illegal invocation"; the dictation e2e now fails on any uncaught page error. Narrow-screen composer: model select shrinks with ellipsis so Free badge, memory chip, mic and Send never overlap (checked at 320/360/412px). Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 153 passed (10 new in tests/unit/ui/dictation.test.ts with a mocked recognition object and fake timers); `npm run test:integration` 255 passed; `npm run test:e2e` 139 passed, 3 project-skipped (new tests/e2e/dictation.spec.ts, 9 tests × 2 projects with a scripted fake recognition: hidden when unsupported, notice Cancel/accept/once per device, caret insertion with interim and final text and no send, five specific error messages keeping the draft, axe on notice and listening state at 360px with 44px targets); `npm run secret-scan` clean. Open item (owner, not executable here): try dictation on Windows Chrome/Edge and Android Chrome and report Bangla accuracy; carried into T82 acceptance.

### T80 — Implement document attachments (txt, md, csv, PDF, docx, xlsx).

- Phase / priority / status: 4b / P1 / DONE
- Dependencies: T76,T22
- PRD: R29,R02,R06; specifications: 02_AppFlow.md F19, 03_UI_Spec.md Revision5, 04_TRD.md ADR09 Documents, 05_Schema.md revision5.
- Expected outcome: + menu File item, lazy on-device extraction with caps, AttachmentChip states, turns contract attachments[] with server re-validation, 256 KiB turns body cap, revised context budget, turn_attachments in the acceptance batch, replay hash comparison, export/import v2.
- Verification: unit tests per format with synthetic fixtures; npm run test:integration (validation, atomic acceptance, replay, budget, export/import); npm run test:e2e (attach, preview, reject reasons, retry keeps chips); bundle size check that parsers stay out of the initial bundle
- Definition of Done: Raw files never uploaded; hostile fixtures bounded; Agent tool scope unaffected by document text.
- Evidence / blockers: 2026-10-31. Backend (commit 6687c28): migrations/0007_turn_attachments.sql; worker/src/validation/attachments.ts (strict keys, UUID, one-line name without path separators, MIME allowlist, 1 B–10 MiB, lowercase SHA-256, non-blank well-formed text, chars recomputed by code points, at most three, no duplicates); POST /turns body cap 256 KiB, 413 ATTACHMENT_TOO_LARGE, 422 ATTACHMENT_UNSUPPORTED, 413 CONTEXT_LIMIT for prompt plus attachments over 32,000 before acceptance or quota; attachments inserted in the acceptance batch under the lease guard with server row IDs; replay compares attachments (name, type, size, hash, text) and a mismatch is IDEMPOTENCY_CONFLICT; reads return metadata only (conversation page in the same snapshot, status, replay); history carries earlier turns' attachments as whole turns; context 48,000 code points with random-code delimited untrusted blocks; backup v2 exports/imports attachments (v1 cannot carry them); storage admission counts attachment and memory text. Browser: web/src/features/attachments/ (extract.ts with lazy pdfjs-dist 6.4.299 / mammoth 1.13.0 / read-excel-file 9.3.12, zipGuard.ts, budget.ts, useAttachments.ts, AttachControls.tsx); Composer gains the + menu, chips and grouped controls; ChatPage sends extracted text only, keeps chips until acceptance, Retry resends the same payload from this tab and explains re-attaching after a reload. Phone-width bug found and fixed: a visible composer reason was squeezed into a one-character vertical strip at 360px; the status now takes its own line on phones (regression check added). Bundle: initial index chunk 534 kB (514.6 kB before T80); parsers are separate lazy chunks (pdf 430 kB / gzip 129 kB plus pdf worker 1.26 MB, mammoth 308 kB / gzip 95 kB, read-excel-file 52 kB / gzip 16 kB) and are excluded from the service-worker precache; e2e asserts only the index script loads on /chat. `npm audit --omit=dev` 0 vulnerabilities. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 177 passed (new tests/unit/ui/attachments.test.ts: type detection, names, text cleaning, SHA-256, zip guard, budget and payload, UTF-8/empty/oversize/200,000-character cap; attachment validation and 48,000 context tests); `npm run test:integration` 278 passed (new tests/integration/attachments.test.ts, 23 tests: atomic acceptance, delimited blocks, metadata-only reads, replay and conflict, retry with same client IDs, history, 13 reject cases with no turn/usage/provider call, budget, 256 KiB body, export/import v2 and v1 refusal, cascade delete, no names/text in logs); `npm run test:e2e` 177 passed, 3 project-skipped (new tests/e2e/attachments.spec.ts, 21 tests × 2 projects with synthetic txt/md/csv/PDF/docx/xlsx built in the test: lazy parsers, keyboard menu, extraction and payload shape, nine reject reasons blocking Send, three-file cap, budget cut marker, refused send keeps chips, Retry resends, reload explains re-attach, axe light/dark at 360px); `npm run secret-scan` clean. Not covered by automation: a real encrypted PDF (only the OLE/encrypted-ZIP paths are fixture-tested) and Bengali text inside real PDFs (fixture PDFs use a standard font); both go to the owner check in T82.

### T81 — Implement gated image/camera input.

- Phase / priority / status: 4b / P2 / DONE
- Dependencies: T80
- PRD: R30,R03; specifications: 02_AppFlow.md F20, 03_UI_Spec.md Revision5, 04_TRD.md ADR09 Images.
- Expected outcome: If T76 verified a free image model: registry image_input flag, model filtering, camera/gallery capture, on-device re-encode and caps, image content part, placeholder history, re-attach on Retry, provider notice. If not verified: visible disabled state with reason and server rejection of image parts.
- Verification: npm run test:unit; npm run test:integration (paid/unknown image model rejected, size/magic checks, nothing stored); npm run test:e2e; one manual staged call within quota if enabled
- Definition of Done: No image sent to a model that is not verified free and image-capable; no image bytes stored under the default.
- Evidence / blockers: 2026-10-31 (automated part; T76 verified free image input by contract, so the enabled path was built). Backend (commit 366c0ef): image flags from the OpenRouter registry and GEMINI_IMAGE_MODELS; strict image validation (prefix, base64, size, JPEG magic, server-recomputed SHA-256), one image per turn, 2.5 MiB body only with an image, MODEL_UNAVAILABLE for any model not verified free and image-capable (text-only OpenRouter model, Gemini model outside the image list, any Groq model); image_url / inlineData part on the final user message only; metadata-only rows; history mentions unstored images; backup v2 image metadata. Browser: web/src/features/attachments/image.ts (canvas re-encode, ≤1,600 px, ≤1.5 MiB, EXIF dropped), Camera/Photo menu items with disabled-with-reason state, photo chip with thumbnail, picker narrowed to image models, sent-message placeholder, in-tab Retry resends the same JPEG. CSP img-src gains blob: (thumbnails); vite preview now serves the production CSP, so the whole e2e suite runs under it (tests/e2e/csp.spec.ts asserts the header and no violations during PDF extraction). A synthetic key-shaped string in the T83 crypto test tripped the secret scan in commit 366c0ef and was replaced (not a real key). Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 185 passed (new tests/unit/image-parts.test.ts and image helper tests); `npm run test:integration` 306 passed (new tests/integration/images.test.ts, 20 tests: capability flags, Gemini inlineData and OpenRouter image_url bodies, metadata-only storage and reads, three refused model cases, empty image list, eight reject cases, one image per turn, body caps, history note and replay hash, export/import metadata, no image data or names in logs); `npm run test:e2e` 199 passed, 3 project-skipped (new tests/e2e/images.spec.ts 9 × 2: Camera only on touch, disabled state with reason, 3000×2000 PNG sent as a 1600×1067 JPEG ≤1.5 MiB with matching hash, EXIF marker removed, one-photo limit and broken photo blocking Send, in-tab Retry, history placeholder, axe light/dark at 360px with no CSP violations); `npm run secret-scan` clean; `npm audit --omit=dev` 0 vulnerabilities. Open owner item, carried into T82: one real staged image call through Gemini once the owner's free key is set.

### T82 — Run revision5 security, privacy and accessibility regression.

- Phase / priority / status: 4b / P1 / DONE
- Dependencies: T78,T79,T80,T81
- PRD: R28,R29,R30,R31,N01,N02,N05; specifications: 04_TRD.md ADR09.
- Expected outcome: Prompt-injection documents and memory cannot change policy or enable tools; zip bomb, huge sheet, malformed/encrypted PDF and oversized images rejected or bounded; no attachment/memory/image content in logs or error bodies; notices shown before first send; axe and keyboard pass for all new controls.
- Verification: npm run test:unit; npm run test:integration; npm run test:e2e; npm run lint; npm run typecheck
- Definition of Done: All findings fixed or recorded for owner decision; revision5 acceptance criteria in 01_PRD.md met.
- Evidence / blockers: 2026-10-31 DONE (automated regression; owner device checks moved to T26). Finding fixed: the first-send provider notice still said "do not send private documents" and did not mention attachments, photos or memory; it now names messages, history, file text, photos and memory, and warns against passwords, bank details and other secrets (bn/en). New tests: tests/integration/rev5-regression.test.ts (8): a document and a memory note carrying instructions, a fake JSON body with model/tools/provider/plugins and a forged end marker leave the provider body at exactly model/messages/stream/max_tokens with the requested model, the server's own system text, memory in its labelled block and the document inside its random-code block; error bodies for six rejection kinds and a memory validation error never echo names, text or image data. tests/e2e/rev5-regression.spec.ts (5 × 2): a 25-sheet workbook with a 6,000-row sheet is bounded to 20 sheets and 5,000 rows with the "large file" warning; an encrypted PDF is refused and blocks Send; a photo over 30 MB is refused before decoding; the first-send notice names files, photos and memory and nothing is sent before it is accepted; mic, chip removal and Save to memory work from the keyboard. Already covered earlier and re-run: zip bomb, corrupt/scanned PDF, oversized and broken images, logs without content (T77/T80/T81 suites), axe light/dark at 360px for memory, dictation, attachment and photo controls, all e2e under the production CSP. PRD revision5 acceptance (R28–R31) checked item by item and met, with two interpretations for owner review: (a) R30 "Retry requires re-attaching" — Retry in the same tab resends the photo still held in memory; after a reload or on another device it asks to attach again, and the photo is never stored; (b) R30 placeholder "name, size and hash" — the hash is kept in the attachment record and backup, the placeholder shows name and size. Open owner checks (now part of T26 final acceptance): T79 Bangla dictation on Windows Chrome/Edge and Android Chrome; T80 real Bengali PDF/Word/Excel and a real password-protected PDF; T81 one staged image call through Gemini. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 185 passed; `npm run test:integration` 314 passed; `npm run test:e2e` 209 passed, 3 project-skipped; `npm run secret-scan` clean.

## Phase 4c — Opt-in paid fallback for Chat (revision6, R32)


### T82b — Give the Chat assistant accurate facts about RAR-AI and how memory works (child of T82).

- Phase / priority / status: 4b / P1 / DONE (2026-11-10)
- Dependencies: T82
- PRD: R02, R31; specifications: 04_TRD.md "T82b assistant facts".
- Expected outcome: Owner decision 2026-11-10, after a staging chat where free models invented app features (offline mode, developer mode, data only on the device, app-store updates, "model cannot be changed") and told the owner to keep notes elsewhere although memory exists. The fixed system instruction gains a short, true capability list (what Chat can and cannot do, where memory, export and settings live, that the model label is under each reply) and a rule to answer "not sure — see Settings or Help" for app questions outside it; when memory is on but empty, it tells the person how to save notes (Settings → Memory, or the save icon under a reply) and that saved notes reach the provider with each message. Memory stays owner-written only; nothing is saved automatically. Text stays within the context budget.
- Verification: npm run test:unit -- context; npm run test:integration; npm run lint; npm run typecheck
- Definition of Done: Unit tests pin the instruction text and budget; memory-empty and memory-present variants; members get the same facts without owner-only items (Agent, paid); no instruction lets memory or file text change rules.
- Evidence / blockers: 2026-11-10. worker/src/services/context.ts: appFacts(role, memory) appended to chatSystemInstruction(now, role, memory) — the model named under each reply and the model menu; txt/csv/md/Word/Excel/PDF and images for capable models, dictation; History search/rename/delete; Settings theme, language, backup and Memory (notes saved there or with "Save to memory" reach the model in every chat while memory is on and go to the provider with each message; nothing saved automatically); chats stored on the server for this person only, no offline mode, no app-store app, no developer mode; cannot make files or links, browse or run computer tasks; owner only: Agent and Devices (paired Windows PC and approval, never from Chat), AI provider & cost, Members; "say you are not sure and suggest Settings or Help; never invent features"; when memory is on and empty: how to save notes. assembleContext derives off/empty/present (memoryForContext now returns an enabled-but-empty snapshot instead of null; no memory block is sent when empty) and takes the role; GenerationInput.role defaults to member, turns.ts passes the authenticated ctx.role. Instruction size < 3,000 characters (unit-tested). Tests: provider-stream unit (owner/member/empty/present variants), rev5-regression integration (memory empty → hint and one system message; memory off → no hint), isolation-regression integration (owner told Agent/Devices, member not; no hint when notes exist). Mutation check: passing 'owner' for everyone in turns.ts fails the isolation test. Commands (2026-11-10): `npm run lint` exit 0; `npm run typecheck` exit 0; `npx prettier --check .` clean; `npm run test:unit` 383 passed; `npm run test:integration` 557 passed; `npm run test:e2e` 335 passed, 3 skipped; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean. Staging effect becomes visible after the owner's next deploy.
### T83 — Verify paid-fallback gates: OpenRouter pricing, usage cost, key endpoint, crypto.

- Phase / priority / status: 4c / P1-Paid / DONE
- Dependencies: T21
- PRD: R32,R03,N06; specifications: 04_TRD.md ADR10.
- Expected outcome: Dated gate rows: /models price fields and units, usage-accounting cost field, GET /api/v1/key fields, single-model request semantics with no provider fallback, 402 key-limit behaviour, AES-GCM and HMAC in workerd.
- Verification: Official docs with URLs and dates; mocked contract tests; no real paid call
- Definition of Done: Every gate VERIFIED or BLOCKED; a failed gate keeps paid mode unavailable.
- Evidence / blockers: 2026-10-31 DONE (documentation gates plus a workerd test; no real paid call, no key used). All six gates VERIFIED; details, sources and consequences are in docs/04_TRD.md "Revision6 gate register (T83)": OpenRouter prices are USD-per-token strings (stored as micro-USD per million tokens; extra price kinds or overrides make a model unapprovable); usage.cost is always returned in the last stream chunk (the deprecated usage flag is not sent); GET /api/v1/key fields recorded; a single model is never switched without a models array, and paid requests will carry provider.max_price equal to the approval snapshot so no host can cost more; 402 limit_source values mapped; a negative account balance can also stop free requests (owner warning). New tests/integration/crypto-gate.test.ts (3 tests): AES-256-GCM with 96-bit IV and additional data, rejection of wrong owner data and tampering, HMAC-SHA-256 sign/verify and crypto.subtle.timingSafeEqual inside workerd. Command: `npx vitest run --config vitest.integration.config.ts tests/integration/crypto-gate.test.ts` 3 passed.

### T84 — Implement encrypted provider-key vault and admin key API.

- Phase / priority / status: 4c / P1-Paid / DONE
- Dependencies: T83
- PRD: R32,N01; specifications: 04_TRD.md ADR10 Key vault, 05_Schema.md revision6.
- Expected outcome: KEY_ENCRYPTION_KEY secret binding, provider_keys migration, PUT/DELETE /admin/provider-keys/:provider with provider validation, write-only responses (last four only).
- Verification: npm run test:integration (encrypt/decrypt round trip, wrong AAD fails, key never in responses/logs/errors/export, invalid key stores nothing); npm run lint; npm run typecheck
- Definition of Done: No path returns or logs key material; secret missing fails closed.
- Evidence / blockers: 2026-10-31 DONE (API and vault; the admin panel UI is T86). migrations/0008_provider_keys.sql; worker/src/services/keyVault.ts (KEK import from KEY_ENCRYPTION_KEY, AES-256-GCM with random 96-bit IV and owner|provider|record additional data, fail-closed decrypt); worker/src/services/providers/openrouterKey.ts (GET /api/v1/key check); worker/src/repositories/providerKeys.ts; worker/src/api/admin.ts with GET /api/v1/admin/provider-keys, PUT and DELETE /api/v1/admin/provider-keys/:provider; shared/contracts/admin.ts; errors KEY_INVALID and PAID_UNAVAILABLE (bn/en). Owner step before paid mode can be used: create the secret, e.g. `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"` piped into `npx wrangler secret put KEY_ENCRYPTION_KEY --config wrangler.staging.jsonc` (the value is never shown to anyone or committed; changing it later invalidates saved keys). Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 185 passed; `npm run test:integration` 330 passed (new tests/integration/provider-keys.test.ts, 16 tests: provider check request shape, ciphertext without plaintext, decrypt round trip, wrong owner/record/KEK fails closed, list without key material and vault_ready, replace keeps the record ID and stale revisions are refused before the provider is contacted, five provider failure kinds store nothing, four malformed bodies refused before contacting the provider, missing/malformed KEK fails closed, delete with revision, unknown provider 404, nothing in export or logs, cross-origin 403 and unauthenticated 401); `npm run test:e2e` 209 passed, 3 project-skipped; `npm run secret-scan` clean (test keys are synthetic and not key-shaped for the scanner).

### T85 — Implement paid policy, budget reservation and free-first routing.

- Phase / priority / status: 4c / P1-Paid / DONE
- Dependencies: T84
- PRD: R32,R08,N04; specifications: 04_TRD.md ADR10 Eligibility and routing, 05_Schema.md revision6.
- Expected outcome: paid_policy, paid_usage_buckets, paid_confirmations and turns billing fields; GET/PATCH /admin/paid-policy; server-side eligibility; ask-mode confirmation tokens; auto-mode single visible same-turn switch with fallback SSE event; guarded reservations; cost recording.
- Verification: npm run test:integration (mode off never paid, free-first ordering, concurrent overspend race, token forgery/replay/expiry, timeout never switches, budget/cap errors, Agent paths ignore paid policy); npm run test:unit
- Definition of Done: Budget and daily cap cannot be exceeded by concurrent requests; every paid attempt is counted and labelled.
- Evidence / blockers: 2026-11-01 DONE (server side; the admin panel and confirmation dialog are T86; all provider calls mocked, no real paid call, no key used). migrations/0009_paid_policy.sql (paid_policy, paid_usage_buckets, paid_confirmations; turns billing_mode, estimate_micro_usd, actual_micro_usd, paid_attempt_of). GET/PATCH /api/v1/admin/paid-policy (worker/src/api/admin.ts, repositories/paidPolicy.ts): strict fields, revisions, approval stores the current price snapshot, unapprovable or unknown models refused, ready/blockers and this month's/today's usage. Routing (services/paid/routing.ts, api/turns.ts): free-first; paid only when mode is ask/auto, no image, and every configured free provider is ruled out (day cap, 60 s cooling after a 429, or no free model); the 10/minute cap is shared and never pays; first approved model whose current price ≤ snapshot; worst-case estimate = 48,000 input tokens × prompt + 2,048 × completion (approval snapshot). Ask mode: 409 PAID_CONFIRMATION_REQUIRED with details and an HMAC token (HKDF from KEY_ENCRYPTION_KEY, bound to request ID, conversation, revision, model, estimate, ≤10 min, stored only as SHA-256, single use in the acceptance batch). Acceptance batch reserves month budget and day call count with the same guarded statement that claims the lease (repositories/turns.ts); paid turns use no free day attempt. Auto mode same-turn switch (services/paid/switchRule.ts, generation.ts): only after HTTP 429/402/503 or MODEL_UNAVAILABLE before any output and when no other free provider is available; one guarded batch flips the turn to paid, reserves and extends the lease; SSE `fallback` event. Paid request: owner key decrypted for that one request, exactly one model, provider.max_price = snapshot. Settlement in the finalize batch: provider usage.cost replaces the reservation, otherwise the estimate stands. Turn DTO gains optional billing; new errors PAID_CONFIRMATION_REQUIRED/INVALID, PAID_BUDGET_EXHAUSTED, PAID_DAILY_CAP with bn/en text. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 197 passed (new tests/unit/paid-pricing.test.ts 9 tests + 1 validation test); `npm run test:integration` 356 passed (new tests/integration/paid-routing.test.ts 26 tests: mode off never paid, free-first incl. another free provider, paid route with key/model/max_price/cost, estimate stands without reported cost, failed paid attempt counted, price rise blocks, key deleted/budget zero stop paid, budget and daily-cap refusals, batch-level overspend refusal, concurrent waves never exceed budget, ask token flow plus forged/tampered/foreign/expired/unrecorded/stale-revision/other-model/replayed tokens, switch on 429/402/503 counted in both buckets, no switch on timeout/partial/generic/ask mode/other free available, cooling, no key in responses/export/logs); `npm run test:e2e` 209 passed, 3 project-skipped; `npm run secret-scan` clean; `npm run build` OK. Agent/Team paths: no task route exists yet; the paid module is imported only by the Chat turn route. Proposed decisions for owner review (nonblocking): minute cap applies to paid; cooling window 60 s; image turns never paid; switch requires no other free provider; budget ceiling US$10,000/month; a cancelled or stale-recovered paid turn keeps its full reservation; paid_attempt_of stays NULL (one row per turn); export stays schema v1 (billing in export v2 not yet scheduled). Finding: 1 token per character can under-estimate Bangla text; the provider-reported cost still settles the real figure and the provider key limit remains the hard stop.

### T86 — Implement admin panel and paid confirmation UI.

- Phase / priority / status: 4c / P1-Paid / DONE
- Dependencies: T85,T22
- PRD: R32,R09; specifications: 02_AppFlow.md F22/F23, 03_UI_Spec.md Revision6.
- Expected outcome: Settings → AI provider ও খরচ page (key card, mode selector with auto confirmation, budget form, paid model list), PaidConfirmDialog, paid/free labels and fallback notice in chat; bn/en strings.
- Verification: npm run test:e2e (save/replace/delete key with mocked provider, modes, confirmation flow, budget messages, keyboard and axe)
- Definition of Done: Saved key never rendered back; every paid answer visibly labelled.
- Evidence / blockers: 2026-11-01 DONE (Playwright with synthetic API mocks; no real key or provider call). Settings gains an "AI provider ও খরচ" card linking to /settings/providers (web/src/features/providers/ProvidersPage.tsx): readiness line with blockers; ProviderKeyCard (password input with label and hint, Save, status chip "সংরক্ষিত · ••••abcd", provider limit/remaining line, warning when the key has no provider limit, positive-balance note, Replace and Delete each behind a ConfirmDialog with Cancel focused; the saved key is never put back into any input; vault-missing warning disables saving); PaidModeSelector as a native radio fieldset (বন্ধ / প্রতিবার জিজ্ঞেস করবে / নিজে থেকে with hints; নিজে থেকে asks first and only then PATCHes); BudgetForm (monthly USD converted exactly to micro-USD, daily cap 0–500, inline errors, this month's recorded/committed estimate and today's count); PaidModelList (approved models first in preference order with current and approved prices, price-rise warning, searchable list of approvable models capped at 50 shown, at most 20 allowed). New read-only GET /api/v1/admin/paid-models (worker/src/api/admin.ts) lists approvable paid models from the live registry for that list. Chat: 409 PAID_CONFIRMATION_REQUIRED opens PaidConfirmDialog (model, worst-case estimate, budget left, Cancel focused); Cancel keeps the draft and files, confirm resends the same request ID with paid_confirmation; accepted/fallback events show a paid notice while generating and announce it; completed answers show "free" or "paid · ~$x" after the model; PAID_BUDGET_EXHAUSTED, PAID_DAILY_CAP and PAID_CONFIRMATION_INVALID alerts offer "খরচের settings খুলুন". ConfirmDialog gains initialFocus; lib/money.ts formats micro-USD with locale digits. 77 bn/en strings with identical keys. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 197 passed; `npm run test:integration` 357 passed (paid-models listing test added); `npm run test:e2e` 229 passed, 3 project-skipped (new tests/e2e/paid.spec.ts, 10 tests × desktop/mobile: key save/replace/delete never re-rendered, rejected key and missing vault, mode changes with auto confirmation and Escape, budget validation and micro-USD, model approval order and price rise, axe light/dark at 360px with no overflow plus the dialog, ask-mode confirm/cancel/resend with token, auto fallback and paid/free labels, budget-exhausted link); `npm run secret-scan` clean; `npm run build` OK. Proposed for owner review (nonblocking): the GET /admin/paid-models endpoint (needed by PaidModelList, not named in ADR10); the meta-line "free" label also appears on free answers as the spec says.

### T87 — Run paid-fallback security and cost regression.

- Phase / priority / status: 4c / P1-Paid / DONE
- Dependencies: T86
- PRD: R32,N01,N05,N06; specifications: 04_TRD.md ADR10.
- Expected outcome: Key leakage sweep (responses, logs, exports, errors, test artifacts), cross-origin and forged-identity attempts on admin routes, overspend races, confirmation replay, provider 402 key-limit handling; one real staged paid call only with the owner present and within the owner's budget.
- Verification: npm run test:unit; npm run test:integration; npm run test:e2e; npm run lint; npm run typecheck; owner-attended staging call
- Definition of Done: Findings fixed or recorded; R32 acceptance in 01_PRD.md met.
- Evidence / blockers: 2026-11-05 DONE. Owner-attended staging run (owner present and asked Claude to run it; Claude drove the owner's Chrome; the owner ran the deploys). Owner set KEY_ENCRYPTION_KEY with `wrangler secret put` and deployed; created a separate OpenRouter key limited to $1 and saved it in the panel (shown only as ••••dae1; provider limit $1.00 read back from GET /api/v1/key). Panel: mode Ask every time, monthly limit $1, 2 paid answers/day, mistralai/mistral-nemo approved ($0.029/$0.03 per million tokens) → "Paid answers are ready". Free-first: with paid ready, a message was answered by nvidia/nemotron-3.5-super-vl:free and labelled free. Then deployed once with `--var DAILY_ATTEMPT_LIMIT:1 --var GEMINI_DAILY_LIMIT:1`: OpenRouter at its cap with Gemini still available → LOCAL_QUOTA, no paid, draft kept; Gemini attempt failed upstream (provider error) and ask mode did not switch; with every free provider used up → PaidConfirmDialog (mistralai/mistral-nemo, worst case about $0.0015, $1.00 left); Cancel kept the draft and sent nothing; confirm → one real paid answer from mistralai/mistral-nemo labelled paid, the provider-reported cost replaced the reservation (month committed $0.00, 1 answer, today 1 of 2); auto mode (after its confirmation dialog) answered with paid without a dialog (today 2 of 2); a third message → PAID_DAILY_CAP with "Open cost settings", draft kept, no provider call. Mode set back to Ask every time. Findings, all fixed in this task: (1) costs under $0.0001 display as "~$0.00"; (2) the provider limit/remaining line is a snapshot from key save and is not refreshed; (3) model IDs with a ':' variant suffix (e.g. :batch) are listed as approvable — variants such as :online can add costs and must be excluded; (4) LOCAL_QUOTA does not say another free model still has capacity; (5) the first-message notice speaks only of free providers even when paid mode is on; (6) the key's provider limit reset period is not shown. Owner decision 2026-11-05: keep the T83 rule — models with input_cache_read/write (or any other extra) prices stay unapprovable, although that leaves out many mainstream models. Fixes: (1) web/src/lib/money.ts formatUsdApprox shows "<$0.0001" for any cost above zero that would round to $0.00, used on the paid label and the month's recorded cost ("paid · {cost}", "This month: {recorded} used"); (2) new POST /api/v1/admin/provider-keys/:provider/refresh {} re-reads limit, remaining and reset with the saved key (decrypted for that call only), keeps the record and revision, and the panel shows "Checked <time>" with a "Check again" button; (3) paid model IDs may not contain ':' at all (pricing.ts), so :online/:batch/:nitro variants are neither listed, approvable nor routed even if an older policy holds one; (4) after LOCAL_QUOTA the chat reads GET /usage and, when another provider's free model still has local room, says so with a "Use <model>" action that switches the picker (the server still decides on send); (5) the first-message notice now says data also goes to the approved paid OpenRouter model, only when paid answers are on and the free models are used up; (6) the key line shows the reset period (daily/weekly/monthly, or "total, never resets") and a warning for a daily-resetting limit. Also implemented the T83 gate rule that a 402 on a paid call is PAID_UNAVAILABLE (not UPSTREAM_ACCOUNT_REQUIRED), without retry and still counted. Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 203 passed (variant IDs, new tests/unit/ui/money.test.ts); `npm run test:integration` 371 passed (new tests/integration/paid-regression.test.ts, 10 tests: every admin route refuses no token, another signer and another subject, and cross-origin writes, with nothing changed and no provider call; variants never listed or approved, a stored variant is skipped at routing; refresh updates limits with revision kept and the key absent from the response, and fails safely for a revoked key, a bad body, no vault, no key and an unknown provider; a paid 402 becomes PAID_UNAVAILABLE with one call and the reservation counted; a free 402 stays UPSTREAM_ACCOUNT_REQUIRED; concurrent waves never exceed a daily cap of 1; the same confirmed request sent twice at once makes one paid call and the used token is refused elsewhere; key, vault secret, ciphertext, IV and a rejected key never appear in responses, exports or logs, and the confirmation token never in logs; with the 402 rule removed its test fails); `npm run test:e2e` 237 passed, 3 project-skipped (paid.spec.ts now 13 tests per project: reset period, daily-limit warning and refresh; "<$0.0001" label; other-free-model hint and switch); `npm run secret-scan` clean (synthetic keys are assembled at runtime); `npm run build` OK. Staging: the owner runs `npm run deploy:staging`, which restores the normal free limits and deploys these fixes.

## Phase 4d — Invited family members (revision7, R33–R34)


### T87b — Per-provider monthly caps inside the paid budget (child of T87).

- Phase / priority / status: 4c / P1-Paid / DONE (2026-11-10; staging migration 0021 with the owner's next deploy)
- Dependencies: T87
- PRD: R32 (revision 8.2 amendment); specifications: 04_TRD.md "ADR10 amendment (2026-11-10)", 05_Schema.md "paid_provider_caps", 03_UI_Spec.md paid panel.
- Expected outcome: Owner decision 2026-11-10 (option C of docs/PAID_API_FEASIBILITY.md). Each model family behind OpenRouter (anthropic/*, openai/*; other families default to cap 0 = blocked until set) gets its own monthly cap, default USD 5, inside the existing monthly budget. Every paid reservation checks the overall budget, the daily paid-call cap and the family cap in the same D1 transaction; concurrent requests cannot exceed any of them; reconciliation updates both. Owner edits caps in Settings → AI provider ও খরচ with expected_revision. Migration additive (new table); rollback = caps ignored by the previous code, table left in place.
- Verification: npm run test:unit; npm run test:integration (concurrent reservations, cap exhaustion, reconciliation); npm run test:e2e -- paid; npm run lint; npm run typecheck
- Definition of Done: No mix of requests can push a family past its cap or the total past the budget; exhaustion message names the family; backup/export unchanged; members unaffected.
- Evidence / blockers: 2026-11-10. As built (simpler than the planned separate table and route, same guarantees): migrations/0021_paid_provider_caps.sql adds paid_policy.provider_caps_json (JSON object {family: micro-USD per UTC month}, default {"anthropic":5000000,"openai":5000000} for existing and new rows, CHECK valid object ≤ 2,000 chars) and table paid_family_usage (owner_id, family, period 'month:YYYY-MM', reserved, recorded, calls; FK owners CASCADE). Expand-only; nothing exported. Family = text before "/" in the OpenRouter model ID (pricing.ts modelFamily); a family with no entry has cap 0. turns.ts: the paid guard inside the acceptance and auto-switch batches also requires family committed + estimate ≤ cap (json_extract on the policy row), paidBucketReserve reserves the family bucket under the same guard, and the terminal settlement adjusts it exactly like the month/day buckets (PaidSettlement now carries modelId); pre-checks (routing.checkPaidHeadroom and the batch-failure explanation) return new 402 PAID_FAMILY_CAP; no switch to another family. Admin: GET/PATCH /api/v1/admin/paid-policy gain provider_caps (full replacement map, ≤ 10 families matching ^[a-z0-9][a-z0-9._-]{0,39}$, 0–10,000,000,000 micro-USD, same expected_revision CAS) and usage.families. Settings → AI provider ও খরচ: Claude (Anthropic) and GPT (OpenAI) monthly USD fields saved with the budget (other families keep their saved values) and a usage line per family; the error copy names Claude/GPT generically (error details stay limited to PAID_CONFIRMATION_REQUIRED). Tests: 4 new paid-routing integration tests (pre-dispatch refusal and cap 0 for a missing family; the acceptance batch alone refuses over the cap and writes nothing; 6 conversations × 4 waves cannot pass the cap, with and without reported cost, family settlement equals the month bucket; defaults, strict validation of 8 bad inputs, revision conflict, caps kept on other edits); existing paid tests now set a test family cap; members replay drops paid_family_usage; e2e paid.spec: budget save sends provider_caps and a new per-provider caps test (validation, saved values, other families preserved). Mutation check: removing the family clause from the guard fails the batch test. Commands (2026-11-10): `npm run lint` exit 0; `npm run typecheck` exit 0; `npm run test:unit` 389 passed; `npm run test:integration` 561 passed (first run 24 failed: the new cap refused the tests' vendor/* model and the replay hit the new table — fixtures updated, no product change); `npm run test:e2e` 349 passed, 3 skipped (first paid.spec run 16 failed on fixtures without provider_caps); `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean. Pending (owner): migration 0021 applies with the next `npm.cmd run deploy:staging` after a backup (RUNBOOK); planned together with T96b.
### T87c — Choose an approved paid model on request, with confirmation every time (child of T87).

- Phase / priority / status: 4c / P1-Paid / DONE (2026-11-10, code; owner-attended staging call pending — needs the owner's own OpenRouter credit and decision)
- Dependencies: T87b
- PRD: R32 (revision 8.2 amendment); specifications: 04_TRD.md "ADR10 amendment (2026-11-10)", 02_AppFlow.md paid flow, 03_UI_Spec.md model picker.
- Expected outcome: Owner decision 2026-11-10 (option B). When paid mode is not off, a key is saved and the budget is above zero, the owner's model picker also lists the owner-approved paid models labelled "Paid · ~$x"; choosing one sends a paid turn even while free models have capacity, always through the ask-mode confirmation (worst-case estimate, single-use token), regardless of ask/auto mode. New chats still start on a free model; members never see paid models; Agent and Team stay free-only; image turns are never paid; no fallback, retry or fan-out.
- Verification: npm run test:unit; npm run test:integration; npm run test:e2e -- paid; npm run lint; npm run typecheck; owner-attended staging call within the owner's budget
- Definition of Done: Paid on request impossible for members, without confirmation, above any cap or for images; free-first default unchanged; R32 amended acceptance met.
- Evidence / blockers: 2026-11-10. Server: POST /turns accepts `paid_on_request: true` (strict: only `true`, only with provider openrouter or none). Then: non-owner → 403 FORBIDDEN; paid not set up or an image → PAID_UNAVAILABLE; choosePaidModelById takes exactly the chosen model, which must be approved and priced at or below its approval snapshot (no substitute); checkPaidHeadroom (budget, daily cap, family cap); the ask-mode confirmation is always required (409 PAID_CONFIRMATION_REQUIRED, single-use token bound to request, conversation, revision, model and estimate), also in auto mode; the free path and the auto switch are skipped; the acceptance batch re-checks everything atomically as before. GET /models adds `paid_models` (owner only, paid set up, key stored, price not above approval; id, label, estimate) in a separate list so `models` stays free-only for the Agent and members. UI: model picker shows a "Paid (প্রতিটি উত্তরের আগে জিজ্ঞেস করে)" group after the free models and a "Paid" badge (warning colour token); sending a paid choice adds paid_on_request; the existing confirmation dialog; a new chat resets to the first free model; paid models are hidden while an image is attached. Tests: paid-routing integration (3: confirm-first then exactly the chosen model while free is available in auto mode; unapproved model, other provider, false flag, used-up family cap and paid off refused without a call or token; paid_models only when set up, with estimate, never in `models`), members integration (member gets 403 and no paid_models; no confirmation stored), e2e paid.spec (picker group, badge, confirm, request bodies, new chat back to free; desktop and mobile). Mutation check: removing the owner check fails the member test. Commands (2026-11-10): `npm run typecheck` exit 0; `npm run test:unit` 395 passed; `npm run test:integration` 570 passed; `npm run test:e2e` 351 passed, 3 skipped; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean; `npm run lint` first failed on Prettier formatting of worker/src/validation/turns.ts → formatted → exit 0 (formatting only). Pending (owner): a real paid answer on staging needs the owner's OpenRouter credit, key, budget and approval of a Claude/GPT model (docs/PAID_API_FEASIBILITY.md); nothing is activated by Claude.
### T88 — Verify member gates: Access Google sign-in and email code, JWT email, D1 rebuild, seats.

- Phase / priority / status: 4d / P1-Family / DONE
- Dependencies: T21
- PRD: R33,R34,R01; specifications: 04_TRD.md ADR11.
- Expected outcome: Owner creates the Google OAuth client and adds Google plus email code to the Access application with an email-list policy (guided steps, no credentials in git); dated gate rows for JWT email claim, seat counting, D1 table rebuild with deferred foreign keys on local and staging, and the provider free limit that bounds FREE_DAILY_POOL.
- Verification: Owner sign-in with Google and with email code on Windows and Android; uninvited address stopped by Access; local D1 rebuild rehearsal
- Definition of Done: Every gate VERIFIED or BLOCKED; no member data migration attempted before a verified backup.
- Evidence / blockers: 2026-11-05 DONE. Owner dashboard and device checks, guided step by step in chat (no client secret, code or key was shared in chat or stored in git): the owner created a Google Cloud project with an External consent screen in Testing with the owner's and a member's Gmail as test users, and a Web application OAuth client with origin https://sunmark.cloudflareaccess.com and redirect URI https://sunmark.cloudflareaccess.com/cdn-cgi/access/callback; added Google (client ID and secret entered only in Zero Trust) and One-time PIN as identity providers; the staging Access application accepts Cloudflare, Google and One-time PIN (the original Cloudflare login kept until owner identity under Google was proven); policies "Owner only" (unchanged) and a new reusable "Family members" Allow policy with an Include email list (initially itruhul5@gmail.com, a second address of the owner used as the test member); the App Launcher was left with no policy. Sign-in results: (a) owner with Google → the app recognised the owner and showed the existing history, so Access gives the same sub for the same email across identity providers and OWNER_SUB stays valid; (b) owner with an email code in an incognito window on Windows → app with history; (c) member with an email code on Android → Access allowed, the app showed its access-denied page with no data (members are recognised only after T89); also a Chrome profile signed in to the member with Google (get-identity idp google) received 403 FORBIDDEN from the API; (d) an address in no policy with Google on Android → Access "That account does not have access." before reaching the app. Earlier partial evidence (2026-10-31): Gate register in docs/04_TRD.md "Revision7 gate register (T88)". VERIFIED from official docs: JWT email and sub claims (sub follows the email), seat counting and removal, OpenRouter free limit for the pool. BLOCKED: the ADR11 migration method — tests/integration/d1-rebuild-gate.test.ts (5 tests, scratch tables, local D1) shows a parent-only rebuild silently deletes all child rows even with deferred foreign keys, and that foreign_keys cannot be turned off and legacy_alter_table does not help; a full rebuild of owners plus all six dependent tables in one batch kept every row, ID, index and cascade. Correction approved by the owner 2026-10-31 and written into 04_TRD.md ADR11 and 05_Schema.md revision7: T89 rebuilds owners, settings, conversations, turns, usage_buckets, memories and turn_attachments together after a verified Time Travel bookmark, rehearsed on local and staging D1 with before/after row counts. Owner steps still needed: (1) Google Cloud console: project, OAuth consent screen (External), OAuth client "Web application" with origin https://<team>.cloudflareaccess.com and redirect https://<team>.cloudflareaccess.com/cdn-cgi/access/callback; (2) Zero Trust → Integrations → Identity providers: add Google (paste client ID and secret there only) and One-time PIN, press Test; (3) Access application policy: Include → Emails → the owner's address plus invited members; (4) sign in with Google and with a code on Windows and Android, and confirm an uninvited address gets no code. Command: `npx vitest run --config vitest.integration.config.ts tests/integration/d1-rebuild-gate.test.ts` 5 passed.

### T89 — Implement users table rebuild, identity resolution, roles and member admin API.

- Phase / priority / status: 4d / P1-Family / DONE
- Dependencies: T88
- PRD: R33,R01; specifications: 04_TRD.md ADR11, 05_Schema.md revision7.
- Expected outcome: Migration preserving existing owner data by the approved full dependent-table rebuild (see ADR11, Time Travel bookmark first, row counts and foreign_key_check equal before and after on local and staging); JWT → user resolution with first-sign-in binding; role checks on every route; owner-only admin member endpoints; per-person scoping kept on all repositories.
- Verification: npm run test:integration (migration on a populated fixture DB, binding race, suspended/removed blocked, members 403 on admin/devices/Agent, cross-person 404 on every Chat endpoint); npm run lint; npm run typecheck
- Definition of Done: Existing owner data intact; no route leaks another person's content or existence.
- Evidence / blockers: 2026-11-05 DONE. Staging rehearsal by the owner (Windows PowerShell, wrangler 4.156.0): Time Travel bookmark noted and a full export taken to E:\Backups (outside the repository) before npm run deploy:staging applied 0010. Before (row counts from the export's INSERT statements): owners 1, settings 1, conversations 6, turns 10, usage_buckets 43, memories 0, turn_attachments 1, provider_keys 1, paid_policy 1, paid_usage_buckets 2, paid_confirmations 2. After (wrangler d1 execute --remote --json, 23:03 Asia/Dhaka): owners 1, settings 1, conversations 7, turns 11, usage_buckets 45, memories 0, turn_attachments 1, provider_keys 1, paid_policy 1, paid_usage_buckets 2, paid_confirmations 2 — equal except exactly the one test turn Claude sent after the migration (+1 conversation, +1 turn, +2 usage buckets for that day and minute). PRAGMA foreign_key_check on staging returned no rows. Finding: wrangler d1 execute --file prints only a summary (rows read), not result rows, so the counts must be run with --command (scripts/d1-row-counts.sql header updated). Local verification on 2026-11-05: migrations/0010_members.sql applied with wrangler 4.156.0 (d1 migrations apply --local) to a populated local D1 (all 11 tables, turns with retry_of/paid_attempt_of, a provider key): scripts/d1-row-counts.sql equal before/after (owners 1, settings 1, conversations 2, turns 3, retry refs 2, paid refs 1, usage 2, memories 2, attachments 1, keys 1, policy 1, paid buckets 1, confirmations 1), turn references equal, foreign_key_check empty, no leftovers. npm run lint ✅; npm run typecheck ✅; npm run test:unit 207/207 ✅ (new tests/unit/members-validation.test.ts, 4); npm run test:integration 398/398 ✅ (new tests/integration/members.test.ts, 27: migration on a populated pre-0010 database rebuilt from the real migration files; owner by OWNER_SUB with email recorded once; first sign-in binding by case-insensitive email; 6 concurrent first sign-ins bind once; stolen email with another sub, uninvited, no email claim and fake owner → 403; suspended and deleted members blocked, resume restores; 11 owner-only admin routes → 403 for a member with no write and no provider call; 8 cross-person Chat probes return the same 404 as a nonexistent ID and write nothing; lists, search, memory, export, usage and settings per person; import confined to the importer; member cap and no paid fallback for members; admin create/replay/conflict/MEMBER_EXISTS/validation; 14 concurrent invitations → exactly 10; 6 concurrent 10-limit invitations → 4 (POOL_EXCEEDED ×2); revision-guarded edits; remove keeping data (suspended) and with data deletion (all of the member's rows gone, owner rows intact, address re-invitable)); npm run test:e2e 237 passed, 3 project-skipped ✅ (/me fixtures now carry role); secret-scan clean. First CI run 41968193611 failed typecheck: the new unit test imported repositories/users.ts, which uses D1 types the unit tsconfig lacks (local typecheck had run before that file existed); normalizeEmail moved to worker/src/validation/email.ts, typecheck/lint/unit/integration re-run green. Staging check 2026-11-05 22:55 Asia/Dhaka (after the owner deployed f6fbe23 with deploy:staging, which applies 0010), run by Claude in the owner's signed-in Chrome: GET /me → {owner: true, role: owner} (new code and owner identity resolved); 6 conversations listed with their turns, including the T87 paid turns still marked paid and a failed turn; GET /admin/members → no members, pool 45/0/45; provider key ••••dae1 still listed and POST /admin/provider-keys/openrouter/refresh → 200 (the AES-GCM ciphertext decrypts after the rebuild because IDs were kept), paid policy ask/ready/revision 5 intact; one new free turn sent and completed ("ঠিক আছে", Free label). 

### T90 — Implement per-user leases, shared free pool and member limits.

- Phase / priority / status: 4d / P1-Family / DONE
- Dependencies: T89
- PRD: R34,R08,N04; specifications: 04_TRD.md ADR11 Leases and quota.
- Expected outcome: Per-user lease, account concurrency cap 3, account day/minute buckets plus per-user buckets reserved in one guarded batch, owner remainder, account settings for the pool, member-specific quota wording.
- Verification: npm run test:integration (concurrent sends from several users, pool and member caps hold, owner reserve, stale lease recovery per user)
- Definition of Done: No combination of concurrent requests exceeds the pool, a member limit or the concurrency cap.
- Evidence / blockers: 2026-11-05 DONE. Implemented: migrations/0011_account_quota.sql (rehearsed on the populated local D1 with wrangler 4.156.0: account buckets backfilled 2 rows / 4 attempts equal to usage_buckets, settings 45/3); repositories/quotaSql.ts rules in the acceptance batch; account-settings admin API; per-person /usage allowance; member quota wording. Checks so far: npm run lint ✅; npm run typecheck ✅; npm run test:unit 206/206 ✅; npm run test:integration 408/408 ✅ (new tests/integration/account-quota.test.ts, 10: five people at once → exactly 3 accepted and 2 BUSY with nothing written for the losers, one generation per person; owner-set cap 1, slots freed by finished or expired leases, stale recovery per person; a member stopped at their share across OpenRouter and Gemini while the owner is unaffected, next UTC day fresh; owner limited to pool 45 − 40 assigned = 5 OpenRouter answers while Gemini and the members' shares stay open; a lowered stored pool lowers the remainder and a missing settings row fails closed; three concurrent members with one account answer left → exactly 1 accepted, and one minute slot left → exactly 1; a deleted member's attempts stay counted; account-settings API bounds, POOL_EXCEEDED, revisions, members 403, invitations against the stored pool; /usage shows a member's share and the owner's remainder); npm run test:e2e 239 passed, 3 project-skipped ✅ (new: member share used up → member wording, shared minute cap → general wording); secret-scan clean; CI run 42073481341 green. Staging: 0011 is additive and applies with the next npm run deploy:staging; members can be invited after T91 adds the members page (the API works now).

### T91 — Implement members admin UI and member experience.

- Phase / priority / status: 4d / P1-Family / DONE
- Dependencies: T90,T22
- PRD: R33,R34,R09; specifications: 02_AppFlow.md F24/F25, 03_UI_Spec.md Revision7.
- Expected outcome: Settings → সদস্য page, pool summary, invite/suspend/remove with optional data deletion, member shell without owner-only entries, blocked page, bn/en strings, Access setup reminder.
- Verification: npm run test:e2e (owner and member fixtures, keyboard and axe)
- Definition of Done: Members never see owner-only navigation; owner views contain no member content.
- Evidence / blockers: 2026-11-05 DONE. web/src/features/members/MembersPage.tsx + members.module.css at /settings/members (Access reminder, pool and concurrency form, invite form, member table → stacked cards on phones, suspend/remove ConfirmDialogs with the separate data-deletion checkbox off by default); OwnerOnly guard for /settings/members and /settings/providers (a member gets a notice and no admin request, so no 403 ends their session); Settings hides the সদস্য and AI provider cards from members, shows a member's own share and the signed-in name and role; session keeps role and display name from GET /me; access-denied wording for suspended/uninvited people; bn/en strings for everything. Staging check 2026-11-05 23:50 Asia/Dhaka before starting: GET /admin/account-settings 45/45/3 and /usage 1/45 after the owner deployed T90. Checks: npm run lint ✅; npm run typecheck ✅; npm run test:unit 206/206 ✅; npm run test:integration 408/408 ✅ (no Worker change); npm run test:e2e 257 passed, 3 project-skipped ✅ (new tests/e2e/members.spec.ts, 9 per project: owner reaches the page from Settings, pool line and table with counts only; invite validation, MEMBER_EXISTS and POOL_EXCEEDED shown with the form kept and one invitation ID reused; limit edit with the revision; suspend with the confirm dialog focused on Cancel, resume; remove keeping data then with data deletion; pool below the assigned total refused locally, pool and concurrency saved; axe serious/critical none, no horizontal overflow on the phone project, keyboard open/close of the remove dialog; member Settings with own share and role and no owner-only cards or admin calls; owner-only pages for a member; blocked page after a 403 /me); desktop and phone screenshots reviewed (today's count kept on one line); secret-scan clean.

### T92 — Run multi-person isolation and privacy regression.

- Phase / priority / status: 4d / P1-Family / DONE
- Dependencies: T91
- PRD: R33,R34,N01,N05; specifications: 04_TRD.md ADR11.
- Expected outcome: Automated cross-person matrix over every endpoint and ID type, forged/unlisted identities, export/import confinement, logs without emails or content, staging test with one real invited family account.
- Verification: npm run test:unit; npm run test:integration; npm run test:e2e; owner-attended staging check with a family Gmail
- Definition of Done: Zero cross-person reads or writes; findings fixed or recorded for owner decision.
- Evidence / blockers: 2026-11-06 DONE. Owner-attended staging check 00:38–00:42 Asia/Dhaka after the owner deployed T91: the owner invited a real Gmail account (itruhul5@gmail.com, a separate Google identity already in the Access "Family members" policy) in Settings → Members with the name "Revens" and a daily share of 45; that person signed in with the Cloudflare one-time email code in another browser profile, saw an empty history (none of the owner's 7 conversations), the normal Chat shell without owner-only cards and the free models, and sent "hello" → a completed free answer (liquid/lfm-2.5-2.6b:free). Checked by Claude in the owner's Chrome: GET /me → owner; GET /admin/members → that member bound, status active, used_today 1, last_active_at 2026-11-05T18:39:52Z, fields only id/email/display_name/status/daily_free_limit/used_today/bound/last_active_at/created_at/revision and no trace of the member's message; the owner's conversation list unchanged (7 own titles, not "hello"); pool 45, assigned 45, owner_reserve 0 (the owner was advised to lower the member's share so OpenRouter answers stay available to the owner). Automated part: tests/integration/isolation-regression.test.ts (10) with an owner and two members, each owning a conversation with a completed answer and a text file, a memory note, a profile and changed settings: (1) matrix — every person probes every other person's conversation, turn and memory IDs on all 10 ID-taking operations (GET conversation and its turn page, rename, delete, send, send with retry_of, GET turn, cancel, edit and delete memory): 60/60 return 404 with a body identical to a random ID, no secret string of the victim in any response, every person's rows byte-identical before/after, no provider call; (2) retry_of pointing at another person's turn inside one's own conversation → 400, no write; (3) reusing another person's conversation, memory or request IDs on create → 409 IDEMPOTENCY_CONFLICT with no content and no write (random 128-bit IDs the person never sees; recorded as accepted); (4) lists, search by the other person's exact title, memory, settings, usage, export and /me show only one's own data, /me shows no email, sub or ID; (5) import with an added owner_id → 400; a real import lands only in the importer's account and the source IDs stay unreachable; (6) owner_id/role fields on 5 write routes → 400; (7) an uninvited Access identity → 403 on 7 routes, nothing bound; identity headers without a JWT → 401, a token signed by an unpublished key → 401, a member's or the owner's email under another sub → 403, a member's token with the owner's email claim stays a member; a suspended member → 403 everywhere with data untouched; (8) logs during a mixed session (invite, first sign-in, a member's turn, a cross-person probe, a stranger, a search, a member's admin attempt) contain no email, name, sub, title, prompt, answer, file or memory text, only the documented fields, and carry both roles. Mutation check: making the conversation read ignore owner_id made 3 of these tests fail; the change was reverted. npm run lint ✅; npm run typecheck ✅; npm run test:unit 206/206 ✅; npm run test:integration 418/418 ✅; secret-scan clean.

## Phase 4e — More free providers for Chat (R03 optional providers, scheduled 2026-10-31)

R03 already allows explicitly verified optional Gemini and Groq free-tier configurations; on 2026-10-31 the owner asked for newer free models in Chat, so these adapters move ahead of Milestone B for Chat (Agent use stays in T32). xAI Grok has no free tier on its official model page (2026-10-31), so it can only arrive later as a paid provider under R32 with its own verified adapter task.

### T95 — Add the Gemini Developer API free-tier adapter for Chat.

- Phase / priority / status: 4e / P1 / DONE (automated 2026-10-31; owner key and staging call pending)
- Dependencies: T22
- PRD: R03,R02,R08; specifications: 04_TRD.md optional providers table and fixed origins, ADR09/ADR10 boundaries.
- Expected outcome: Owner creates a Gemini API key in a Google AI Studio project without billing (free tier) and stores it as Worker secret GEMINI_API_KEY; operator allowlist GEMINI_FREE_MODELS (initially gemini-3.8-flash) checked against the official pricing page; fixed origin https://generativelanguage.googleapis.com with the official streaming endpoint verified at implementation; provider_id gemini accepted only for allowlisted IDs; Gemini stream parser with the same completed/failed/aborted outcomes, 90s/30s timers and no hidden retry; provider-scoped usage bucket with an owner-set daily cap; ModelPicker shows provider; provider-data notice states that Google may use free-tier content to improve its products; no Search grounding (not offered on the free tier).
- Verification: npm run test:unit (stream parser, errors, policy); npm run test:integration (mocked Gemini upstream: accept, stream, quota, unknown model rejected, missing secret fails closed); npm run test:e2e (picker and notice); one owner-attended staging call within the free quota
- Definition of Done: No request leaves for an unlisted model or a billed project; CI uses mocks only.
- Evidence / blockers: 2026-10-31. Official contract read this date: https://ai.google.dev/api/generate-content (POST v1beta/models/{model}:streamGenerateContent, alt=sse, contents user/model, systemInstruction, generationConfig.maxOutputTokens, FinishReason values) and https://ai.google.dev/gemini-api/docs/api-key (x-goog-api-key header; restrict keys to the Gemini API; never in source control). Code: worker/src/services/providers/gemini.ts (fixed origin, allowlist GEMINI_FREE_MODELS, field-by-field body with no tools/grounding, key only in header), stream.ts Gemini parser (STOP/MAX_TOKENS finish, other finish reasons and prompt blocks fail, thought parts skipped, modelVersion as actual model), /models lists Gemini after OpenRouter and still works if OpenRouter's registry fails, /turns routes by provider with the matching secret, per-provider UTC day caps (OpenRouter ≤45, Gemini GEMINI_DAILY_LIMIT default 20, max 250) with the 10/minute cap shared, /usage adds providers[], ModelPicker shows "· Google", provider-data notice names Google, Settings shows usage per provider, wrangler vars GEMINI_FREE_MODELS/GEMINI_DAILY_LIMIT (empty = disabled in wrangler.jsonc; gemini-3.8-flash in the staging example). Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 137 passed (16 new Gemini tests); `npm run test:integration` 235 passed (7 new Gemini tests; two T10 quota tests updated from "summed across providers" to per-provider caps); `npm run test:e2e` 107 passed, 3 project-skipped (new Gemini picker test). `npm run secret-scan` clean. Pending: owner creates the key in an AI Studio project without billing, restricts it to the Gemini API, runs `wrangler secret put GEMINI_API_KEY`, adds the two vars to the private staging config, redeploys, and sends one Gemini message.

### T95b — Provider reliability: fail fast when a provider sends nothing, report overload as busy, live smoke (child of T95).

- Phase / priority / status: 3 / P0 / DONE (2026-11-09; owner-attended staging smoke)
- Dependencies: T95
- PRD: R02,R09; specifications: 04_TRD.md "T95b implementation", 03_UI_Spec.md error copy.
- Expected outcome: Owner order 2026-11-09 ("Priority 1 — Stabilize Existing RAR AI"): root cause of the Gemini timeout found and fixed in a verified way, free-first routing reliable, real-provider smoke on staging.
- Verification: npm run test:unit -- provider-stream; npm run test:e2e -- chat; owner-attended staging smoke (one message per configured free provider with `wrangler tail`)
- Definition of Done: A provider that sends no headers fails within 25 s with no retry; HTTP 503 shows the busy message and lets the existing cooling/other-provider hint work; each configured free provider answers once on staging (or shows its recorded error) with the log line kept.
- Evidence / blockers: 2026-11-09. Diagnosis: on 2026-11-08 23:15 the staging log showed `provider gemini, code PROVIDER_TIMEOUT, upstream_reason HEADERS_TIMEOUT` — the fetch to Google returned no response headers for the whole 90 s deadline, while OpenRouter answered normally in the same app, so the Worker, Access and the T98 adapter (byte-identical bodies, unit-tested) were working. Google AI Developers Forum threads (2026-11-03 to 2026-11-05: https://discuss.ai.google.dev/t/gemini-api-repeated-503-errors-and-90-second-timeout-on-gemini-3-8-flash/198094, https://discuss.ai.google.dev/t/gemini-3-8-flash-api-continuously-returning-http-503-model-shows-operational-on-status-page/197810) report the same model returning HTTP 503 "high demand" and 90-second 0-byte timeouts; Google staff called it temporary overload. Root cause: provider-side capacity of gemini-3.8-flash (not proven for this exact request; recorded as the most likely cause). A re-read of https://ai.google.dev/gemini-api/docs/pricing on 2026-11-09 lists gemini-3.5-flash, gemini-3.1-flash-lite and gemini-2.5-flash(-lite) as free on the Free Tier and no gemini-3.8-flash row, which conflicts with the 2026-10-31 record; the owner should check the project's model limits in AI Studio. Fix (web + Worker): LIMITS.providerHeadersTimeoutMs 25 s (never above the deadline) — no headers in time aborts the request and fails PROVIDER_TIMEOUT/HEADERS_TIMEOUT, no retry, Agent calls stay "unknown" as before; HTTP 503 (and in-stream error code 503) now maps to PROVIDER_RATE_LIMIT, so the existing free cooling and "another free provider" hint apply (the ADR10 paid switch already treated 503 as definitive, unchanged); the message reads "AI provider এখন ব্যস্ত বা request সীমিত করছে। একটু পরে আবার চেষ্টা করুন, অথবা অন্য একটি free model বেছে নিন।" (en equivalent). Tests: 3 new provider-stream unit tests (no-headers fails in < 2 s with headersTimeoutMs 80 and aborts once, a stream that starts in time is not cut, default 25 s < deadline); 503 rows updated in provider-stream and gemini tests; e2e chat copy updated. Mutation check: removing the headers limit from the race fails the new test. Commands (2026-11-09): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 382 passed; `npm run test:integration` 554 passed; first full `npm run test:e2e` 333 passed + 2 failed (the old busy text asserted in chat.spec, desktop and mobile) → assertion updated → full rerun 335 passed + 3 skipped; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean. Pending (owner): deploy to staging; add a second verified free Gemini model, recommended `GEMINI_FREE_MODELS = "gemini-3.8-flash,gemini-3.1-flash-lite"` in wrangler.staging.jsonc (operator file; image model unchanged); then a smoke with `wrangler tail`: one short message each on the OpenRouter free model, gemini-3.8-flash, gemini-3.1-flash-lite and Groq if configured, recording provider, outcome and code here. Staging smoke 2026-11-09 (Asia/Dhaka), owner-attended, owner's PC, `npm.cmd run deploy:staging` (Version ID 3e4c97ba-d4de-4b83-a027-de6e01e7dd09; safe-deploy smoke OK, unauthenticated /api/v1/me → HTTP 302 Access) then `npx.cmd wrangler tail --config wrangler.staging.jsonc --format pretty`, evidence from the owner's screenshots: (1) 23:04:03 OpenRouter free (nvidia/nemotron-3.5-lightning:free) — `generation turn_status completed, provider openrouter, billing free`; (2) 23:04:29 gemini-3.8-flash — `turn_status failed, provider gemini, billing free, code PROVIDER_TIMEOUT, upstream_reason HEADERS_TIMEOUT`, shown in the UI as the retryable "did not respond in time" notice (recorded error; provider-side overload persists, matching the diagnosis); (3) after the owner changed GEMINI_FREE_MODELS and redeployed, 23:13 signed in as Owner, gemini-3.1-flash-lite answered "hi" (UI label `gemini-3.1-flash-lite · free`). The picker then listed only Free Models Router and Gemini 3.1 Flash Lite, so the owner's staging config no longer offers gemini-3.8-flash; Groq was not offered (GROQ key/vars not configured, T96 pending item unchanged). Not measured: the elapsed time of the 23:04:29 failure (the tail shows no duration), so the 25 s headers limit is verified by unit tests only. Definition of Done met: each configured free provider answered once or showed its recorded error, log lines kept here. Claude did not deploy; the owner ran every staging command.

### T96 — Add the Groq free-plan adapter for Chat.

- Phase / priority / status: 4e / P2 / DONE (automated 2026-10-31; owner-attended staging call 2026-11-10)
- Dependencies: T95
- PRD: R03,R02,R08; specifications: 04_TRD.md optional providers table and fixed origins.
- Expected outcome: Worker secret GROQ_API_KEY, allowlist GROQ_FREE_MODELS from the official models and rate-limit pages (production models preferred, e.g. openai/gpt-oss-120b), fixed origin https://api.groq.com, adapter reusing the provider abstraction from T95, per-model daily cap below the published free limit.
- Verification: npm run test:unit; npm run test:integration (mocked Groq upstream); owner-attended staging call
- Definition of Done: Same fail-closed and no-paid guarantees as T95.
- Evidence / blockers: 2026-10-31. Official contract read this date: https://console.groq.com/docs/api-reference (POST https://api.groq.com/openai/v1/chat/completions, Bearer key, `max_tokens` deprecated for `max_completion_tokens`, SSE ending with `data: [DONE]`); models and limits from https://console.groq.com/docs/models and https://console.groq.com/docs/rate-limits. Code: worker/src/services/providers/groq.ts (fixed origin, GROQ_FREE_MODELS allowlist, body of model/messages/stream/max_completion_tokens only), stream.ts uses the OpenAI-style parser for Groq, /models, /turns, /usage and the picker ("· Groq") extended; GROQ_DAILY_LIMIT default 50, never above 1,000; wrangler vars added (empty in wrangler.jsonc; openai/gpt-oss-120b and llama-3.3-70b-versatile in the staging example). Commands: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 142 passed; `npm run test:integration` 239 passed; `npm run test:e2e` 107 passed, 3 project-skipped; `npm run secret-scan` clean. Pending: owner creates a free-plan Groq key, `wrangler secret put GROQ_API_KEY`, adds the vars to the private staging config, redeploys, sends one Groq message. Staging call 2026-11-10 (Asia/Dhaka), owner-attended: the owner stored GROQ_API_KEY with `npx.cmd wrangler secret put GROQ_API_KEY --config wrangler.staging.jsonc` ("Success! Uploaded secret"), set GROQ_FREE_MODELS "openai/gpt-oss-120b,llama-3.3-70b-versatile" and GROQ_DAILY_LIMIT 50, `git pull` + `npm.cmd ci` + `npm.cmd run deploy:staging` (the first deploy stopped correctly with "this commit is not origin/main"), then `wrangler tail`: 00:03:57 openai/gpt-oss-120b `turn_status completed, provider groq, billing free`; 00:04:14 llama-3.3-70b-versatile `failed, code MODEL_UNAVAILABLE, upstream_status 404`; 00:04:29 openai/gpt-oss-120b completed again. Cause of the 404: Groq retired llama-3.3-70b-versatile on 2026-08-16 for free and developer tiers (https://console.groq.com/docs/deprecations.md, read 2026-11-10; replacements named there: openai/gpt-oss-120b or qwen/qwen3.6-27b, itself retired 2026-09-14 in favour of qwen/qwen3.8-27b). wrangler.staging.example.jsonc now lists only openai/gpt-oss-120b; the owner removes llama-3.3-70b-versatile from the private staging config. The app handled the retired model as designed (MODEL_UNAVAILABLE, nothing paid, no retry). T96 pending item closed. Checks 2026-11-10: `npx prettier --check .` clean, `npm run lint` exit 0, `npm run typecheck` exit 0, `npm run test:unit` 382 passed, `npm run secret-scan` clean.

## Phase 4 (continued) — Performance


### T96b — Add Cloudflare Workers AI as a free Chat provider (child of T96).

- Phase / priority / status: 4e / P2 / DONE (2026-11-10, code; owner's staging migration, token and smoke pending — RUNBOOK section 7)
- Dependencies: T96
- PRD: R03,R02,R08; specifications: 04_TRD.md optional providers table, "T96b Workers AI".
- Expected outcome: Owner decision 2026-11-10. Gate first (official Cloudflare docs, dated): integration path (Worker AI binding versus REST with a scoped token), streaming format, current text-generation models and neuron prices, the daily free allocation (10,000 neurons, reset 00:00 UTC, read 2026-11-09), behaviour on the Workers Free plan when exceeded, data use and retention, and whether the owner's account is on Workers Free or Paid. Then an allowlist WORKERS_AI_FREE_MODELS, a local per-day neuron budget kept below the free allocation (fail closed, never billable overage), adapter through the T98 interface, picker label "· Cloudflare".
- Verification: npm run test:unit; npm run test:integration (mocked binding/upstream); npm run test:e2e -- chat; owner-attended staging call
- Definition of Done: Same fail-closed and no-paid guarantees as T95/T96; the local budget stops before the free allocation; nothing billable is possible from the app.
- Evidence / blockers: 2026-11-10 gate (in progress, no code). Read on official Cloudflare pages this date: free allocation 10,000 neurons/day on Workers Free and Paid, reset 00:00 UTC, on the Free plan further operations fail with an error, Paid plan bills $0.011 per 1,000 neurons above it; examples per 1M tokens: @cf/meta/llama-3.1-8b-instruct-fp8-fast 4,119 in / 34,868 out neurons, @cf/openai/gpt-oss-20b 18,182 / 27,273, @cf/meta/llama-3.3-70b-instruct-fp8-fast 26,668 / 204,805 (https://developers.cloudflare.com/workers-ai/platform/pricing/); data: Customer Content not used for training, standard inference inputs/outputs not retained after the response, operational metadata kept (https://developers.cloudflare.com/workers-ai/platform/data-usage/, last updated 2026-10-16); binding `ai` → env.AI.run(model, options), streaming returns an event stream (https://developers.cloudflare.com/workers-ai/configuration/bindings/); OpenAI-compatible REST POST https://api.cloudflare.com/client/v4/accounts/{account_id}/ai/v1/chat/completions with Bearer API token (permission "Workers AI") (https://developers.cloudflare.com/workers-ai/configuration/open-ai-compatibility/). UNVERIFIED: whether the REST chat-completions endpoint streams (the official page does not say) and the exact streamed chunk shape of the binding for current models (only a 2023 blog shows `data: {"response": ...}`); the model page for gpt-oss-20b was not reachable. Finding that changes scope: provider_id has a CHECK IN ('openrouter','gemini','groq') on turns, usage_buckets and account_usage_buckets (migrations 0010, 0011), so a fourth Chat provider needs a D1 table rebuild of turns (with its foreign keys) and both usage tables — a T89-class migration that needs the backup drill and the owner's staging deploy. Agent tables keep their own CHECK and Workers AI stays out of the Agent. Owner decision requested on 2026-11-10: proceed with the rebuild now, or move T96b after T19b and run its rebuild together with T87b's additive migration in one backup-and-deploy cycle (recommended).
- Evidence (implementation, 2026-11-10): worker/src/services/providers/cloudflare.ts (fixed origin, REST chat completions, allowlist limited to models with verified neuron prices, account check, daily-cap ceiling from worst-case neurons), adapter `cloudflare` (text only, never paid), stream.ts (cloudflare request with the account in the path; SSE or single-JSON reply), turns.ts (token, allowed model, no attachments, account passed to generation), generation/context (24,000-character whole-context cap for this provider), allowance/quota/routing (account-wide day cap; part of free-ruled-out), models and usage APIs, picker/status/settings labels, wrangler vars (empty locally; staging example), migrations/0022_cloudflare_provider.sql (rebuild of turns, turn_attachments, usage_buckets, account_usage_buckets), scripts/d1-row-counts.sql (+ account_usage_buckets), RUNBOOK section 7. Tests: tests/unit/workers-ai.test.ts (6: allowlist and config; a day of worst-case calls < 10,000 neurons; never-trimmed parts fit 24,000; body, URL, account and refusals; SSE; single JSON and malformed/empty JSON), provider-interface unit (four adapters), tests/integration/workers-ai.test.ts (5: listing; fixed endpoint, bounded body, provider recorded, account bucket counted; unlisted model, attachment and missing token refused before a call; daily cap; JSON reply and 429 → PROVIDER_RATE_LIMIT without retry), tests/integration/migration-0022.test.ts (populated pre-0022 database: identical rows, foreign_key_check empty, indexes back, cloudflare admitted and other values refused, cascade and self-references intact). Commands (2026-11-10): `npm run lint` exit 0 (first run: one unused variable in a test → fixed); `npm run typecheck` exit 0 (first run: optional-property typing in a test → fixed); `npm run test:unit` 395 passed; `npm run test:integration` 567 passed; `npm run test:e2e` 349 passed, 3 skipped; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean. Still unverified until the owner's smoke: whether the REST endpoint streams (both shapes handled) and the account's Workers plan (Free = overage fails; Paid = tell Claude first).
### T22b — Sidebar account menu: History under New chat, Settings/Help/Log out behind the account row (child of T22).

- Phase / priority / status: 3 / P2 / DONE
- Dependencies: T22
- PRD: R01,R33; specifications: 03_UI_Spec.md AppShell sidebar.
- Expected outcome: Owner decision 2026-11-08 (chosen from three previewed options, "ChatGPT-style"): signed-in sidebar shows New chat, History and, for the owner, Agent and Computers at the top, then recent conversations, and at the bottom one account row (initial, name, role) that opens a small menu with Settings, Help and Log out. Public pages keep the old History/Settings/Help list.
- Verification: npm run test:e2e -- auth-navigation; npm run lint; npm run typecheck
- Definition of Done: Keyboard and screen-reader usable (expanded state, Tab into the menu, Escape returns focus), no overflow at 360 px, logout still leaves only through the fixed Access path, members see their own name and role and no owner rows.
- Evidence / blockers: 2026-11-08 DONE (web only). Added after the owner's screenshot request (the History/Settings/Help block at the bottom of the drawer looked unfinished next to ChatGPT's account row); the owner picked the layout in an AskUserQuestion preview. web/src/app/AppShell.tsx: TOP_NAV (History) plus AGENT_NAV under New chat; new AccountMenu — a disclosure button (aria-expanded, aria-controls, accessible name "অ্যাকাউন্ট মেনু: <name>, <role>"), avatar initial, name and role, unfold icon; the menu list follows the button in the DOM (Tab moves into it) and is drawn above it; Escape (captured before the drawer's handler) closes it and returns focus, a pointer down outside closes it, navigation closes it; Log out calls the existing session.logout (fixed /cdn-cgi/access/logout). Icon gains `logout` and `unfold` paths; AppShell.module.css gains the account row, avatar (2rem circle, color.primary / color.onPrimary), menu (color.bg, color.border, radius.dialog, shadow.overlay, z.modal) using existing tokens; new key nav.accountLabel (en/bn). tests/e2e/auth-navigation.spec.ts: drawer test updated (History now the visible drawer row; Settings reached through the account menu) and 3 new tests × desktop+mobile — order New chat before History and the account row last, no Settings/Help rows outside the menu, open/expanded state, axe (WCAG 2.2 AA tags) on the open menu, Tab into the menu and Escape back to the row, outside click, Help navigation closing the menu; Log out through the fixed Access path with empty browser storage; a member's long Bangla name and "সদস্য" role, initial র, no overflow, no Agent row. Mutation checks (each reverted): 4 caught (Settings/Help back in the top list, outside-click close removed, Log out not wired, focus return removed — the last one only after moving the menu after the row and adding the Tab/Escape assertion, which also fixed the keyboard order). Commands (2026-11-08): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 348 passed; `npm run test:integration` 539 passed; `npm run test:e2e` 335 passed + 3 skipped (full run after the DOM-order fix); `npm run check:bundle` 186.7 of 200 KiB gzip; `npm run secret-scan` clean. Phone screenshots (dark theme, menu open) were shown to the owner in chat.

### T23 — Verify performance and failure budgets.

- Phase / priority / status: 4 / P0 / DONE
- Dependencies: T22,T82,T87,T92,T96
- PRD: R02,R05,R08; specifications: 01_PRD.md + 04_TRD.md + 05_Schema.md.
- Expected outcome: Bundle budget, API latency measurement, 90s/30s timers, storage outage and multi-device tests.
- Verification: npm run build; npm run test:e2e -- resilience
- Definition of Done: Targets met or deviations documented for owner decision; no fabricated provider latency guarantee.
- Evidence / blockers: 2026-11-06 DONE. Targets (01_PRD.md N03) met; no provider latency is claimed.
  - Bundle: new scripts/bundle-budget.mjs (npm run check:bundle, added to CI after npm run build) follows index.html module scripts, modulepreload links and static imports: initial JS is one chunk, 582.8 KiB raw, 174.5 KiB gzip (level 9), 147.8 KiB brotli, budget 200 KiB → OK; lazy chunks excluded: pdf 124.7, lib (Office parsers) 91.9, browser 15.6 KiB gzip.
  - Own API time, local workerd + D1 with 99 conversations × 5 turns, provider mocked, 20 requests per route (tests/integration/resilience.test.ts): p95 2–6 ms for /me, /settings, /usage, /models, /conversations, search, one conversation, /memories and POST /conversations.
  - Staging, measured 2026-11-06 ~01:00 Asia/Dhaka from the owner's Chrome (Cloudflare colo DAC), 20 sequential requests per route, INCLUDING network, Access and D1 round trips (so an upper bound for the N03 figure that excludes them): p50/p95 ms — /me 115/153, /settings 217/242, /usage 312/352, /models 114/165, /conversations 214/244, /conversations/:id 215/247, /memories 216/225; one cold /models outlier 1,025 ms (registry fetch; cold starts are excluded by N03). All p95 < 500 ms.
  - Timers: the 30 s idle and 90 s overall provider deadlines stay covered by tests/unit/provider-stream.test.ts ("times out when the stream goes idle", "enforces the overall deadline even while chunks keep arriving"); a provider timeout reaches the UI as a failed turn with an explicit retry (tests/e2e/resilience.spec.ts).
  - Finding fixed: the waiting state appeared only after the server's accepted event (a cold model list can take several seconds), so the screen could look idle past 2 s. ChatPage now shows the sent message with "উত্তর লেখা হচ্ছে…" immediately and swaps it for the real turn on accepted (or removes it on any refusal, keeping the draft); e2e holds the response >2.2 s and asserts the waiting line and Stop are visible.
  - Storage outage: finding fixed — a D1 failure while resolving a verified identity returned 401 AUTH_REQUIRED ("sign in again"); it now returns 503 STORAGE_UNAVAILABLE (retryable, still denied). Integration: with D1 down every route answers 503 STORAGE_UNAVAILABLE with no internal detail and no provider call, nothing written; an outage right after the provider call starts leaves the turn active and, once storage returns and the lease expires, stale recovery closes it as interrupted (LEASE_EXPIRED) with its attempt counted and no replay. E2E: a 503 at start-up shows a retryable alert (not a sign-in prompt) and recovers; a 503 on send keeps the draft.
  - Multi-device: covered by existing tests — six concurrent devices dispatch exactly once and six duplicates of one request_id resolve to one turn (turn-reservation.test.ts), concurrent rename/delete with one winner and stale-revision 409s (conversation-write.test.ts), and e2e rename conflict, remote revision change keeping the draft, and remote delete (history-sync.spec.ts).
  - Also: the members table header no longer wraps ("Today" was split on desktop).
  - Checks: npm run lint ✅; npm run typecheck ✅; npm run test:unit 206/206 ✅; npm run test:integration 422/422 ✅ (new resilience.test.ts, 4); npm run build:web + npm run check:bundle ✅; npm run test:e2e 265 passed, 3 project-skipped ✅ (new resilience.spec.ts, 4 per project); secret-scan clean.

## Phase 5 — Deployment & Release Readiness

### T24 — Prepare production configuration and release pipeline.

- Phase / priority / status: 5 / P0 / DONE
- Dependencies: T23
- PRD: R01,R03,R07; specifications: 04_TRD.md.
- Expected outcome: Least-privilege deploy secret binding, no-cost limits review, sanitized logging and manual deploy gate.
- Verification: Staging CI rehearsal; configuration/secret audit
- Definition of Done: No staging/prod binding confusion or publicly exposed alternative origin.
- Evidence / blockers: 2026-11-06 DONE. Guarded deploy run by the owner on Windows (Node 24.18.0) at 01:41 Asia/Dhaka after the path fix: git gate passed, build and bundle budget OK, no pending migrations (no confirmation asked), `Uploaded rar-ai`, `Current Version ID: dc8de267-3555-4480-be07-70e276aa6218`, and `safe-deploy: smoke OK — https://rar-ai.sunmark.workers.dev/api/v1/me without a session → HTTP 302 (Access)`. Owner decision recorded in 04_TRD.md "Deployment topology": the existing rar-ai Worker/D1/Access app is also the family's live environment for now; deploys stay manual from the owner's PC. Implemented: scripts/safe-deploy.mjs behind `npm run deploy:staging` (and `deploy:staging:check` dry run) — git clean/main/origin-main gate, vite build via node (no .cmd spawn), bundle budget, pending-migration listing with Time Travel bookmark and restore/export commands, typed "deploy" confirmation, migrations then deploy, and a no-session smoke check of /api/v1/me; local run proved the argument and dirty-tree refusals; bookmark and migration-list parsing checked against wrangler 4.156.0 output shapes. Configuration/secret audit: CI has `permissions: contents: read`, no `secrets.*`, mock-only providers, persist-credentials false; wrangler.staging.jsonc and wrangler.production.jsonc stay git-ignored, root-level *.sql exports now ignored; preview_urls false and workers.dev is the only hostname (no routes); Workers Logs carry only the T92-verified fields. Free-plan review with sources in 04_TRD.md: Workers 100k req/day and 10 ms CPU, D1 5M reads/100k writes per day, logs 0.5 GB/day from 2026-12-01 with no charge on Free, Zero Trust 50 users — family use stays far below all of them. First owner run on Windows (Node 24.18.0, 2026-11-06 01:36) stopped safely at step 2: bundle-budget.mjs built its path from URL.pathname ("/E:/…" → E:\E:\…\index.html ENOENT); nothing was applied or deployed. Fixed with fileURLToPath (no other script uses .pathname).

### T25 — Verify backup restoration and rollback.

- Phase / priority / status: 5 / P0 / DONE (2026-11-06)
- Dependencies: T24
- PRD: R04,R05,R06; specifications: 04_TRD.md.
- Expected outcome: Encrypted backup restored to separate DB; old Worker compatible with schema; incident instructions.
- Verification: Manual restore drill plus record/text count comparison
- Definition of Done: Evidence of restored Unicode fidelity and successful rollback; production untouched by drill.
- Evidence / blockers: 2026-11-06 (Asia/Dhaka) automated part. Implemented: scripts/lib/backup-crypto.mjs (RARB1: AES-256-GCM, scrypt N=2^17, hidden passphrase prompt), scripts/backup-crypt.mjs (`npm run backup:crypt -- encrypt|decrypt`), scripts/lib/restore-drill.mjs (content-free fingerprints with per-table SHA-256 over quote() literals, D1-safe import SQL), scripts/restore-drill.mjs (`npm run backup:drill`, read-only on live, plain copies deleted, numbers-only report), scripts/to-d1-import.mjs (`npm run backup:to-d1`), docs/RUNBOOK.md (backup layers, monthly drill, code rollback table, Time Travel and encrypted-backup restore, incident playbook with UI labels checked against web/src/locales/en.ts), 04_TRD.md "Backup, restore and rollback (T25)". Rehearsal on synthetic data in the container (wrangler 4.156.0, Node 22.23.4): local D1 with all 11 migrations, 2 people, 6 conversations, 31 turns (Bengali conjuncts, ZWJ/ZWNJ, emoji ZWJ sequences, flags, quotes, newlines, tabs, Markdown tables), a 30,000-character Bengali attachment, a 12,000 + 32,000-character Bengali turn (117,530 bytes) and a 31,992-character emoji attachment (111,972 bytes), memories, usage buckets, a BLOB provider key; `npm run backup:drill -- --config wrangler.jsonc --source-local --drill-local <dir> --out <dir>` → exported 353,353 bytes, encrypted file decrypted from disk with equal SHA-256, local SQLite restore 14 tables / 60 rows / 117,551 text characters / 62 Bengali cells, FK violations 0, MATCHES live; separate local D1 restore through the split import SQL (88 statements, 2 long rows split, longest 80,384 bytes) MATCHES both; migrations 11 = repository; only the .enc file and the report left in the folder. Finding: importing the raw export of the same data into a fresh local D1 fails with "statement too long: SQLITE_TOOBIG" (D1's 100 KB statement limit, official limits page read 2026-11-06), so restores into D1 must use the split import SQL — now the documented path. Guards checked: short passphrase, --out inside the repository and a missing config are refused before anything runs; a wrong passphrase gives "wrong passphrase or damaged backup file". Rollback compatibility: migrations/ unchanged since 3aa2b39 (T90); the previous live version's code (436faa7, T92) checked out in a separate worktree passed its full integration suite against the current migrations (27 files, 418 tests). Checks: `npm run lint` ✅; `npm run typecheck` ✅; `npm run test:unit` 217/217 ✅ (new tests/unit/restore-drill.test.ts, 11: encryption round trip, fresh salt/IV, wrong passphrase/tamper/foreign file/short passphrase refused, children-before-parents restore with no FK violations, identical fingerprints for two restores, a same-length swapped Bengali letter caught by the content hash, mojibake/truncation/lost row/changed blob/dropped index caught, batched remote queries equal to the local fingerprint, exact Unicode after restore, split import under the limit with CHECKs and FKs on rebuilding byte-identical rows, small rows unchanged; a mutation removing the chars adjustment makes the CHECK fail); `npm run secret-scan` clean. Live drill by the owner, 2026-11-06 ~16:25 Asia/Dhaka, Windows PowerShell in E:\GitHub\RAR-AI on commit 883c6cd (wrangler 4.156.0): `npx.cmd wrangler d1 create rar-ai-restore-drill --config wrangler.staging.jsonc`, then `npm.cmd run backup:drill -- --out E:\rar-ai-backups\2026-11-06 --drill-db rar-ai-restore-drill` → attempt 1: exported 55,785 bytes from live D1 rar-ai-staging (read-only); encrypted → rar-ai-backup-2026-11-06.sql.enc (55,834 bytes), decrypted copy matches; local restore 14 tables, 136 rows, 14,215 text characters, 19 Bengali cells, FK violations 0, MATCHES live; separate D1 rar-ai-restore-drill restored through the import SQL (159 statements, 0 long rows split, longest 9,720 bytes) MATCHES; migrations 11 applied (last 0011_account_quota.sql) = repository 11; rollback point: previous version 44ee3e96-0c13-4597-8af9-0ca929a76f7f (deployed 2026-11-05T18:30:06Z, after 0011 was applied on staging, so it runs on the live schema); `OK — backup restored with identical counts and text (46s)`; report E:\rar-ai-backups\2026-11-06\restore-drill-report.json (numbers only, kept on the owner's PC). Then `npx.cmd wrangler d1 delete rar-ai-restore-drill --config wrangler.staging.jsonc` → "Deleted 'rar-ai-restore-drill' successfully". Production untouched: the drill only exported and ran SELECTs on the live database; no live rollback or restore was executed. Rollback evidence = previous live version identified with its rollback command, plus the previous version's code (436faa7) passing its 418 integration tests on the identical current migrations; a live `wrangler rollback` stays an incident-only action (RUNBOOK §3). Encrypted backup and passphrase kept apart by the owner.

### Owner-requested change 2026-10-31 — chat-style UI refresh and provider diagnostics (not a numbered task)

- Request: the owner found the deployed UI cluttered ("ChatGPT-এর মতো করে দিন", colours kept) and Gemini 3.8 Flash failed on staging with "The AI provider returned an error".
- Done: 03_UI_Spec "Chat-style refresh" (sans headings, quiet sidebar rows with icons, centred greeting on a new chat, rounded composer with borderless model picker, status line under the card, icon-only answer actions, row-style overflow menus, pill buttons; tokens radius.composer 24px and radius.pill 999px; Tiro Bangla removed). Safe generation-log diagnostics: provider, upstream HTTP status and enum reason, never message text (04_TRD Logs note).
- Evidence 2026-10-31: `npm run lint` pass; `npm run typecheck` pass; `npm run test:unit` 186 passed (adds a diagnostics test: 400 INVALID_ARGUMENT kept, message and key text dropped, non-enum reason dropped, SAFETY finish reason kept); `npm run test:integration` 330 passed; `npx playwright test` 209 passed, 3 project-skipped (axe light/dark at 360px and 1440px, keyboard, 320px reflow, production CSP); `npm run secret-scan` clean. Light/dark screenshots at 360px and 1440px were reviewed. One finding was fixed during the work: the AttachMenu covered the text area (axe target-size), so it now opens above the composer card.
- Follow-up 2026-11-01: on staging Gemini 3.8 Flash answered on retry but slowly (first attempt PROVIDER_ERROR). Gemini 3+ requests now set `thinkingConfig.thinkingLevel: "low"` (unit + integration body tests updated). Owner's tail (00:11) showed the failed Gemini attempt as `PROVIDER_TIMEOUT` with no HTTP status, i.e. no answer within our 30 s idle / 90 s deadline while the model was thinking at the default medium level. The low thinking level addresses this. Timeout log lines now name which limit fired (`upstream_reason` IDLE_TIMEOUT, DEADLINE or HEADERS_TIMEOUT). The same tail showed a Send right after Stop refused with 409 REVISION_CONFLICT: the client ignored the revision returned by cancel. Fixed in ChatPage (revision taken from the cancel response). Checks: unit 187, integration 330, chat/history e2e 42 passed, lint/typecheck pass.

### T26 — Run final acceptance and optional real-provider smoke.

- Phase / priority / status: 5 / P0 / DONE (2026-11-06, owner acceptance recorded)
- Dependencies: T25
- PRD: R01,R02,R03,R04,R05,R06,R07,R08,R09; specifications: 04_TRD.md.
- Expected outcome: All PRD criteria, 20 language prompts total using available quota, actual host/device evidence.
- Verification: All planned npm checks; manually invoked provider smoke within quota
- Definition of Done: Owner acceptance recorded; failures remain BLOCKED, no automatic paid fallback.
- Evidence / blockers: Partial early observation 2026-10-31 (not the acceptance run): on staging the owner sent real messages from Windows and Android; the provider-data notice appeared first; `openrouter/free` streamed answers reported as actual models nvidia/nemotron-3-ultra-550b-a55b:free and poolside/laguna-s-2.1:free, including a Bengali reply; the conversation title came from the first prompt and appeared in History on the phone; theme/language settings and the usage line rendered. Formal acceptance remains TODO. Carried in from T82: owner checks of T79 Bangla dictation (Windows Chrome/Edge, Android Chrome), T80 real Bengali PDF/Word/Excel and a password-protected PDF, and one staged T81 image call through Gemini. Acceptance run 2026-11-06 16:35–17:05 Asia/Dhaka on staging (the family's live environment, Worker version dc8de267 deployed at T24; app code unchanged since, T25 added scripts and docs only), done by Claude through Claude in Chrome in the owner's signed-in Chrome at the owner's request ("apni nije sob test korun"), within the owner's free quota (OpenRouter 24 of 41, Gemini 1 of 20 local attempts; paid mode untouched). (1) 20 language prompts (10 Bangla, 5 English, 2 translation, 1 Banglish, 2 mixed/emoji) sent one after another through the real API from the page (same-origin, Access session) into conversation "T26 acceptance — ২০টি ভাষার প্রশ্ন", model openrouter/free: 17 completed on the first attempt, 3 ended PROVIDER_EMPTY (#5, #15, #20) and were stored as failed with the code (no invented answer, no hidden retry); the explicit UI Retry on #20 completed. First token median 5.7 s (2.3–14.3 s over 17), routed to 9 different :free models (actual model stored and shown per answer). Bengali text, conjuncts, Bangla digits, ৳, emoji and Markdown (one table, one code block with Copy) rendered correctly; no script/iframe in rendered answers. Answer-quality issues belong to the free models, not the app, and are disclosed: wrong list of the six seasons (#13), one line instead of two (#14), Bangla answer to an English question (#9), partial spelling fix (#2). (2) UI: Enter sends, Shift+Enter adds a new line; provider-data notice appears before the first send of each page load; waiting state "Writing an answer…" and Stop shown while generating; failed answers show the reason and one Retry. (3) Files (synthetic Bengali fixtures, extracted in the browser): .txt 150 / .md 111 / .csv 49 characters — equal to the trimmed, CRLF-normalised source; a fourth file at once is refused ("You can attach at most 3 files at a time."); answer "সুগন্ধি, কয়েল, মোট ৳১,২৫,০০০" correct. Word (.docx 158 characters), Excel (.xlsx 131) and a LibreOffice Bengali PDF (170; pypdf garbles this PDF's text layer but the app's pdf.js extraction gave correct facts) → price ৳১৮৫ and order deadline ১৫ নভেম্বর correct; the model missed that চট্টগ্রাম exceeded its target (model error). A password-protected PDF shows "Password-protected files cannot be opened." and disables Send. (4) Photo: chip "Ready · location data removed"; with Gemini 3.8 Flash the turn ended PROVIDER_TIMEOUT at the 90 s deadline with a clear message and Retry (Gemini image path not confirmed today); the same kind of screenshot through openrouter/free was read correctly by nvidia/nemotron-3.5-super-vl:free (Bengali digits ১৮৫) in 12 s; the sent message shows "Photo — not kept". (5) Search: title query ভাষার and Banglish somporke find the right conversations. (6) PWA: manifest name/short_name RAR-AI, display standalone, start_url /chat, icons 192/512/maskable-512 all 200, service worker active, secure context. Findings for follow-up (not blocking): the conversation does not scroll to the new waiting state after Send in a long chat; attachments in the composer are dropped when the page changes (the "Memory on" chip is a link and sits where the composer grows); the provider notice is per page load, not per device. Not possible for Claude and still owed by the owner: Bangla dictation by voice (Windows Chrome/Edge, Android Chrome), install on Windows and Android, a look at 360 px on the phone (the owner's Chrome window is maximised and could not be resized; the e2e mobile project runs every screen at 360×780), sign-out, and the owner's acceptance statement. Automated checks for the same app code: CI run 42192470865 on 883c6cd green (lint, typecheck, unit 217, integration 422, e2e 265 with 3 project-skipped, bundle budget, secret scan). Owner acceptance: the owner wrote "acceptance দিলাম" in chat on 2026-11-06 16:57 Asia/Dhaka after reading this run's results. The owner did not send evidence for the owner-only checks, so they are recorded as NOT VERIFIED, not as passed, and carried as open items: Bangla voice dictation (Windows Chrome/Edge, Android Chrome), PWA install on Windows and Android, a look at 360 px on the phone, sign-out clearing the private UI; also the Gemini image path (timed out today). No failure was found that blocks Chat; the three UX findings above are candidates for small follow-up tasks.

### T27 — Release only after explicit deployment authorization.

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T26
- PRD: R01,R07,R08; specifications: 04_TRD.md.
- Expected outcome: Authorized production deployment, post-release health/auth checks and rollback reference.
- Verification: Manual authorization record; production smoke without secret output
- Definition of Done: Healthy release and operator handoff, or rollback and BLOCKED status.
- Evidence / blockers: Not executed; implementation not started.

## Traceability and verification matrix

| Requirement | Story/flow | UI | API | Data | Tasks | Required test evidence |
|---|---|---|---|---|---|---|
| R01 | Private entry F01/F07 | AppShell | /me and all API middleware | owners | T04–T06,T16,T21 | Invalid identity, direct origin, session expiry, logout |
| R02 | Text chat F02/F03 | Composer, MessageList | /turns, /cancel | conversations,turns | T10–T12,T17,T26 | Unicode, streaming splits, completion/error/cancel |
| R03 | Free models F02/F03 | ModelPicker | /models, /turns | turns.requested_model | T09,T11,T21 | Paid-model injection, registry stale/price change |
| R04 | Organize F03/F04 | ConversationList | conversations CRUD | conversations,turns | T07,T08,T18 | Cursor, escaped search, rename/delete revisions |
| R05 | Continuity F03/F04 | GenerationStatus, conflict banner | thread and turn status | revisions,owners lease | T03,T10,T12,T18,T23 | Two-device CAS, stale recovery, lost response |
| R06 | Backup F05 | ImportPreview, SettingsForm | /export,/import | settings,conversations,turns | T13,T14,T19,T25 | Atomic invalid import, caps, round trip and restore |
| R07 | Install F02/F06 | ChatLayout, InstallHelp | static assets, /me | none additional | T05,T16,T20,T22 | Real install/deep links/offline and Access login |
| R08 | Recovery F02/F03/F06 | InlineAlert, GenerationStatus | /usage, /turns | usage_buckets,turns | T10–T12,T17,T23 | 429/402/timeouts, local cap, no hidden retry |
| R09 | Preferences F03/F05 | SettingsForm, MessageBubble | /settings | settings | T06,T15,T19,T22 | Theme/bn-en, hostile Markdown, keyboard/a11y |
| R28 | Voice F18 | MicButton, DictationStatus | none (browser speech only) | none | T76,T79,T82 | Unsupported/denied/no-speech states, never auto-send, no audio to Worker |
| R29 | Documents F19 | AttachMenu, AttachmentChip | /turns attachments[], /export, /import | turn_attachments | T76,T80,T82 | Per-format fixtures, hostile files, budget, atomic acceptance, v1/v2 import |
| R30 | Images F20 | ImageChip, ModelPicker filter | /models image_input, /turns | turn_attachments (metadata) | T76,T81,T82 | Free image capability verified or disabled, size/magic, nothing stored |
| R31 | Memory F21 | Memory page, MemoryIndicator, Save dialog | /memories, /settings | memories, settings.memory_enabled | T76–T78,T82 | Caps race, conflicts, toggle, no automatic writes, export/import |
| R32 | Paid fallback F22/F23 | Admin panel, PaidConfirmDialog, paid labels | /admin/provider-keys, /admin/paid-policy, /turns | provider_keys, paid_policy, paid_usage_buckets, paid_confirmations, turns billing | T83–T87 | Mode off never paid, free first, no overspend race, no key leakage, token replay rejected |
| R33 | Members F24/F25 | Members page, member shell, blocked page | Access policy, /admin/members, all routes scoped | owners→users rebuild | T88,T89,T91,T92 | Uninvited/forged blocked, cross-person 404 matrix, migration keeps data |
| R34 | Quota sharing F24/F25 | PoolSummary, member usage line | /turns acceptance, account settings | account_usage_buckets, usage_buckets, account_settings | T88,T90,T92 | Concurrent multi-user caps, owner reserve, per-user lease |

## Documentation review record

Reviewed proposed baseline for requirement-flow-component-contract-entity-task-test links. All Chat requirements mapped above; the Agent matrix below maps R10–R18. No application source, migrations, dependencies, model requests or deployments were created. Exact package versions, real Access topology/eligibility, D1 import transaction limits, and provider contract behavior remain openly gated in T00. Documents are suitable for architecture review; implementation readiness is conditional on those checks and separate authorization. No production-readiness claim is made.

Local documentation checks performed for this baseline: file presence, nonempty documents, relative Markdown links, all R01–R27 coverage and dependency references/order. These structural checks do not substitute for runtime, security, UI or provider testing. GitHub publication evidence belongs in the completion report, not invented task completion states.

## Change log

2026-12-21 · UI02 Apple-style motion polish ([03_UI_Spec.md](03_UI_Spec.md#ui02--apple-style-motion-polish-owner-request-2026-12-21)) is an owner-requested enhancement outside the numbered roadmap: screen-change fade, mouse-wheel glide on the page scroller, dialog, drawer, press and hover motion, all off under reduced motion. Adds tokens motion.emphasized, motion.ease and shadow.raised. No API, schema, provider or route change. Verification recorded in the PR; this leaves the 155-task baseline unchanged.

2026-12-14 · [UI01 workspace](UI01_PROJECT_STATE.md) is an owner-requested enhancement outside the numbered roadmap. The bilingual shell, chat starters, local navigation, responsive settings and route splitting are implemented on `ai/UI01-workspace`. See the checkpoint for test evidence and remaining acceptance. This leaves the 155-task baseline unchanged.

2026-10-30: Proposed planning baseline; assumptions A1–A4 recorded; implementation statuses TODO. Future entries must name changed decisions, affected specs and executed verification.


## Milestone B — Personal Agent execution

Confirmed scope update2026-10-30: owner requested “RAR AI app — Chat + Personal Agent”. Architecture update/upload authorized; application implementation/deployment remains separate. Windows companion first is an explicit platform assumption; Android PWA controls and monitors work, native Android execution remains Milestone C and is not quietly scheduled here.

T28–T52 extend shared Chat foundation. All statuses TODO; none are completed merely by this document. Phase numbers below follow the same0–5 implementation sequence. Optional recipe gate T37 is complete only when a proven sandbox exists OR the capability is visibly disabled and negative tests prove no shell fallback. Disabling an optional tool must not mark its unsupported task successful.

### Agent Phase 0

#### T28 — Verify Agent scope and executor environment

- Phase / priority / status: 0 / P0 / DONE
- Dependencies: T00,T23
- PRD: R10,R11,R12,R16,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Windows version, companion packaging/runtime/SQLite/credential store, browser egress and optional sandbox feasibility; exact versions updated in TRD.
- Verification: Manual official/runtime compatibility review
- Definition of Done: Owner assumptions reviewed; capability gates explicit; no guessed package pins.
- Evidence / blockers: 2026-11-06: research recorded in 04_TRD.md "T28 executor environment gate" (Node 24 user mode, node:sqlite journal, @napi-rs/keyring 2.1.2 candidate, read-excel-file 9.3.12 verified in Node on Bengali fixtures incl. null for formulas without cached values, Windows Sandbox edition limit). New operator probe scripts/companion-probe.mjs (`npm run probe:companion`; refuses non-Windows; logic smoke-run in the container with the platform guard bypassed: node:sqlite ok, junction/symlink seen as symlinks, cleanup ok). 2026-11-06 23:53 Asia/Dhaka DONE: the owner ran `git pull` (to 500884c), `npm.cmd ci`, `npm.cmd run probe:companion`, `npm.cmd install --no-save @napi-rs/keyring@2.1.2` and `npm.cmd run probe:companion -- --keyring` in a non-elevated PowerShell on the Windows PC; result: Windows 11 Pro 10.0.26200 x64, not elevated, Node v24.18.0, node:sqlite ok (SQLite 3.53.1, Bengali), egress 302, Credential Manager round trip/delete true, Windows Sandbox absent, junction/file symlink created unprivileged and seen as symlinks, ADS hidden from readdir, CON.txt and trailing-dot names accepted by Windows, case-insensitive, 315-char path ok, cleanup true. Recorded with the resulting guard rules in 04_TRD.md "T28 executor environment gate (VERIFIED)". Capability gates: keyring 2.1.2 accepted; recipes stay disabled (no Sandbox); packaging decided in T44. Documentation and owner-PC probe only; no companion code yet.

### Agent Phase 1

#### T29 — Implement Agent schema and repository primitives

- Phase / priority / status: 1 / P0 / DONE
- Dependencies: T28
- PRD: R11,R12,R14,R15,R16; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: devices/policies/pairing/tasks/steps/attempts/approvals/events/reports/model-calls; indexes and conditional-batch helpers.
- Verification: npm run test:integration -- agent-schema
- Definition of Done: Constraints, capped admission, cross-owner references and batch rollback tested against D1 binding.
- Evidence / blockers: 2026-11-07 DONE. Migrations 0012_agent_devices.sql, 0013_agent_tasks.sql, 0014_agent_steps.sql, 0015_agent_events.sql (additive; 10 tables, 8 indexes); primitives worker/src/repositories/agent/{guard,devices,tasks}.ts (abortUnless/guardedBatch, capped device and pairing inserts, active-credential lookup, revoke CAS, task admission with event 1 and admissionBlocker, owner-scoped event append/list, single-use consumeApproval bound to plan/policy revision and device, callIdUnused for the Chat/Agent ID namespace); AGENT_LIMITS and tool IDs in shared/limits. `npm run test:integration -- agent-schema`: 19 passed (constraints, 3-device cap under 5 concurrent inserts, 3-pending-pairing cap with TTL, 10 waiting/50 stored admission, one occupied task per user, cross-owner FK and guard refusals, rollback on failed guard and on a constraint failure, approval race with 4 consumers → 1, member deletion cascading every Agent row, device delete blocked while referenced). Mutation checks (each reverted): removing the device cap, neutering the guard, making the occupied index non-unique and dropping the plan-revision match each failed the matching test. Full checks: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 217 passed; `npm run test:integration` 441 passed (29 files; members rebuild test now drops the Agent tables first and its copy-name check no longer matches the tool ID files.write_new); `npm run test:e2e` 265 passed, 3 skipped (local run used the container's preinstalled Chromium 1243 through an alias path because the pinned 1248 build is not installed here; CI installs the pinned build); `npm run secret-scan` clean. No route, deployment or migration on staging; staging migration happens with the first Agent deployment under its own authorization.

#### T30 — Implement pairing, machine credentials and revocation

- Phase / priority / status: 1 / P0 / DONE
- Dependencies: T29
- PRD: R11; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Expiring start/confirm/exchange, hashed tokens, OS credential store, one-time issuance and deny revoked credentials.
- Verification: npm run test:integration -- device-pairing
- Definition of Done: Wrong secret, expiry, replay, other-device and revoke races rejected; no plaintext credential fallback.
- Evidence / blockers: 2026-11-07 DONE. Worker: worker/src/api/machine.ts (machine routes before Access handling, browser-origin refusal), worker/src/api/pairing.ts (start, exchange, heartbeat; owner GET/confirm/reject pairing, GET devices, DELETE device), worker/src/device-auth/index.ts (token-hash identity, active device and user required), worker/src/repositories/agent/pairing.ts (confirm with slot check, one-time guarded exchange creating device + empty policy, heartbeat, revocation that ends unfinished tasks with events), log template /:handle, error codes DEVICE_REVOKED, DEVICE_LIMIT, PAIRING_PENDING, POLICY_CHANGED (en/bn messages). Shared: contracts/devices.ts, validation/devices.ts (manifest v1, handle/code formats, canonical JSON), crypto/index.ts. Companion: companion/src/pairing.ts and credentials.ts (Windows Credential Manager via @napi-rs/keyring 2.1.2 loaded lazily; no plaintext fallback), tsconfig.companion.json in `npm run typecheck`. `npm run test:integration -- device-pairing`: 12 passed — the companion code runs unchanged against handleRequest: happy path with only hashes in D1 and nothing secret in logs; wrong secret, other pairing's secret, changed manifest, replay → refused; 5 concurrent exchanges → 1 token; 5-minute expiry for confirm and exchange; name/code mismatch and rejection; owner-only and Access-required owner routes, device token not accepted there; 3 pending / 3 devices caps; browser Origin/Sec-Fetch refusal and size/shape limits; missing/malformed/unknown/JWT credentials denied; heartbeat manifest change refused; revocation race (two DELETEs → one wins), token refused afterwards and removed by the companion, waiting task cancelled and running task failed with reconciliation_required, other device unaffected; suspended user's device refused. `tests/unit/device-pairing.test.ts`: 8 passed (validators, origin rule, credential store round trip, fail-closed without binding or off Windows, write verification, no file path in the module). Mutation checks (each reverted): removing the secret check, the heartbeat manifest check, the user-status check, the exchange state guard and the Origin refusal each failed the matching test. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 225 passed; `npm run test:integration` 453 passed (30 files); `npm run test:e2e` 265 passed, 3 skipped (container Chromium 1243 via alias path); `npm run check:bundle` OK; `npm run secret-scan` clean. Not done here (recorded in 04_TRD.md "T30 implementation"): Access bypass for the machine paths, the edge per-IP pairing limit and staging migrations — all before the first Agent deployment; real Credential Manager use on the owner's PC comes with the companion package (T44).

### Agent Phase 2

#### T31 — Implement local/server policy intersection and scoped approvals

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T30
- PRD: R12; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Typed tool registry, local ceiling, provider/data scope, exact action hashing,10min grants and30s permits.
- Verification: npm run test:unit -- agent-policy; npm run test:integration -- approvals
- Definition of Done: Policy changes invalidate grants; models/tool output cannot approve or widen access; duplicates consume once.
- Evidence / blockers: 2026-11-07 DONE. shared/agent/tools.ts (typed registry v1 with strict argument validators) and shared/agent/policy.ts (policy v1, local ceiling, task scope, evaluateAction, actionHash); worker/src/api/agentPolicy.ts and worker/src/repositories/agent/policies.ts (policy GET/PATCH, manifest review, owner approvals, 30 s step permits); migration 0016_device_pending_manifest.sql; heartbeat keeps a changed manifest pending; consumeApproval now binds to the device's current policy revision; error codes APPROVAL_REQUIRED, STALE_FENCE, OUTCOME_UNKNOWN, BUDGET_EXHAUSTED, UNSUPPORTED_TOOL (en/bn). `npm run test:unit -- agent-policy`: 18 passed (path escapes from the T28 probe, URL rules, extra fields such as an "approved" flag refused, policy parsing, ceiling and narrowing, scope snapshot, decision matrix, hash changes with every bound field). `npm run test:integration -- approvals`: 8 passed (policy narrowing and revision CAS, member refused; pending manifest review and narrowing; approval bound to plan, policy and exact hash, repeat returns the same grant, device token and members cannot approve, no device approval route; standing permit 30 s with attempt count, resend idempotent, second attempt refused; approval required and 4 concurrent permits consume it once; a policy edit invalidates grants and hashes; ceiling/scope denials; fence, lease, local stop, reconciliation, tool and time budgets, permit cut to remaining active time, other device refused). Mutation checks (each reverted): treating every action as standing, removing the ceiling check, removing the hash recomputation and dropping the policy-revision match in consumeApproval each failed the matching test. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 243 passed; `npm run test:integration` 461 passed (31 files); `npm run test:e2e` 265 passed, 3 skipped (container Chromium 1243 alias); `npm run check:bundle` OK; `npm run secret-scan` clean. Plan steps and claims are seeded in tests; their APIs are T33/T34. Staging migration 0016 goes with the first Agent deployment.

#### T32 — Implement verified provider registry and optional adapters

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T28,T09
- PRD: R03,R16; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: OpenRouter baseline plus optional Gemini/Groq configured only after account/free/model/capability checks; normalized proposals and bounded routing.
- Verification: npm run test:unit -- provider-adapters
- Definition of Done: Paid IDs/features denied; unavailable provider disabled; data-sharing changes paused; no quota bypass.
- Evidence / blockers: 2026-11-07 DONE. worker/src/services/providers/agentRegistry.ts (AGENT_MODEL_POLICY / AGENT_DATA_POLICY parsing, agentRegistry with free-now + 7-day verification + reviewed data policy, agentCallGate, routeAgentCall), shared/agent/proposal.ts (normalized final/plan proposals), task scope data_policy_versions, task creation gated on the Agent registry, GET /models `modes`, env vars empty by default in wrangler.jsonc and the staging example. `npm run test:unit -- provider-adapters`: 10 passed (paid IDs, free router, unknown providers, impossible dates and duplicates dropped; stale registry, missing key or free-list entry fail closed; 7-day expiry boundary and future dates; missing data policy; pause on provider out of scope, model gone, data-policy change; one in-scope alternate only after a definitive failure without tools, never after unknown/partial or a tool run; bodies without tools, plugins, fallback arrays, search or response formats; proposal acceptance and 15 refusal shapes). task-state integration extended: the free router, an unverified model and a paid-shaped model are refused at task creation with MODEL_UNAVAILABLE. Mutation checks (each reverted): removing the 7-day expiry, ignoring the data-policy version, allowing the router/paid IDs and skipping the registry gate at task creation each failed the matching test. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 253 passed; `npm run test:integration` 473 passed (32 files; models test now expects modes); `npm run test:e2e` 265 passed, 3 skipped; `npm run check:bundle` OK; `npm run secret-scan` clean. No live provider call; Agent stays disabled until the operator lists verified models (first live plan check with the owner, after T34).

#### T33 — Implement durable task APIs, claim and lease fencing

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T29,T31
- PRD: R10,R11,R14,R17; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Idempotent task creation, queue pages, heartbeat/claim/renew, occupied owner slot, CAS cancel/resume.
- Verification: npm run test:integration -- task-state
- Definition of Done: Two executors cannot run same task; stale fence denied; no reassignment after side effects; offline status honest.
- Evidence / blockers: 2026-11-07 DONE. worker/src/api/tasks.ts (create, list, detail, events, cancel, resume, delete; device claim and renew) and worker/src/repositories/agent/lifecycle.ts (fenced claim, renew with server-side active time, lease expiry tick, cancel/resume/delete CAS, waiting-device wake-up on heartbeat); tasks admission accepts an initial waiting_device status; error code TASK_BUSY (en/bn). `npm run test:integration -- task-state`: 12 passed — idempotent create with derived title and scope snapshot, concurrent identical creates → 1 task, 6,000 Bengali characters accepted and 6,001 refused; stale policy, ungranted workspace/provider, unknown/other person's/revoked device, member and full queue refused; offline computer → waiting_device → queued on heartbeat; paging with bound cursor and status filter; three concurrent claims → one wins, claim_id replay, other computer never gets the task; one occupied task per user and local stop; renew only with the live fence, active time counted, pause at 15 minutes and no resume of a used-up budget; silent computer → needs_input with reconciliation, resume needs acknowledgement, re-claim gets fence 2 and the old fence is refused, task stays on its computer; cancel immediate vs cancelling with lease-expiry finalization flagged, delete only finished tasks; cancel/claim race with one winner; members and unknown IDs refused; connectivity online/stale/offline from the last heartbeat. Mutation checks (each reverted): claiming any device's task, renewing without any fence check, resuming without reconciliation and re-queuing on lease expiry each failed the matching test. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 243 passed; `npm run test:integration` 473 passed (32 files); `npm run test:e2e` 265 passed, 3 skipped (container Chromium 1243 alias); `npm run check:bundle` OK; `npm run secret-scan` clean. No UI and no deployment in this task.

#### T34 — Implement task model broker and plan persistence

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T32,T33,T12
- PRD: R10,R14,R16; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Shared Chat/Agent model lock/provider quotas, call idempotency,8call budget and strict12step plan schema.
- Verification: npm run test:integration -- task-model
- Definition of Done: Chat/Agent race consumes one model lease; lost response never auto-replays; invalid plan executes nothing.
- Evidence / blockers: 2026-11-07 DONE. worker/src/api/agentModel.ts (model broker and plan commit), worker/src/repositories/agent/modelCalls.ts (shared-lease reservation with free quota and 8-call budget, dispatching, finalize, stale-call recovery, plan commit), shared/agent/plan.ts (plan schema v1 and check registry), worker/src/services/agentPrompt.ts (server system message), machine routes /device/tasks/:id/model and /plan, MachineContext with env/registry/upstream, error code MODEL_PLAN_INVALID (en/bn). Fix in worker/src/repositories/turns.ts: Chat acceptance refuses a request_id already used by an Agent call (lease claim and lease-held predicate). `npm run test:integration -- task-model`: 9 passed — reservation before the call with server prompt first, companion text after, no tools, buckets and budget counted once, lease released; repeated call_id answered from storage without a provider call, changed body refused; lost response (reserved+dispatching, Worker died) → OUTCOME_UNKNOWN before and after lease expiry, no provider call; Chat holding the lease → Agent BUSY with nothing spent, Agent holding it → Chat BUSY, the Agent call ID refused as a Chat request ID; 8-call budget, stale fence, other model, companion system message, withdrawn Agent verification, changed data policy, free quota and another device's token all refused before any provider call; provider 429 → failed, partial stream → unknown, both counted, lease released; plan commit from the stored call with exact hashes and default checks, single use, permit through T31, no replacement while a step is in flight; prose answer, out-of-scope plan, wrong check type and a final answer store no steps; other run/unknown call/stale revision refused. `tests/unit/agent-plan.test.ts`: 3 passed. Mutation checks (each reverted): removing the 8-call guard, skipping the plan scope decision, disabling idempotent replay and dropping the Chat/Agent ID check each failed the matching test. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 256 passed; `npm run test:integration` 482 passed (33 files); `npm run test:e2e` 265 passed, 3 skipped; `npm run check:bundle` OK; `npm run secret-scan` clean. Provider mocked; no real key or quota used.

#### T35 — Implement confined filesystem tools and local journal

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T31,T33
- PRD: R13,R14; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: list/read/write_new, native filesystem confinement, exclusive creation, deterministic artifacts and hash verification.
- Verification: npm run test:integration -- companion-files
- Definition of Done: Windows junction/traversal/ADS/TOCTOU cases blocked; crash-write-reconcile does not overwrite or duplicate.
- Evidence / blockers: 2026-11-07 DONE. companion/src/fsguard.ts, companion/src/journal.ts (node:sqlite), companion/src/tools/files.ts (list, read_text, write_new, runFileStep, reconcileWrite). Verification command adapted: the companion is Node code, so its tests run with the unit (Node) runner — `npx vitest run --config vitest.unit.config.ts tests/unit/companion-files.test.ts`: 13 passed — escape shapes refused before disk access (traversal, absolute, drive, UNC/backslash, ADS, CON.txt, nul, trailing dot, > 260 chars); directory and file links (junction stand-ins) refused and hidden, a linked root refused; credential/system names refused and hidden; a file swapped for a link right before open and a root replaced by a link both detected; listing capped at 200 with sizes; Bengali UTF-8 read with hash, binary and > 256 KiB refused; write_new creates exactly the approved content, an identical resend reconciles, a different file is a conflict and untouched, tampered content never written, no temp files left; folder swapped for a link between temp write and publish → nothing written outside; journal resend after lost acknowledgement returns the stored receipt without disk access, reuse of an attempt for another action refused; crash after intent → not_done without writing, crash after publish → done without a duplicate, crash between temp write and publish → no file, conflicting file stays unknown; step for another workspace refused, refused read reported unknown. Mutation checks (each reverted): following links, allowing credential names, overwriting an existing file and re-executing after a crash each failed the matching tests. Full: `npm run lint` clean; `npm run typecheck` clean (includes tsconfig.companion.json); `npm run test:unit` 269 passed; `npm run test:integration` 482 passed; `npm run secret-scan` clean. Windows-specific behaviour (junctions, NTFS hard links, case-insensitive paths) is re-checked on the owner's PC in the T44 setup drill.

#### T36 — Implement public web research tool

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T28,T31
- PRD: R13; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Isolated Chromium profile, explicit domains, URL/read limits, redirect/DNS/subresource private-network blocking and source receipts.
- Verification: npm run test:integration -- companion-web
- Definition of Done: Local/private/metadata access and prompt injection cannot escape; no personal cookies/forms or hidden downloads.
- Evidence / blockers: 2026-11-07 DONE. companion/src/tools/web.ts (public-address check, pinned lookup, HTTPS transport, redirect/size/type limits, HTML-to-text, per-task page budget, source receipt). Browser engine not used (T28 gate decision; recorded in 04_TRD.md "T36 implementation"). Verification command adapted to the Node runner: `npx vitest run --config vitest.unit.config.ts tests/unit/companion-web.test.ts`: 8 passed — 4 public and 27 non-public/invalid addresses classified correctly; the pinned lookup returns only the checked address; an allowed page read as text with receipt, script/style/comment/image never fetched or shown, exactly one request to the checked address; other origins, http, credentials, IP literals and localhost refused; private, metadata, mixed public+private, mapped and ULA DNS answers refused; redirect to a private host, another origin or http refused, redirect loop stopped at 3, same-origin redirect followed; PDF, attachment, HTTP 500, > 1 MiB (streamed and declared) refused; sixth page refused; injected instructions returned as text only. Mutation checks (each reverted): checking only the first DNS answer, skipping the origin check and removing the content-type gate each failed the matching test (removing the IPv6 link-local rule alone is still caught by the global-unicast allowlist). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 277 passed. A live read on the owner's PC happens with the companion setup (T44).

#### T37 — Resolve optional trusted recipe execution gate

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T28,T31
- PRD: R13; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Either verified resource/network/credential-isolated recipe runner or visibly disabled capability with CAPABILITY_UNAVAILABLE.
- Verification: npm run test:integration -- recipe-isolation
- Definition of Done: No arbitrary shell strings/model-generated code; disabled tool cannot execute; isolation evidence before enablement.
- Evidence / blockers: 2026-11-07 DONE — gate resolved as "disabled": no verified isolation runner (owner PC has no Windows Sandbox, T28; a sandbox's presence alone is not isolation evidence). companion/src/tools/recipe.ts (always disabled, CAPABILITY_UNAVAILABLE, no process/shell/eval path), companion/src/manifest.ts (manifest v1 builder, never offers project.run_recipe, schema hashes per tool). Verification command adapted to the Node runner: `npx vitest run --config vitest.unit.config.ts tests/unit/companion-recipe.test.ts`: 5 passed — disabled with or without a sandbox, run refused with CAPABILITY_UNAVAILABLE, no process/shell/eval code in the module, manifest lists files tools (web only when enabled) and never the recipe tool, no local root path in the manifest, distinct stable schema hashes, server decision for a recipe step = unsupported_tool. Mutation check (reverted): offering the recipe tool in the manifest failed the matching test. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 282 passed; `npm run secret-scan` clean.

#### T38 — Implement bounded companion task loop

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T34,T35,T36,T37
- PRD: R10,R12,R13,R14; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Plan->policy->permit->journal->execute->receipt->verification sequence, local emergency stop and strict budgets.
- Verification: npm run test:integration -- companion-loop
- Definition of Done: Eight-call/twelve-attempt/15minute caps enforced; no action without active permit and local grant.
- Evidence / blockers: 2026-11-07 DONE — companion/src/loop.ts (bounded loop, no Node import), companion/src/api.ts (device client, redirects refused), companion/src/runner.ts (Node executor: files/web through the journal, recipe disabled), shared/agent/receipts.ts (receipt schema v1), shared/agent/plan.ts (evaluateChecks, textMatches), worker/src/api/agentSteps.ts + worker/src/repositories/agent/steps.ts (POST /device/tasks/:id/steps/:step/result), authorize answers FORBIDDEN for an owner-rejected action, parseModelProposal async with write content bound by hash (TRD "T38 implementation"). `npm run test:integration -- companion-loop`: 18 passed (real Worker + local D1, mocked provider, fake executor) — exact request order claim→model→plan→(authorize→result)×2→model; results fed back as marked data; receipts hold no file text; approval wait runs nothing until approved, then exactly the approved content; turned-down step never runs; local stop before a permit (no authorize request) and after a permit (attempt closed failed LOCAL_STOP, nothing runs); local ceiling, hash mismatch and content mismatch refused before any permit; 8 model calls (no 9th upstream request; server refuses a 9th), 12 tool attempts (no 13th permit; server refuses a 13th), 15 minutes → paused_budget with nothing started, 256 KiB evidence budget; owner cancel during an approval wait stops before any action; an unknown outcome → needs_input + reconciliation_required and no further permit; result contract (exact-action receipts only, no content keys, identical resend acknowledged after the lease, different receipt → IDEMPOTENCY_CONFLICT, wrong fence/attempt → NOT_FOUND, expired lease → STALE_FENCE, write hash/size bound). `npx vitest run --config vitest.unit.config.ts tests/unit/companion-loop.test.ts`: 11 passed (real temp folders, node:sqlite journal, T35/T36 tools; every real receipt passes the shared schema; conflicting file never overwritten → unknown; expired permit runs nothing; crash after/before publish reconciles done/not_done without a second write; web off unless enabled; interrupted web read not repeated; local grant and message trimming). Mutation checks (each reverted): 11 of 12 caught (receipt validation, hash check, local ceiling, stop after permit, both local caps, unknown → needs_input, idempotency conflict, write hash binding, permit expiry, web enable); the lease condition inside the guarded batch survived because the route checks the lease first (layered defense). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 293 passed; `npm run test:integration` 500 passed. Open for later tasks: finalize/report (T40), reconnect and reconciliation (T39), owner approval card showing write content (T41).

#### T39 — Implement reconnect, unknown-outcome reconciliation and cancellation

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T38
- PRD: R14,R17; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Crash-boundary recovery, duplicate receipt ack, stopped process/browser handling and no unsafe replay.
- Verification: npm run test:integration -- agent-recovery
- Definition of Done: Kill at intent/write/receipt/ack points; exact artifacts reconcile and ambiguous effects require input.
- Evidence / blockers: 2026-11-07 DONE — companion/src/recovery.ts (restart recovery, Node-free), companion/src/runner.ts (nodeRecoverySource, closedOutcome, loop acknowledgement), companion/src/journal.ts + journal-types.ts (action_json, acknowledged_at, in-place upgrade), worker/src/api/agentSteps.ts (tick before an expired-lease result; late reconciliation evidence; owner-closed attempts refused), worker/src/repositories/agent/steps.ts (commitReconciliation, automatic clear when no attempt stays open), worker/src/repositories/agent/lifecycle.ts (acknowledged resume closes open attempts as unknown, OWNER_CHECKED); TRD "T39 implementation", 05_Schema.md journal columns. `npm run test:integration -- agent-recovery`: 12 passed (real Worker + local D1, mocked provider) — process killed after the permit (not started), after intent (not done), after publishing (exact file reconciles, written once, file_created passed), after the journal finished (stored receipt sent), after the result with the acknowledgement lost (identical resend replayed, nothing changed); quick restart inside the lease records normally; network failure keeps the attempt; a different file at the path stays unknown and resume needs the acknowledgement; after the owner checked, late evidence is refused and the attempt stays unknown; evidence after a newer claim refused without change; cancel while a step is in flight ends cancelled after the lease, evidence closes it, never claimed again; cancel seen at the next renew starts nothing more. `npx vitest run --config vitest.unit.config.ts tests/unit/agent-recovery.test.ts`: 11 passed (real node:sqlite journal and folders; HookAbort crashes after intent, after the temp write, after publishing; conflict never overwritten; finished write resent, lost read failed; journal upgrade keeps rows; acknowledgement on record/refusal, kept on network error, stop on revoked device). The T38 contract test for an expired lease now expects reconciliation evidence (201, reconciled) instead of STALE_FENCE — the intended T39 change. Mutation checks (each reverted): 12 caught (tick before result, owner-closed refusal, automatic clear only without open attempts, acknowledged resume closing attempts, loop acknowledgement, result_lost, not_started outcome, refusal acknowledgement, unacknowledged filter, …); 2 survived as layered defenses (the route's reconciliation-flag and fence conditions are repeated in the guarded batch, and an open attempt with a newer fence is unreachable because only an acknowledged resume leads to a new claim). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 304 passed; `npm run test:integration` 512 passed; `npm run secret-scan` clean. Open: cancel acknowledgement and report (T40), owner reconciliation UI (T41), service wiring of recovery at companion start (T44).

#### T40 — Implement evidence-based reports and events

- Phase / priority / status: 2 / P0 / DONE
- Dependencies: T39
- PRD: R15; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Structured checks, safe event seq/caps, deterministic report fallback, cloud JSON download and local-artifact references.
- Verification: npm run test:integration -- agent-report
- Definition of Done: Failed/unknown checks cannot become completed; report budget/schema and export secret exclusions verified.
- Evidence / blockers: 2026-11-07 DONE — shared/agent/report.ts (report v1 builder, pure), worker/src/repositories/agent/reports.ts (finalizeTask guarded batch, ensureReport), worker/src/api/agentReports.ts (POST /device/tasks/:id/finalize, GET /tasks/:id/report, GET /tasks/:id/export-report), GET /tasks/:id report summary, companion loop finalize (final_answer, cancel acknowledgement, local budget stop, local refusal, invalid plan), receipts capped at 192 KiB to keep a 64 KiB report reserve, normalized web URL ≤ 2,048 characters (TRD "T40 implementation", 05_Schema.md task_reports). `npm run test:integration -- agent-report`: 13 passed (real Worker + local D1, mocked provider, fake executor) — completed with files/sources/checks/evidence IDs/numbers equal to persisted rows and timeline ending task.completed; a failed check never completes whatever the model says (failed, or partial with other progress); failed and never-run steps are errors; an answer with no step is partial; an unknown effect gives unknown even after the owner checked; deterministic summary without model text; cancelled-while-queued and unacknowledged-cancel tasks still get their report; finalize refuses malformed bodies, stale fence, stale revision and a missing step result, ignores a summary on a non-final ending, and a repeat after success is replayed; no report before the task is final; receipts at their cap leave room (evidence = receipts + report ≤ 256 KiB); a task at every budget has a gap-free event sequence below 500; the download is the versioned report only (no token, credential hash, key, email, Access subject, file text). `npx vitest run --config vitest.unit.config.ts tests/unit/agent-report.test.ts`: 6 passed (current vs superseded plans, check from stored receipt, open/unknown attempts, early stop, summary label/fallback and the 64 KiB reserve with 12 maximal sources, normalized URL bound). T38/T39 tests updated for finalize (request order ends renew → finalize; budget stops end failed/partial; cancel during an approval wait ends cancelled; evidence-budget stop at the 4th large receipt). Mutation checks (each reverted): 17 caught (early stop, unknown effects, all-checks-passed, NOT_RUN, summary trimming, superseded steps, OUTCOME_UNKNOWN, REVISION_CONFLICT, summary only on final_answer, URL bound, receipt reserve, finalize on budget stop, …); 1 survived as a layered defense (the no-report-yet guard repeats the running/cancelling status condition). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 310 passed; `npm run test:integration` 525 passed; `npm run secret-scan` clean. Open: report and evidence UI (T41).

### Agent Phase 3

#### T41 — Implement Agent task composer/list/detail UI

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T33,T40,T16
- PRD: R10,R14,R15,R17,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Chat|Agent mode switch, command/device/workspace scope, timeline and cancel/resume/input flows.
- Verification: npm run test:e2e -- agent-task-ui
- Definition of Done: Chat Send cannot execute tasks; offline queue and uncertain outcome render explicit state.
- Evidence / blockers: 2026-11-07 DONE — web/src/features/agent (agentApi.ts, AgentPage.tsx, TaskPage.tsx, TaskReport.tsx, parts.tsx, agent.module.css, index.ts), web/src/app/ModeSwitch.tsx, AppShell Agent link and header switch (owner only), App routes /agent, /agent/tasks/:id, /agent/tasks/:id/report (OwnerOnly), Icon computer, en/bn strings; worker/src/services/agentStepView.ts and GET /tasks/:id step views (TRD "T41 implementation", UI Spec implementation notes). `npm run test:e2e -- agent-task-ui`: 26 passed (13 desktop + 13 mobile; mock API) — owner sees the switch and Chat Send never calls a task or device route; member sees no switch and /agent is owner-only with no task/device calls; Create task sends the exact scope (long Bengali command, offline computer with its wait notice, recipe never offered); blocked composer explains no computer / no Agent model; list badges icon + text; ApprovalCard shows the exact write text and data notice and Approve sends the current hash and revisions; stale plan and missing text disable Approve; Stop confirms then sends the revision and is announced once; unknown outcome is a warning and Resume needs the acknowledgement (reconciliation_ack true); waiting_device and an offline computer are explicit, a failed refresh is labeled stale without moving focus; a finished task shows the report (outcome first, local-only file with hash, source link, Download JSON link), delete says local files remain; report page pending state; no serious axe violations and no horizontal overflow at 360 px, Stop above the activity log. `npx vitest run --config vitest.integration.config.ts tests/integration/task-detail-view.test.ts`: 3 passed (needed approval with exact text and the stored hash, standing-grant step without approval; rejected / approved with expiry; a permission change makes the step stale; text that no longer matches its hash is not shown). Mutation checks (each reverted): 5 caught (stale detection, rejected state, Approve disabled when stale/missing text, Resume needs the acknowledgement, approval announced once); 1 survived as a layered defense (the content hash check in the view repeats the proposal parser's own hash check). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 310 passed; `npm run test:integration` 528 passed; `npm run test:e2e` 291 passed + 3 skipped; `npm run check:bundle` 186.7 KiB of 200 KiB (the Agent pages are in the main bundle: a lazy chunk made Vite emit a separate runtime chunk loaded at start, which the T80 initial-script test forbids); `npm run secret-scan` clean. Open: owner input (Respond) — done in T41b after the owner's decision; devices and permissions UI is T42.

#### T41b — Implement owner input (Respond)

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T41
- PRD: R10,R14,R15; specifications: 02_AppFlow.md F09 (Respond), 04_TRD.md POST /tasks/:id/input, 05_Schema.md tasks.owner_input.
- Expected outcome: The owner can add one instruction (≤ 6,000 characters) to a queued, waiting or needs_input task; it is stored in its own column (owner decision 2026-11-07, option 2), reaches the model with the command on the next run, moves the plan revision on and never runs anything by itself.
- Verification: npm run test:integration -- owner-input; npm run test:e2e -- agent-task-ui
- Definition of Done: Instruction stored and sent to the model; refused while running/final, on a stale revision and while an outcome is unknown; an older plan and its approvals can no longer be released; no text copied into events.
- Evidence / blockers: 2026-11-07 DONE — migrations/0017_task_owner_input.sql (tasks.owner_input ≤ 6,000 characters, owner_input_at), worker/src/repositories/agent/lifecycle.ts addOwnerInput (guarded batch: owner_input, plan_revision + 1, revision + 1, event task.owner_input {chars}), POST /api/v1/tasks/:id/input, claim carries owner_input, GET /tasks/:id shows it, companion loop adds "Added instruction from the owner" to the first message, TaskPage Respond form (TRD "T41b implementation"). `npm run test:integration -- owner-input`: 5 passed (validation incl. 6,000 Bengali characters and the column CHECK; queued task stores it, event holds only the count, the next run's first model message has command + instruction; running, final and stale-revision refused, later input replaces earlier; refused while an outcome is unknown, accepted after the owner checked; a plan waiting for approval is dropped — no steps in the current plan, the old approval is refused, the next run never runs the old step). `npm run test:e2e -- agent-task-ui`: 28 passed (Respond sends the exact body and shows the instruction; disabled while an outcome needs checking; not offered while running). Mutation checks: 4 caught (reconciliation refusal, plan revision move, instruction in the model message, claim field); 1 survived as a layered defense (the status condition is repeated in the guarded batch). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 310 passed; `npm run test:integration` 533 passed; `npm run test:e2e` 293 passed + 3 skipped; bundle 187.3 / 200 KiB; `npm run secret-scan` clean.

#### T42 — Implement pairing, devices and permission UI

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T30,T31,T41
- PRD: R11,R12; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Fingerprint comparison, revoke, local ceiling display and action approval cards.
- Verification: npm run test:e2e -- device-policy-ui
- Definition of Done: No raw token/root/key leakage; modified/expired grants cannot approve action; refresh preserves focus.
- Evidence / blockers: 2026-11-07 DONE — web/src/features/devices (devicesApi.ts, DevicesPage.tsx, PermissionsPage.tsx, index.ts), routes /devices and /devices/:id/permissions (OwnerOnly), sidebar Computers link, composer links to pairing/permissions, en/bn strings (UI Spec "Implementation notes (T42)"); no server change. `npm run test:e2e -- device-policy-ui`: 16 passed (8 desktop + 8 mobile; mock API) — pairing code normalized, invalid code refused without a request, name and check code shown for comparison, Confirm sends exactly them, expired/not-found, refusal (empty body) and DEVICE_LIMIT explained; computers list shows connectivity, emergency stop, offered folders and never renders unknown fields (credential hash, Windows path); Remove confirms with Cancel focused and sends the device revision; members cannot open it (no device calls); permissions show the computer's offer and the grant, Save sends exactly the validated rules with the revision, bad lines are named before sending, a ceiling refusal and a revision conflict are explained (conflict reloads), fields only for offered tools, a changed offer can only be accepted (sends device revision and manifest hash); Refresh keeps focus and unsaved edits; no serious axe violations and no overflow at 360 px. Modified grants: approval cards turn stale (T41, integration task-detail-view); expired grants: `npx vitest run --config vitest.integration.config.ts tests/integration/task-detail-view.test.ts` now 4 passed (an approval past its 10 minutes reads as needed again and the step gets no permit). Mutation checks (each reverted): 4 caught (Refresh keeping edits, client line validation, pairing code validation, field only for offered tools — the last after fixing the test to wait for the page to load before asserting absence). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 310 passed; `npm run test:integration` 534 passed; `npm run test:e2e` 309 passed + 3 skipped in two consecutive runs (one earlier full run had 1 failure that did not reproduce); `npm run check:bundle` 193.8 of 200 KiB (the shared policy validator now ships to the browser; the budget needs attention before more UI); `npm run secret-scan` clean. Open: device rename (no route), lazy-loading the Agent/Computers pages without the extra runtime chunk.

#### T43 — Implement report, provider status and durable update UI

- Phase / priority / status: 3 / P0 / DONE
- Dependencies: T40,T42
- PRD: R15,R16,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Evidence/source links, local-only artifacts, safe JSON report download, visible-only polling and quota pause.
- Verification: npm run test:e2e -- agent-report-ui
- Definition of Done: No fake file download/push guarantee; status catches up after phone tab reopen; provider settings not a key-entry form.
- Evidence / blockers: 2026-11-07 DONE (web only, no server or schema change). Gap audit first: T41/T42 already had evidence/source links (rel noopener noreferrer), per-file "only on <computer>" lines, the report JSON download, copy, a 5-second poll that skips hidden tabs and a budget-paused alert; T43 adds only what was missing. (1) web/src/features/agent/useCatchUp.ts: when the tab becomes visible, gets focus or the network returns, the task page, the report page and the task list ask once at once (two signals within one second count once; nothing runs while hidden). (2) TaskPage: a task paused with budget left now says it is paused, why (usually the day's free answers are used up) and that nothing runs until the owner continues; the existing whole-budget message is unchanged. (3) TaskReport: a note that the listed files exist only on the named computer and the download is the report, a "Opened as <final URL>" line for redirected sources, and a report that is not ready yet keeps asking while visible, catches up on return and has Retry. (4) web/src/features/providers/ProviderStatusPanel.tsx in Settings (owner and members): read-only, from GET /models and GET /usage only, per provider ready / daily local limit reached / not available, free model counts (Agent-checked count for the owner only), today's local attempts labeled as an estimate, the model list check time and the data-sharing note; Gemini and Groq listed only when configured; no input, textarea, select or button inside it. bn/en strings added with identical keys. New tests/e2e/agent-report-ui.spec.ts, 8 tests × 2 projects: hidden tab makes no request over 5.6 s then a return shows the new status within 2.5 s; pending report catches up and Retry works; paused-with-budget message and Continue; report note, download link is only the export route, no link to a computer file, source link attributes and final URL; panel content and no controls; used-up limit, not-available and member views; failed load keeps the page working; axe (WCAG 2.2 AA tags) and no overflow at 360 px for the report, the pending report and Settings. Mutation checks (each reverted): 4 caught (catch-up removed from TaskPage, quota alert removed, panel listing unconfigured providers, report note removed). A first full e2e run found 12 failures in tests/e2e/backup-settings.spec.ts: the panel's load-failure line had role alert and collided with those tests' single-alert assertions (they do not mock /models); the line is now plain muted text and the full run is clean. Commands (2026-11-07): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 310 passed; `npm run test:integration` 534 passed; `npm run test:e2e` 325 passed + 3 skipped (run after the fix); `npm run check:bundle` 186.0 of 200 KiB gzip (index 185.3 + runtime 0.7; agent chunk 6.1, devices 5.0 lazy); `npm run secret-scan` clean. Not covered: a real phone returning from the background (the page's own visibility signal is simulated), push notifications (not promised in the MVP). Open: provider status shows this app's local estimate, never the provider's own quota; Agent-checked counts say which models passed T32's check, not that a given provider is free of data retention.

#### T44 — Prepare companion installation/update/uninstall workflow

- Phase / priority / status: 3 / P0 / BLOCKED (implementation, automated checks and drill Part A DONE; Part B waits for the Agent deployment gates)
- Dependencies: T39,T42
- PRD: R11,R17,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Document and test ordinary-user Windows setup, versions, credential storage, stop/revoke and local journal preservation.
- Verification: Manual clean Windows setup/revoke/uninstall drill
- Definition of Done: No admin/inbound ports required; unsupported runtime/capability fails clearly; no unapproved installer/signing purchase.
- Evidence / blockers: 2026-11-08 BLOCKED on the manual drill only (the planned verification is manual and has not been run, so the task is not DONE and T45/T46 must not start). Done and automatically verified here: (1) Packaging decision: no installer, no signing, no service — the owner builds one file with `npm.cmd run companion:build` (esbuild, target node24, `node:*` and `@napi-rs/keyring` external, SHA-256 printed and written to dist-companion/rar-ai-companion.mjs.sha256) and runs it with Node 24 in a normal PowerShell; the T28 candidate `@napi-rs/keyring` is now a pinned dependency (2.1.2, MIT; `npm audit --omit=dev` found 0 vulnerabilities). (2) New companion modules: config.ts (strict setup file: https app address, one-line name, up to 20 folders, up to 20 public https web sites, refusing drive roots, UNC, relative or `..` paths, `:` streams, credential/system locations via the T35 deny list, duplicate ids; every folder or web change bumps the local policy revision), messages.ts (English and Bangla, identical keys and placeholders), cli.ts (doctor, setup, folders, web, pair, run, stop, resume, status, unpair, uninstall, version), service.ts (heartbeat → settle journal → task loop; local stop read from disk before every claim and sent in every heartbeat; DEVICE_REVOKED ends the service; a changed offer waits for review; offline retries; heartbeat continues during a long task), wiring.ts (the same manifest/API/loop/recovery wiring main.ts and the tests use), localfiles.ts (data folder %LOCALAPPDATA%\RAR-AI\companion, atomic config write, stop flag, uninstall that removes only config.json, stop.flag and, on request, journal.sqlite(+wal/shm), never recursive), main.ts (real wiring, Windows elevation check through `whoami /groups`, only the node:sqlite experimental warning dropped), scripts/build-companion.mjs; journal.ts loads node:sqlite when a journal is opened. Runtime rules: pair and run refuse before any request on a non-Windows computer, as administrator, or without the Credential Manager binding; no inbound port is ever opened; no secret is printed; unpair deletes only the key and says the owner must also remove the computer in the app. (3) Docs: docs/COMPANION.md (setup, daily use, update, unpair/uninstall, where things are, and the 12-step owner drill in two parts) and 04_TRD.md "T44 implementation". (4) Automated evidence (2026-11-08, container, Node 22 — not Windows): `npx vitest run --config vitest.unit.config.ts tests/unit/companion-cli.test.ts tests/unit/companion-service.test.ts tests/unit/companion-bundle.test.ts`: 24 + 10 + 4 passed (setup-file rules, every command, refusals for linux/admin/missing binding/edge answer/device limit/store failure, no token or secret in any output, stop/resume/status/unpair/uninstall behaviour, message parity, real temp-folder files and symlink detection, the real bundle started as a process with no stderr output and the native binding left outside); `npm run test:integration -- companion-install`: 5 passed against the real Worker and local D1 (pair from the shown codes with the owner confirming, key only in the store and only hashes in D1, heartbeat and local stop reaching the app, a changed folder offer waiting for review without deleting the key, owner removal ending the service and deleting the key then pairing again as a new device, unpair/uninstall). Mutation checks (each reverted): 8 caught — local stop ignored, administrator check skipped, uninstall without --yes, journal always deleted, protected-folder check removed, token printed after pairing (all by a failing assertion), and revocation ignored or journal settling skipped (caught by the service tests failing/aborting). Full: `npm run lint` clean; `npm run typecheck` clean (tests/integration/tsconfig.json now also lists the `node` types because the install test imports companion modules that use node:fs/node:crypto; the Worker's own tsconfig is unchanged); `npm run test:unit` 348 passed; `npm run test:integration` 539 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean; e2e not re-run here because no web file changed (CI runs it). Not verified and therefore not claimed: anything on real Windows (Credential Manager write/read/delete through the new CLI, the `whoami /groups` elevation check, the junction check, `%LOCALAPPDATA%` permissions, Ctrl+C handling) and everything that needs the deployed Agent routes (pair, run, revoke against staging) — Part B of the drill also waits for the Agent deployment gates (staging migrations 0012–0015 and the Access bypass for the three machine paths), which need the owner's separate deployment authorization. Drill Part A DONE 2026-11-08 22:25–22:28 Asia/Dhaka on the owner's Windows PC (E:\GitHub\RAR-AI, normal non-elevated PowerShell, after `git pull`, `npm.cmd ci`, `npm.cmd run companion:build` → sha256 d5c5bd1448189917767b365eda35511571bb0daaebbaf92b1af7375d8b05c14a; screenshots shared in chat): (1) `doctor`: Windows, Node 24+, node:sqlite, Credential Manager binding and "normal user (not administrator)" all OK — so the `whoami /groups` elevation check and the @napi-rs/keyring load work on real Windows — only "Setup file" reported, data folder C:\Users\<owner>\AppData\Local\RAR-AI\companion; (2) `setup` saved; `folders add` of E:\RarTest accepted, `C:\` refused; (3) a junction made with `mklink /J` was refused as "link or junction"; (4) `web allow https://example.org` accepted, `http://` refused; (5) `stop` → status "Emergency stop: on", journal "none yet"; `resume` → `status --lang bn` "জরুরি থামানো: বন্ধ" (the legacy console draws Bangla conjuncts imperfectly but readably; Windows Terminal is better); (6) `uninstall` without --yes changed nothing, `uninstall --yes` removed the key and setup file and named the kept journal folder. All six results as expected. `npm ci` again showed the 10 moderate dev-dependency advisories and allow-scripts warnings known since T28 (developer toolchain, not the companion). Remaining for DONE: Part B (pair, run, local stop seen by the app, crash recovery, removal in the app, administrator refusal) after the Agent deployment gates (staging migrations 0012–0020 with the T25 backup drill first, and the Access bypass for the machine paths) under the owner's deployment authorization.

### Agent Phase 4

#### T45 — Run Agent security and policy regression suite

- Phase / priority / status: 4 / P0 / TODO
- Dependencies: T43,T44
- PRD: R01,R03,R11,R12,R13,R14,R16; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Pairing abuse, device isolation, stale leases, receipt tampering, prompt injection, SSRF, root escapes and paid-routing attacks.
- Verification: npm run test:unit; npm run test:integration -- agent-security
- Definition of Done: All mandatory attacks covered with executed tests; gated tools stay disabled on failed proof.
- Evidence / blockers: Not executed; planning only.

#### T46 — Run real phone-to-Windows task acceptance

- Phase / priority / status: 4 / P0 / TODO
- Dependencies: T45
- PRD: R10,R11,R13,R14,R15,R17,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Read approved Unicode fixture->new Markdown report; public URL research; cancel; network loss and stale device cases.
- Verification: Manual Android PWA+Windows companion scenario; npm run test:e2e -- agent-cross-device
- Definition of Done: Verify actual artifact/hash and report status, no blind replay after process crash; mocks not claimed as real-device evidence.
- Evidence / blockers: Not executed; planning only.

#### T47 — Verify Agent accessibility/responsive localization

- Phase / priority / status: 4 / P0 / TODO
- Dependencies: T46
- PRD: R07,R09,R12,R15; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Keyboard approval/cancel, coalesced progress announcements and Bengali task/report layout on target sizes.
- Verification: npm run test:a11y; manual screen-reader/zoom/device review
- Definition of Done: No clipped labels, hidden Stop or focus reset; all milestone Agent states reviewed.
- Evidence / blockers: Not executed; planning only.

#### T48 — Verify quotas, polling and companion resource budgets

- Phase / priority / status: 4 / P0 / TODO
- Dependencies: T47
- PRD: R14,R16,R17,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Daily D1/Worker call estimates,15s poll/30s heartbeat backoff, task/model limits, process/browser cleanup and outage behavior.
- Verification: npm run test:integration -- agent-resilience; manual resource measurements
- Definition of Done: No always-on/free/unlimited claim; configured quotas respected and failures pause, no automatic paid fallback.
- Evidence / blockers: Not executed; planning only.

### Agent Phase 5

#### T49 — Verify Agent backup/restore and credential invalidation

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T48,T25
- PRD: R11,R14,R15; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Restore into separate D1, invalidate device secrets, clear live leases and mark active work reconciliation_required.
- Verification: Manual restore drill; npm run test:integration -- agent-restore
- Definition of Done: Restored tasks never auto-run; local artifacts not falsely restored; paired identity must re-enroll.
- Evidence / blockers: Not executed; planning only.

#### T50 — Prepare protected Agent staging and operator runbook

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T49
- PRD: R01,R11,R16,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Least-privilege config/secrets, human vs device endpoint rules, pairing rate caps, provider policy dates and rollback.
- Verification: Staging configuration audit and direct-origin negative tests
- Definition of Done: No public execution API, policy override or purchase; manual production gate preserved.
- Evidence / blockers: Not executed; planning only.

#### T51 — Complete Chat+Agent milestone acceptance review

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T50
- PRD: R10,R11,R12,R13,R14,R15,R16,R17,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Execute R01–R18 matrix, confirm optional disabled tools and platform limits, collect real-device/provider evidence within free quotas.
- Verification: All npm quality gates; manual milestone acceptance
- Definition of Done: Owner sees actual supported capabilities and unresolved limitations; critical failures block release.
- Evidence / blockers: Not executed; planning only.

#### T52 — Release Chat+Agent only with explicit deployment/install authorization

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T51
- PRD: R01,R10,R15,R18; specifications: 01_PRD.md Agent requirements, 02_AppFlow.md F08–F12, 03_UI_Spec.md Agent extension, 04_TRD.md ADR04–ADR06/API/protocol, 05_Schema.md revision2.
- Expected outcome: Authorized protected deployment and locally authorized companion installation; post-release checks and rollback reference.
- Verification: Manual authorization record; real-host/device smoke
- Definition of Done: Healthy supported release or rollback/BLOCKED; never mark complete based on generated source.
- Evidence / blockers: Not executed; planning only.

#### T94 — Enable Agent (and Team when available) for members on their own paired computers.

- Phase / priority / status: B / P2-Family / TODO
- Dependencies: T51,T92
- PRD: R33,R10–R18 (and R19–R24 after T65); specifications: 04_TRD.md ADR11, Agent ADRs.
- Expected outcome: Owner enables Agent per member; member pairs only their own computer; devices, policies, tasks and reports scoped to that member; task budgets per task unchanged; account-wide model-call concurrency and free pool still apply; paid fallback not used by tasks.
- Verification: npm run test:integration (member cannot see or control another person's device or task); member-attended real pairing on a second Windows PC
- Definition of Done: Zero cross-person device or task access; owner cannot read member task content.
- Evidence / blockers: Not executed; requires Milestone B.

## Agent traceability matrix

| Requirement | Flow | UI | API/service | Data | Tasks | Required verification |
|---|---|---|---|---|---|---|
| R10 | F08/F09 | TaskComposer,TaskPlan | tasks,device plan/model | tasks,task_steps,task_model_calls | T33,T34,T38,T41 | No action from Chat/invalid plan; exact command/scope |
| R11 | F10 | DeviceCard,PairDeviceDialog | pairing,heartbeat,claim,revoke | devices,pairing_requests | T30,T33,T42,T44 | Expiry/replay/revocation/other-device denial |
| R12 | F09/F11 | ApprovalCard,WorkspaceGrant | policy,step authorize,approvals | device_policies,approvals,step_attempts | T31,T42,T45 | Local ceiling/intersection/hash-bound single-use grant |
| R13 | F09 | StepTimeline,EvidenceList | companion file/web/recipe tools | task_steps,step_attempts,local journal | T35–T38,T46 | Real artifact hashes,public URL evidence,optional sandbox/disabled gate |
| R14 | F08/F09 | TaskCard,GenerationStatus | claim,renew,result,reconcile | tasks fences,step_attempts,events | T29,T33,T39,T49 | Crash boundaries,no replay,restored jobs cannot run |
| R15 | F09/F12 | TaskReport,EvidenceList | events,finalize,report/export | task_events,task_reports | T40,T43,T46 | Unknown/partial cannot report completed; local-only reference honesty |
| R16 | F09/Settings | ProviderStatusPanel,BudgetSummary | model broker,registry,usage | task_model_calls,usage_buckets | T32,T34,T48 | Verified free configuration,no paid fallback/data sharing outside grant |
| R17 | F09 | Cancel,Resume,local Stop | cancel/renew/local stop | tasks,step_attempts,journal | T38,T39,T44,T46 | In-flight uncertainty shown,next action prevented |
| R18 | F08/F10/F12 | DevicePicker,ConnectivityBadge | heartbeat/status/report | devices.last_seen_at,tasks | T43,T44,T46,T48 | Phone controller vs executor limits,offline wait,notification limits |

## Revision2 review and remaining gates

The revision2 baseline maps R01–R18 across Chat/Agent matrices; revision3 adds R19–R24 in the Team matrix below. All75 tasks remain TODO. Shared dependencies keep all referenced prerequisites earlier than their dependents; optional Chat releaseT27 is not a hidden blocker for Agent work. Proposed native Android execution and authenticated service connectors are Milestone C, not promised by Windows tools.

Uploaded report revision(1) adds model-by-task recommendations. Treat these as candidate categories (fast general, reasoning/planning, coding, vision), not benchmark proof or API entitlement. Vision/RAG/paid suggestions remain out of MVP. Verify exact provider/model/capability/account constraints before registry enablement; free quotas do not imply unlimited Agent calls.

Unverified: exact dependency pins, Access/free hostname eligibility, D1 batch/capacity, owner scope settings, Windows filesystem confinement/credential store/local SQLite, browser egress isolation, optional recipe sandbox and provider account/free mode. These are explicit T00/T28–T37 gates. Documentation structure/links/IDs can pass while runtime remains untested; do not conflate them.

2026-10-30: Revision2 updates Chat-only planning to Chat + Personal Agent at owner's request. No application code, dependencies, migrations, model calls, deployed services or local agent installation created in this revision.


## Milestone B extension — Team Workflow (revision3)

Owner authorized Team Workflow planning and main-branch update2026-10-30. This adds no authorization to implement/deploy or execute actual project agents. Tasks T53–T66 extend T00–T52; all TODO. Reports(2)/(4) are role/lifecycle references; their model assignments are not verified capabilities or fixed required vendors. Sequential role stages use existing one-task/one-model-call constraints, typed tools and data grants. No need to run real subagents during this planning task.

### Team Phase 0

#### T53 — Review Team contracts, templates and shared-budget feasibility

- Phase / priority / status: 0 / P0-Team / TODO
- Dependencies: T51
- PRD: R19,R20,R21,R22,R23,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Freeze versioned four-role default,14specialist catalogue,19lifecycle deliverable boundaries and8call cap; confirm mode distinction and no new tools.
- Verification: Manual cross-document/schema/API review
- Definition of Done: Model capabilities/unverified bindings explicit; supported draft/execution outcomes agreed; implementation authorized separately.
- Evidence / blockers: Not executed; architecture/documentation only.

### Team Phase 1

#### T54 — Implement workflow schema and repository invariants

- Phase / priority / status: 1 / P0-Team / TODO
- Dependencies: T53,T29
- PRD: R19,R21,R22,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Migration010–012,task snapshots,role stages,findings,model/step stage links and ordered deletion.
- Verification: npm run test:integration -- workflow-schema
- Definition of Done: Ownership/composite FK/CAS/delete/restore and max6stage/20finding limits verified on D1 binding.
- Evidence / blockers: Not executed; architecture/documentation only.

### Team Phase 2

#### T55 — Implement versioned role/template catalogue and bindings

- Phase / priority / status: 2 / P0-Team / TODO
- Dependencies: T53,T32
- PRD: R19,R20,R23; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Read-only templates endpoint,strict request validation,free/capability/data scope and immutable provider/model snapshot.
- Verification: npm run test:unit -- workflow-bindings
- Definition of Done: Unavailable models block create; no paid/silent rebind; same-model review labeled; role<=4.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T56 — Implement sequential role coordinator

- Phase / priority / status: 2 / P0-Team / TODO
- Dependencies: T54,T55,T38
- PRD: R19,R20,R23; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: One task lease,ordered Planner/Worker/Reviewer/Reporter,shared8call/12tool/15minute budget and no child job fan-out.
- Verification: npm run test:integration -- workflow-coordinator
- Definition of Done: No parallel role dispatch,new privileges or budget reset; deterministic Reporter can run without AI call.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T57 — Implement provenance handoffs and stage recovery

- Phase / priority / status: 2 / P0-Team / TODO
- Dependencies: T56,T39
- PRD: R21,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Canonical input/output hashes,bounded source refs,stage-start/complete idempotency and stale handoff rejection.
- Verification: npm run test:integration -- workflow-handoff
- Definition of Done: Unrelated context excluded; altered output invalidates review; crash recovery never replays unsafe step/model.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T58 — Implement review gate,findings and one remediation pass

- Phase / priority / status: 2 / P0-Team / TODO
- Dependencies: T57
- PRD: R22,R23; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Typed review verdict,blocking findings,evidence resolution,Worker2/Reviewer2 once only and final exact-hash gate.
- Verification: npm run test:integration -- workflow-review
- Definition of Done: AI pass without checks insufficient; stale/unknown/unresolved blocking finding prevents completed; no third pass.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T59 — Implement aggregate report and workflow snapshot export

- Phase / priority / status: 2 / P0-Team / TODO
- Dependencies: T58,T40
- PRD: R22,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Role/model/call/output provenance,actual executed vs draft outcomes,review limitations and deterministic fallback.
- Verification: npm run test:integration -- workflow-report
- Definition of Done: Outcome derives from receipts/gates; report excludes secrets/hidden reasoning; export cannot run workflow.
- Evidence / blockers: Not executed; architecture/documentation only.

### Team Phase 3

#### T60 — Implement Team mode composer,template preview and bindings UI

- Phase / priority / status: 3 / P0-Team / TODO
- Dependencies: T55,T59,T41
- PRD: R19,R20,R23; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Chat|Agent|Team,workflow templates,specialist selection,shared budget preview and clear unsupported-deliverable labels.
- Verification: npm run test:e2e -- team-create
- Definition of Done: Chat Send remains nonexecuting; invalid model/scope blocks create; target device required; no full-catalog role board/fan-out.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T61 — Implement role timeline,handoffs,findings and report UI

- Phase / priority / status: 3 / P0-Team / TODO
- Dependencies: T60,T43
- PRD: R21,R22,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Sequential real stage states,provenance evidence,same-model labels,remediation and cancel/input/resume.
- Verification: npm run test:e2e -- team-progress
- Definition of Done: No fake simultaneous roles,independent audit claim or force-pass UI; polling/focus behavior inherited.
- Evidence / blockers: Not executed; architecture/documentation only.

### Team Phase 4

#### T62 — Run Team security and integrity regression

- Phase / priority / status: 4 / P0-Team / TODO
- Dependencies: T61
- PRD: R19,R20,R21,R22,R23,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Cross-role prompt injection,policy escalation,role/provider tampering,stale review,receipt mismatch and context isolation tests.
- Verification: npm run test:unit; npm run test:integration -- workflow-security
- Definition of Done: Non-Worker cannot call tool authorize; all unsafe delegation/data-scope changes rejected.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T63 — Verify Team crash,cancel,quota and repair boundaries

- Phase / priority / status: 4 / P0-Team / TODO
- Dependencies: T62
- PRD: R21,R22,R23,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Crash each stage/call/receipt boundary,cancel during review,provider exhausted and one-repair enforcement.
- Verification: npm run test:integration -- workflow-resilience
- Definition of Done: No budget reset/unsafe replay,at most6stage instances,final report honest after partial failure.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T64 — Run real-device Team acceptance and accessibility

- Phase / priority / status: 4 / P0-Team / TODO
- Dependencies: T63,T46,T47
- PRD: R19,R20,R21,R22,R23,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Android controller+Windows task through roles on approved text fixture;Bengali,mobile keyboard,report/download checks.
- Verification: Manual real-device role workflow; npm run test:a11y; npm run test:e2e -- team
- Definition of Done: Artifact hashes and stage provenance match actual outputs; explicit not-executed tests not presented as passed.
- Evidence / blockers: Not executed; architecture/documentation only.

### Team Phase 5

#### T65 — Verify Team backup/rollback and release acceptance

- Phase / priority / status: 5 / P0-Team / TODO
- Dependencies: T64,T49,T50
- PRD: R19,R22,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Restore stage/findings snapshot,mark active unknown,immutable template versions and updated operator runbook.
- Verification: Manual staging restore/rollback; full quality-gate suite
- Definition of Done: Restored workflow never auto-runs; all R01–R27 acceptance evidence reviewed; no unverified production-ready claim.
- Evidence / blockers: Not executed; architecture/documentation only.

#### T66 — Release Team extension only after explicit authorization

- Phase / priority / status: 5 / P0-Team / TODO
- Dependencies: T65
- PRD: R19,R24; specifications: 01_PRD.md revision3,02_AppFlow.md F13–F15,03_UI_Spec.md Team extension,04_TRD.md ADR07,05_Schema.md revision3.
- Expected outcome: Authorized protected deployment/companion update with version handshake and post-release task smoke.
- Verification: Manual deploy/install authorization record and smoke
- Definition of Done: Healthy supported workflow or rollback/BLOCKED; planning upload never counts as release evidence.
- Evidence / blockers: Not executed; architecture/documentation only.

## Team traceability matrix

| Requirement | Flow | UI | API/service | Data | Tasks | Required verification |
|---|---|---|---|---|---|---|
| R19 | F13/F14 | TemplatePicker,WorkflowPreview | templates,tasks,coordinator | tasks.workflow_snapshot,task_role_stages | T53–T56,T60 | Four-role selection,no hidden jobs/privilege escalation |
| R20 | F13 | RoleBindingPanel | model registry,binding validation | workflow_snapshot,role bindings,task_model_calls | T55,T56,T60,T62 | Free/capability/data checks,no hard-coded best-model or silent rebind |
| R21 | F14 | HandoffPanel,RoleTimeline | stage start/complete,recovery | task_role_stages input/output hashes,task_events | T54,T57,T63 | Provenance,context isolation,stale output and crash checkpoints |
| R22 | F14/F15 | ReviewFindings,AggregateReport | review/remediation,finalize | workflow_findings,role stages,task_reports | T58,T59,T62–T65 | Exact-hash pass,mandatory checks,one repair,no force success |
| R23 | F13/F14 | BudgetSummary,RoleTimeline | shared broker/quota/task coordinator | task_model_calls,usage_buckets,task counters | T55,T56,T58,T63 |8calls/12tools/15min across all roles,at most6stages,no paid fallback |
| R24 | F14/F15 | RoleTimeline,ProvenanceTable,AggregateReport | task/events/report/export/cancel | stages,findings,events,reports,local journal | T57,T59,T61,T63–T66 | Accurate stage/model/action evidence,no false independent audit/report delivery |

## Revision3 documentation quality gate

Revision3 mapped24requirements to story/acceptance,flow,component,API,storage,tasks and tests;revision4 extends coverage to27. All75tasks TODO. No new external agent framework or new provider entitlement is assumed. All original free/account/hostname/package/filesystem/OS credential/browser sandbox gates remain. Additional Team gates are catalogue/binding capability verification and crash-safe handoff/review finalization. Documentation-only structural checks do not execute any model/tool/device workflow or prove runtime readiness.

2026-10-30: Revision3 adds Chat + Personal Agent + Team Workflow planning,13role catalogue,19lifecycle mapping,sequential bounded handoff/review/report,one remediation loop and task-shared budgets. User authorized main-branch update. Application implementation,dependency installation,database migration,real role execution and deployment remain unstarted.


## Revision4 — Research & Intelligence roadmap

User authorized repo update after Final_Complete_AI_Project_Report.html. Adds14throle research-intelligence,source/claim verification and optional Perplexity feasibility gate;does not add unconditional provider access or actual Agent execution. Detailed19lifecycle mapping remains valid while latest reference consolidates to18. All75tasks TODO;all27requirements traceable across four matrices. T67–T74 extend the existing task engine. No need to activate every role or external service for every task.

### Research Phase 0

#### T67 — Review Research contracts,source scope and latest report mapping

- Phase / priority / status: 0 / P0-Research / TODO
- Dependencies: T65
- PRD: R25,R26,R27;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: Freeze14role catalogue,research Worker slot,source/claim bounds,19-to18 lifecycle explanation and disabled Perplexity gate.
- Verification: Manual PRD/flow/API/schema consistency review
- Definition of Done: No provider entitlement/price inferred;model research and device tools remain separate;implementation authorization required.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

### Research Phase 1

#### T68 — Implement relational source/claim/batch provenance

- Phase / priority / status: 1 / P0-Research / TODO
- Dependencies: T67,T54
- PRD: R26;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: Migration013–014,task research snapshot,versioned sources,claims,links,batch idempotency and ordered cleanup.
- Verification: npm run test:integration -- research-schema
- Definition of Done: Cross-task ownership/receipt links,20sources/20claims/40links caps,CAS,rollback,delete and restore proven on D1 binding.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

### Research Phase 2

#### T69 — Implement Research specialty/template and backend capability registry

- Phase / priority / status: 2 / P0-Research / TODO
- Dependencies: T68,T36,T55
- PRD: R25,R27;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: research-intelligence Worker,read-only backends endpoint,public_web default,disabled optional-provider check before network dispatch.
- Verification: npm run test:unit -- research-backends; npm run test:integration -- research-task
- Definition of Done: No new fifthrole,tool/network grant,budget reset,secret entry or hidden fallback.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

#### T70 — Implement evidence ingestion and claim/source review gates

- Phase / priority / status: 2 / P0-Research / TODO
- Dependencies: T69,T57,T58
- PRD: R26;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: Actual tool/model receipt correlation,exact source hashes,unopened citation status,stale/contradictory evidence and required-claim checks.
- Verification: npm run test:integration -- research-evidence
- Definition of Done: Fabricated URLs/wrong-task refs/stale support rejected;retrieval date not confused with publication;semantic uncertainty disclosed.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

### Research Phase 3

#### T71 — Implement research preview,evidence panel and report integration

- Phase / priority / status: 3 / P0-Research / TODO
- Dependencies: T70,T59,T61
- PRD: R25,R26,R27;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: Scope/backend picker,source cards,claim checks,as-of dates,citation copy and safe export within existing task pages.
- Verification: npm run test:e2e -- research-ui; npm run test:a11y
- Definition of Done: Bengali/mobile/unknown dates/conflicting sources supported;View source not an implicit fetch;report preserves uncertainty.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

### Research Phase 4

#### T72 — Verify optional Perplexity API/account/cost gate or keep disabled

- Phase / priority / status: 4 / P0-Research / TODO
- Dependencies: T67,T69
- PRD: R27;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: Check official docs/account entitlement/terms/data scope/no-charge hard-stop;record exact evidence/date or unavailable result.
- Verification: Manual official-doc/account review; mocked disabled-backend no-dispatch test
- Definition of Done: If free-only safety unproven candidate stays disabled;no guessed endpoint,paid request or silent quota assumption. Optional unavailable state is acceptable,not an implicit integration success.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

#### T73 — Run source fabrication,prompt injection,quota and recovery regression

- Phase / priority / status: 4 / P0-Research / TODO
- Dependencies: T71,T72,T63
- PRD: R25,R26,R27;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: Redirect/private URLs,provider-only links,claim mismatch,source mutation,stale prices,cancel/crash,wrong call refs and disabled provider scenarios.
- Verification: npm run test:unit; npm run test:integration -- research-security; npm run test:e2e -- research
- Definition of Done: Required unsupported/conflicting claims block verified completion;budgets unchanged;real fixture source evidence not mocked as live provider proof.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

### Research Phase 5

#### T74 — Complete research acceptance/runbook and gated release preparation

- Phase / priority / status: 5 / P0-Research / TODO
- Dependencies: T73,T64,T65
- PRD: R25,R26,R27;specifications:01_PRD.md revision4,02_AppFlow.md F16/F17,03_UI_Spec.md Research extension,04_TRD.md ADR08,05_Schema.md revision4.
- Expected outcome: Real approved-source task/report,backup restore,updated capability limitations,full R01–R27 acceptance record.
- Verification: Manual Android-controller/Windows research fixture;quality gates;restore/export check
- Definition of Done: Research works without Perplexity;optional disabled state clear;production/installation only after separate authorization,otherwise preparation only.
- Evidence / blockers: Not executed;planning only. Perplexity verification unavailable during documentation update;candidate disabled.

## Research traceability matrix

| Requirement | Flow | UI | API/service | Data | Tasks | Required verification |
|---|---|---|---|---|---|---|
| R25 | F16 | ResearchScopePanel,RoleBindingPanel | template/backends,task snapshot,existing public web | tasks.research_spec,role snapshot | T67,T69,T71,T74 |14catalog roles,but<=4active;research through permitted tools,no fifthrole |
| R26 | F17 | SourceCard,ClaimCheckList,AggregateReport | research evidence/read,claim gate,report | sources,claims,claim links,evidence batches,receipts | T68,T70,T71,T73,T74 | Actual retrieval/hash/date/provenance,unverified/conflicting/stale labels,required-claim checks |
| R27 | F16/F17 | BackendPicker,BudgetSummary | backends registry,disabled-provider admission | research_spec,budget metadata,provider config(no keys in DB) | T67,T69,T72–T74 | No unverified/paid Perplexity activation,no subscription->API assumption,no extra budget |


## Milestone R — Multi-AI Router (revision8 and 8.1, R35–R42)

Approved by the owner 2026-11-06 (01_PRD.md revision8). Order: T28–T46 (phone→PC) and T97–T103 may run side by side; T104 onward needs the Agent task engine (T33, T34, T41, T56, T58). Scheduled triggers, GitHub/business workflows and the staff workspace are later revisions with no tasks yet.

#### T97 — Verify revision8 gates: official provider APIs, credential kinds, retention policies, owner budgets

- Phase / priority / status: R0 / P0 / DONE
- Dependencies: —
- PRD: R35–R41; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Dated gate register in 04_TRD.md ADR12 for OpenAI, Anthropic, Gemini API, DeepSeek, OpenRouter, Groq: base URL, auth and key format, models and price fields, usage/cost reporting, streaming, rate and spend limits, per-endpoint retention/training policy (OpenRouter ZDR and Safety Retention account settings), availability from Bangladesh; the official consumer app address for the R42 handoff link; Cloudflare free limits re-checked; owner's first paid provider and monthly caps recorded.
- Verification: Official pages read and cited with dates; owner decision recorded in chat and here.
- Definition of Done: Every provider either VERIFIED with sources or left disabled; no adapter code before this is DONE.
- Evidence / blockers: 2026-11-08 DONE (documentation and owner decisions; no code). Official pages for OpenAI, Anthropic, Gemini API, DeepSeek, OpenRouter and Groq read on 2026-11-08 and recorded with URLs in 04_TRD.md "T97 gate register": API origin and auth headers, price fields and usage/cost reporting (admin keys where needed), streaming, spend and rate limits (hard stop or not, lag, error codes), retention/training per endpoint (OpenAI 30-day abuse logs and Responses `store`; Anthropic Covered Models 30 days and non-ZDR features; Gemini paid abuse logs of unstated length and 30-day grounding storage; DeepSeek PRC storage and possible training; OpenRouter no storage by default, `provider.zdr` limits, Safety Retention, CSAM screening; Groq no retention by default, 30-day logs, ZDR switch), Bangladesh availability (listed by OpenAI, Anthropic and Gemini; not found for DeepSeek and Groq), and candidate handoff addresses. Cloudflare Workers and D1 free limits re-checked. No provider documents a key format, so the vault validates shape only. Unverified items stay disabled: DeepSeek (price pages disagree, PRC storage/training, country unknown), Groq paid (training and country not stated), handoff links until the owner opens them in T111, OpenRouter/Groq handoff. Owner decisions (2026-11-08, AskUserQuestion): no paid Router provider for now; default monthly cap USD 5 per paid provider once one is enabled (10 % margin); DeepSeek only possibly later for P0 public data. Verification is documentation only (no app test applies); pages unreachable through the session proxy are noted in the register.

#### T98 — Implement normalized provider interface and dated model catalog

- Phase / priority / status: R1 / P0 / DONE
- Dependencies: T97,T32
- PRD: R35,R38; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: One adapter interface for all providers (single model, no fallback arrays, usage returned); model_catalog with capabilities, prices and retention policy plus check dates; stale rows not routable for paid/P2.
- Verification: npm run test:unit -- provider-interface; npm run test:integration -- model-catalog
- Definition of Done: Contract tests pass for the existing OpenRouter/Gemini/Groq adapters through the new interface; stale and unpriced models fail closed.
- Evidence / blockers: 2026-11-08 DONE. New worker/src/services/providers/adapter.ts (ProviderAdapter, ADAPTERS for openrouter/gemini/groq, NormalizedCall, assertSingleModel, AdapterRefusal, callProvider), stream.ts keeps provider-reported token counts, generation.ts and agentModel.ts build bodies only through the interface; migration 0018_model_catalog.sql, worker/src/repositories/modelCatalog.ts and the pure services/providers/catalogPolicy.ts (details in 04_TRD.md "T98 implementation", DDL in 05_Schema.md). `npx vitest run --config vitest.unit.config.ts tests/unit/provider-interface.test.ts`: 12 passed — fixed bases and frozen registry; bodies identical to the pre-T98 builders (free, image, Gemini, Groq, paid with max_price); refusals for paid on Gemini/Groq and images on Groq/paid; multi-model, route, plugin, tool, transform and provider-order bodies refused; one request to each fixed origin with redirect manual and the usage each provider reported (OpenRouter usage, Groq x_groq.usage, Gemini usageMetadata); no usage invented when absent or malformed; catalog gate cases (P3, quarantined, unpriced, stale incl. exactly 30 days and future dates, P2 without/old/not-allowing policy, free needs both prices 0) and strict parsing. `npm run test:integration -- model-catalog`: 5 passed on real D1 — round trip and upsert, invalid entries refused before SQL and by CHECKs, quarantine once, routing over stored rows (not_in_catalog, class_not_allowed, secret_class, stale, unpriced), an unparsable stored row treated as absent. The existing OpenRouter/Gemini/Groq contract tests (Chat, paid, Agent broker) all pass through the new interface. tests/integration/members.test.ts drops model_catalog before replaying migrations (the T89 replay recreates it). Mutation checks (each reverted): 6 caught (paid staleness, forbidden-key check, Groq usage, class check, free-price rule, paid-image refusal). Commands (2026-11-08): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 360 passed; `npm run test:integration` 544 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean; e2e not re-run (no web change; CI runs it). Staging needs migration 0018 at the owner's next `npm.cmd run deploy:staging` (additive table, no data). Not done here: no new provider adapters (T97: paid Router providers disabled), nothing writes or reads the catalog in live routes yet (first consumer T101+).

#### T99 — Add the OpenAI API adapter

- Phase / priority / status: R1 / P1 / TODO
- Dependencies: T98
- PRD: R35; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Fixed official origin, API-key auth only, one model per request, streaming normalized, usage → cost; 401/429/5xx/timeout mapped to existing error codes.
- Verification: npm run test:unit -- adapter-openai (mocked); one owner-approved live smoke inside budget
- Definition of Done: No tools/plugins; no retry on ambiguous outcome; key never logged.
- Evidence / blockers: Not executed; planning only.

#### T100 — Add the Anthropic API adapter

- Phase / priority / status: R1 / P1 / TODO
- Dependencies: T98
- PRD: R35; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Fixed official origin, Console API key only (subscription OAuth refused), one model per request, streaming normalized, usage → cost.
- Verification: npm run test:unit -- adapter-anthropic (mocked); one owner-approved live smoke inside budget
- Definition of Done: OAuth/session shapes refused with CREDENTIAL_KIND_REFUSED; no tools; key never logged.
- Evidence / blockers: Not executed; planning only.

#### T101 — Add the DeepSeek API adapter (opt-in)

- Phase / priority / status: R1 / P2 / TODO
- Dependencies: T98
- PRD: R35; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Fixed official origin, API key, model IDs and prices from the T97 record; disabled until the owner enables it.
- Verification: npm run test:unit -- adapter-deepseek (mocked); optional live smoke
- Definition of Done: Unverified model or price keeps it disabled.
- Evidence / blockers: Not executed; planning only.

#### T102 — Implement Connections: multi-provider vault, per-provider budgets and reservations

- Phase / priority / status: R1 / P1 / TODO
- Dependencies: T99,T84,T85
- PRD: R35; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: provider_keys extended with key_kind; connections table; Connections page (F26); per-provider monthly budget, per-ticket cap and safety margin; reservation and settlement ledger router_usage; provider-side limit shown.
- Verification: npm run test:integration -- connections; npm run test:e2e -- connections
- Definition of Done: Concurrent reservations cannot exceed a cap; disabled connection sends nothing; keys write-only; delete stops use immediately.
- Evidence / blockers: Not executed; planning only.

#### T103 — Implement data classes and the egress gate

- Phase / priority / status: R1 / P0 / DONE
- Dependencies: T98
- PRD: R36; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: P0–P3 classification (owner marks + detectors), P3 block before any adapter, P2 only to an approved endpoint with redaction preview and consent, egress_records without content, no policy downgrade on fallback.
- Verification: npm run test:unit -- data-class; npm run test:integration -- egress-gate
- Definition of Done: Hostile P3 fixtures never reach a mocked provider; P2 to an unapproved endpoint refused; egress record has no content.
- Evidence / blockers: 2026-11-08 DONE. shared/router/dataClass.ts (detectors, classify, redactionPreview), worker/src/services/egressGate.ts (evaluateEgress, sendThroughGate, policyVersion, policyStrength), adapter.ts sendProviderBody, migration 0019_egress_records.sql (details in 04_TRD.md "T103 implementation", DDL in 05_Schema.md). `npx vitest run --config vitest.unit.config.ts tests/unit/data-class.test.ts`: 9 passed — 20 secret fixtures (provider keys, device token, PEM, Bearer, JWT, cards spaced/dashed/Bangla digits, English and Bangla password, PIN and account labels) found by kind without echoing them, 8 ordinary Bangla/English business texts (amounts, dates, phone, invoice IDs, a non-Luhn 16-digit order number, "password reset", "pin", "GSK") left alone, Luhn and repeated digits, NFKC look-alikes, class floor/raise/never-lower, findings summed across texts, preview masking and cap. Fixtures are assembled at run time so the repository holds no secret-shaped literal (`npm run secret-scan` clean with the files tracked). `npm run test:integration -- egress-gate`: 6 passed on real D1 with a mocked provider — 6 hostile P3 fixtures × 3 owner choices plus a secret in earlier history: zero provider requests, zero records; P1 free call: one request after one record whose bytes and SHA-256 equal the sent body and which contains none of the prompt; P2: uncatalogued, no approval, wrong provider/version/scope, policy not allowing P2, a lowered request choice and an image all refused with no request, the matching approval sends once and records P2 with the policy version; paid uncatalogued, a weaker-policy retry and a catalog row of another model refused; a failed record (no such owner) sends nothing; table CHECKs refuse P3, api rows without a model, handoff rows with one and non-hex hashes, and deleting the owner deletes the records. Mutation checks (each reverted): 7 caught (P3 check, scanning only the last message, policy-version match, downgrade, lowering rule, Luhn, record-failure stop). Commands (2026-11-08): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 369 passed; `npm run test:integration` 550 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean; e2e not re-run (no web change; CI runs it). Staging needs migration 0019 at the next deploy. Open (owner decision): whether plain Chat should also block P3 (password, card or key pasted into a chat) before sending to a free model — today Chat is unchanged and only the Router will use the gate.

#### T104 — Implement the Router policy engine and plan approval

- Phase / priority / status: R2 / P1 / TODO
- Dependencies: T102,T103,T34
- PRD: R37; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Intent → class → allowed set → ranked candidates → validated plan → plan hash approval → sequential dispatch through the model broker with shared 8/12/15 limits; manual model switch; explanation stored.
- Verification: npm run test:integration -- router-plan
- Definition of Done: Nothing dispatched before approval; forged/stale approval rejected; limits shared across providers; no hidden retry or fallback array.
- Evidence / blockers: Not executed; planning only.

#### T105 — Implement the model evaluation harness and scorecard

- Phase / priority / status: R2 / P1 / BLOCKED (harness, sets, storage and quarantine DONE with automated checks; live-run trigger and the owner-approved live run remain)
- Dependencies: T98
- PRD: R38; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Versioned Bengali (20) and technical (20) sets per task class; runner for owner-approved live runs inside budget; scores, failures, p50/p95 with dates; quarantine rule.
- Verification: npm run test:unit -- eval-harness (mocked); owner-approved live run recorded
- Definition of Done: No live call without approval; results dated and reproducible from stored inputs.
- Evidence / blockers: 2026-11-08 BLOCKED on the live part only (the planned verification includes "owner-approved live run recorded", which has not happened, so the task is not DONE). Done: shared/router/evals.ts, shared/router/evalSets/ (bangla_general.v1, technical.v1, 20 items each, SHA-256 identity), migration 0020_model_evaluations.sql, worker/src/repositories/modelEvaluations.ts (details and the two proposed assumptions — task classes and quarantine thresholds — in 04_TRD.md "T105 implementation"). `npx vitest run --config vitest.unit.config.ts tests/unit/eval-harness.test.ts`: 10 passed (mocked dispatcher, no network) — both sets valid with 20 unique items; every item passes with a hand-written ideal answer; stable SHA-256 that changes on any edit; malformed sets refused; each check type; nearest-rank p50/p95 and per-thousand score; quarantine thresholds; the runner makes zero calls without a matching, unexpired approval covering all items, runs strictly one item at a time in order, counts thrown and failed calls as provider errors, keeps no answer text, and is reproducible. `npm run test:integration -- model-evaluations`: 4 passed on real D1 — stored summary with item IDs only, newest-first reads, two quarter-failing runs quarantine the catalog row, one half-error run quarantines at once and a good run resets the pair, CHECKs refuse impossible rows. Mutation checks (each reverted): 5 caught (approval check, call limit, two-run rule, percentile rank, quarantine write). Commands (2026-11-08): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 379 passed; `npm run test:integration` 554 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run secret-scan` clean; e2e not re-run (no web change; CI runs it). Remaining (needs the owner): an owner-only trigger that reserves free answers through the shared daily pool and lease (ADR11) and sends each prompt through the egress gate as P0, then one live run per set on one free model, recorded here. Owner decision needed: how many free answers a run may use (a set is 20) and on which day/provider.

#### T106 — Implement the Router plan card and ticket UI

- Phase / priority / status: R2 / P1 / TODO
- Dependencies: T104,T41
- PRD: R37,R39; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: PlanCard and Router mode (F27), ticket thread additions (F28), budget view (F29) per 03_UI_Spec.md revision8.
- Verification: npm run test:e2e -- router-ui (desktop and 360 px, axe)
- Definition of Done: Approve disabled with a visible reason when a step is unavailable; keyboard and 320 px reflow pass.
- Evidence / blockers: Not executed; planning only.

#### T107 — Implement ticket follow-ups and worker sessions

- Phase / priority / status: R3 / P1 / TODO
- Dependencies: T104,T56
- PRD: R39; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Follow-up inputs routed to the named role stage with minimal context; extended statuses; notifications only for result/question/approval/failure; outbox with idempotency keys.
- Verification: npm run test:integration -- ticket-followup
- Definition of Done: Follow-up reaches the same stage; restart and stale lease keep integrity; ambiguous effect → reconciliation_required.
- Evidence / blockers: Not executed; planning only.

#### T108 — Implement cross-provider review and bounded AI-to-AI messages

- Phase / priority / status: R3 / P1 / TODO
- Dependencies: T107,T58
- PRD: R40,R41; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Reviewer on a different provider when connected; typed review events with max two follow-ups; review bound to output hash; one repair and one re-review; disagreement state; report numbers checked against computed tables.
- Verification: npm run test:integration -- router-review
- Definition of Done: Same-model review labelled; unresolved disagreement visible; mismatched number fails verification.
- Evidence / blockers: Not executed; planning only.

#### T109 — Run Router security, privacy and cost regression

- Phase / priority / status: R4 / P0 / TODO
- Dependencies: T106,T108
- PRD: R35–R41; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Negative suite: subscription-token save, cookie injection, P3 egress, P2 downgrade, concurrent budget overspend, delayed cost settlement, forged approval, prompt injection widening providers, cross-person access, paid dispatch without per-step confirmation, P3 in a handoff prompt, pasted answer widening scope.
- Verification: npm run test:unit && npm run test:integration && npm run test:e2e; OWASP review of new routes
- Definition of Done: All negative tests pass; findings fixed or recorded; this gate lifts the R16/R23/R27 free-only rules for Router tickets.
- Evidence / blockers: Not executed; planning only.

#### T110 — Router acceptance with real providers and release decision

- Phase / priority / status: R4 / P1 / TODO
- Dependencies: T109,T51
- PRD: R35–R41; specifications: 01_PRD.md revision8, 02_AppFlow.md F26–F29, 03_UI_Spec.md revision8, 04_TRD.md ADR12, 05_Schema.md revision8.
- Expected outcome: Owner-present acceptance: one real call per enabled provider inside budget, one real Router ticket with cross-provider review, budget reconciliation against provider usage pages; release only with explicit authorization.
- Verification: Owner acceptance record with dated evidence
- Definition of Done: Owner signs off; production/paid activation stays a separate authorization.
- Evidence / blockers: Not executed; planning only.

#### T111 — Implement the provider ladder, subscription handoff and per-step paid confirmation

- Phase / priority / status: R2 / P1 / TODO
- Dependencies: T104,T106,T103
- PRD: R42; specifications: 01_PRD.md revision8.1, 02_AppFlow.md F30, 03_UI_Spec.md revision8.1, 04_TRD.md ADR12 provider ladder, 05_Schema.md revision8.1.
- Expected outcome: Ladder rung per plan step (RAR-AI → free → handoff → paid) with skip reasons; no runtime fallback, used-up free capacity → needs_input; HandoffCard with Copy, fixed official app links and paste-back as untrusted owner input; P2 handoff confirmation, P3 block; PaidConfirm on every paid step bound to plan hash and cost; egress record channel manual_handoff; Chat blocked state offers the handoff.
- Verification: npm run test:unit -- ladder; npm run test:integration -- handoff; npm run test:e2e -- handoff (desktop and 360 px, axe)
- Definition of Done: Rung-1 step makes no adapter call; free exhaustion never dispatches paid without a fresh confirmation; no subscription-credential field exists; P3 absent from handoff prompts; pasted answer labelled untrusted and cannot widen scope; pasted number mismatch fails R41 verification.
- Evidence / blockers: Not executed; planning only.

## Router traceability matrix

| Requirement | Flow | UI | Data | Tasks |
|---|---|---|---|---|
| R35 Connections | F26 | Connections page | provider_keys, connections, router_usage | T97–T102, T109 |
| R36 Data classes | F27 | data-class chip, EndpointPolicyLine | egress_records, model_catalog policy | T97, T103, T109 |
| R37 Router plan | F27 | PlanCard | tasks kind router, approvals | T104, T106, T109 |
| R38 Evidence registry | F26 | EndpointPolicyLine | model_catalog, model_evaluations | T98, T105 |
| R39 Tickets | F28 | ticket thread | tasks, task_role_stages, task_events | T107, T106 |
| R40 Review | F28 | review cards, disagreement banner | task_events, workflow_findings | T108 |
| R41 Numbers | F28 | report | task_reports, evidence refs | T108 (with the T35 XLSX tool) |
| R42 Ladder and handoff | F30 | LadderLine, HandoffCard, PaidConfirm | egress_records channel, task_events owner_input | T97, T111, T109 |

## Milestone T — Revision 9 first stage (multi-business supervised platform, R44–R51) and 2026-11-10 follow-ups

Owner decision 2026-11-10 (decision file Parts A–C): Revision 9 architecture and documentation approved; nothing here may be implemented, migrated or deployed without a separate owner approval that shows scope, risks, permissions and acceptance gates. Status keys: **Verified** (evidence recorded), **Assumption** (to be proven in the named gate), **Blocked**, **Pending approval**. Every task: own branch and PR, unit/integration/e2e evidence where code changes, rollback note, Plan evidence line. Gates G00–G12 refer to the 2026-11-09 audit numbering where named; acceptance criteria are R44–R51 in 01_PRD.md.

### Security gate for the Agent (Part B)
#### T44a — Machine-route Service Auth for the companion (replaces the rejected Bypass)

- Phase / priority / status: T-Sec / P0 / DONE (approved scope: code and automated tests; dashboard, live checks and deployment not approved; G-M5 per-token limit moved to T44a2)
- Dependencies: T44 (code), owner decision on docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md section 8
- PRD: R17 pairing, R18 device; TRD 'Machine-route authentication for the companion'
- Expected outcome: Worker verifies the Access JWT on the three machine paths (machine AUD, empty sub, allowlisted common_name) before the existing device/pairing checks; human routes refuse service-token JWTs; per-token pairing-start limit in D1; companion `access-token set|show|clear` storing the service token in Credential Manager; RUNBOOK §6 rewritten without Bypass. No dashboard change, no deployment.
- Verification: Automated gate tests G-M1–G-M8 of the report (mocked Access keys); mutation checks; full lint/typecheck/unit/integration/e2e; live checks G-A1–G-A6 later under a separate owner-attended approval.
- Definition of Done: G-M1–G-M8 green; no secret in logs or output; fail closed without configuration; docs synchronized.
- Evidence / blockers: 2026-11-11 owner adopted Option B and approved T44a code and automated security tests (docs/APPROVAL_REGISTER.md). Assumptions to prove live: path-specific Access app precedence, middle-wildcard path, JWT forwarding on workers.dev, no-cost service tokens on this plan. T44 Part B remains BLOCKED until T44a and G-A1–G-A6 pass. 2026-11-11 DONE for the approved scope. Worker: worker/src/auth/machine.ts (Service Auth JWT check: machine AUD distinct from the human AUD, empty/absent sub, no email, allowlisted common_name, fail closed), worker/src/api/machine.ts (check before any body or row), worker/src/auth/access.ts (human routes refuse `common_name`), env/log/index wiring; wrangler.jsonc local placeholders; wrangler.staging.example.jsonc empty (routes closed until the dashboard step is approved). Companion: companion/src/serviceToken.ts, `access-token set|show|clear` in cli.ts (secret only from a hidden prompt), Credential Manager account `access:<origin>`, pair/run refuse without it, headers only to the app origin, unpair/uninstall delete it, doctor line, 401/403 at pairing start → "refused this computer". Tests (2026-11-11, container): new tests/integration/machine-auth.test.ts 9 passed (G-M1 valid token; no JWT, client headers only, owner JWT, person on machine AUD, token with sub, token on human AUD, unknown ID, expired, other key, wrong issuer, garbage, oversized → 401 and zero pairing rows; email claim refused; exchange/device need the identity first; Origin still 403 — G-M2 three service-token shapes on six human routes → 401/403 with no data — G-M4 near-miss paths not machine routes — G-M6 empty/unsafe/same-AUD configuration → 401 — G-M7 no JWT, secret or unknown ID in logs or bodies, log shows the ID tail); tests/integration/jwt.ts `withEdge` simulates the Access edge (strict mode in companion-install proves the CLI sends the token); companion-install 7 passed incl. wrong/missing token refused with zero rows and a token removed from the allowlist stopping a paired PC without deleting its key; nine existing machine-route suites now pass through the simulated edge unchanged; unit tests/unit/companion-cli.test.ts 28 passed (4 new: hidden-prompt set/show/clear with no secret or full ID printed; malformed/empty/no-setup/non-Windows refused; pair/run need the token and send it only to the app origin; doctor) and tests/unit/companion-service-token.test.ts 2 passed. Mutation checks (each reverted): machine check skipped, sub ignored, allowlist ignored, same AUD allowed, human route accepting common_name, token sent to any origin, pair without token, unpair keeping the token, secret printed — all 9 caught. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 404 passed; `npm run test:integration` 581 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run companion:build` ok (sha256 5e1087b3…); `npm run secret-scan` clean; e2e not re-run locally (no web file changed; CI runs it). G-M5: replay → NOT_FOUND and the 3-pending cap are covered by the existing device-pairing suite; the per-token start limit needs a D1 table → T44a2 (migration approval). Not done and not claimed: dashboard step, live checks G-A1–G-A6, deployment, T44 Part B.

#### T44a2 — Per-service-token pairing-start limit (needs migration approval)

- Phase / priority / status: T-Sec / P2 / TODO — PENDING approval (adds a D1 table)
- Dependencies: T44a
- PRD: R17; ACCESS_SERVICE_AUTH_FEASIBILITY.md §4 and G-M5
- Expected outcome: At most 5 pairing starts per service-token Client ID per hour, recorded in a small additive table; BUSY/429 beyond it.
- Verification: Integration test for the limit and its window; populated-DB migration parity.
- Definition of Done: Limit enforced and tested; migration applied only after the owner's approval.
- Evidence / blockers: Split from T44a on 2026-11-11 because it needs a database migration, which is not approved. With Service Auth, anonymous requests no longer reach the Worker and the 3-pending cap still holds.

### Revision 9 vertical slice
#### T112 — Baseline lock (G00)

- Phase / priority / status: T0 / P0 / TODO
- Dependencies: staging at migration 0022 (done 2026-11-10), T25 drill result recorded
- PRD: R44–R51
- Expected outcome: Record SHA, CI run, test counts, staging migration level (0022), latest backup drill report and the Worker version in this Plan.
- Verification: Evidence line with commands and CI link.
- Definition of Done: Baseline recorded and referenced by T114.
- Evidence / blockers: Documentation task; eligible once the owner approves starting Revision 9 implementation. Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T113 — WooCommerce read-only gate

- Phase / priority / status: T0 / P0 / TODO
- Dependencies: T112
- PRD: R48
- Expected outcome: Read official WooCommerce REST documentation and record with dates in TRD ADR15: base path and version, HTTPS key auth and permission levels, GET endpoints for orders/refunds/products/stock, pagination, rate behaviour, timezone and currency fields, detectability of key permission.
- Verification: Sources cited; unverifiable items marked UNVERIFIED and kept disabled.
- Definition of Done: Gate register complete; no connector code before it.
- Evidence / blockers: All WooCommerce details are Assumptions until this gate. Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T114 — Schema: tenants, memberships, workspaces, workspace roles + backfill

- Phase / priority / status: T1 / P0 / TODO
- Dependencies: T112
- PRD: R44, R46
- Expected outcome: Migrations 0024+ (additive; 0023 is T128a) and backfill per 05_Schema.md Revision9; populated-database migration test.
- Verification: Integration: row parity for every existing table, FK check empty, backfill counts; RUNBOOK drill before staging.
- Definition of Done: Existing rows unchanged; new tables populated as specified.
- Evidence / blockers: No migration runs before a separate approval (decision file Part C item 3). Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T115 — Tenant request context and authorization helper (shadow, then enforce)

- Phase / priority / status: T1 / P0 / TODO
- Dependencies: T114
- PRD: R45, R46
- Expected outcome: ADR13 context chain, deny by default, 404/403 mapping, shadow mode with logged decisions.
- Verification: Cross-tenant matrix: every new route × foreign IDs → 404 and no writes; family member without role → denied; personal routes untouched (existing suites green).
- Definition of Done: Matrix green; shadow then enforced behind a flag.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T116 — Audit events with 180-day retention

- Phase / priority / status: T1 / P0 / TODO
- Dependencies: T114
- PRD: R50
- Expected outcome: Append-only audit_events, scheduled purge after 180 days, owner export; denied attempts logged.
- Verification: Tests: no update/delete route, purge boundary, no content/secret/customer field in rows.
- Definition of Done: Retention 180 days (D9-08) enforced and tested.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T117 — Workspace UI and owner administration

- Phase / priority / status: T2 / P1 / TODO
- Dependencies: T115
- PRD: R44, R46
- Expected outcome: /w, /w/:workspace, /settings/tenants; create/rename/archive workspace; assign/remove business roles (owner only).
- Verification: e2e desktop and 360 px, axe light/dark, Bangla/English strings.
- Definition of Done: Flows F31/F32 pass; existing UI unchanged.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T118 — Assets, connections and connector vault

- Phase / priority / status: T2 / P0 / TODO
- Dependencies: T115, T113
- PRD: R47
- Expected outcome: Store asset, connection with read scope, connector_keys ciphertext (ADR14), last4 display, health, revoke.
- Verification: Tests: key never returned/logged/exported; write key refused where detectable; revoke stops calls; foreign tenant cannot see the asset.
- Definition of Done: F33/F35 pass with a fixture store.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T119 — WooCommerce read-only client (mocked upstream in CI)

- Phase / priority / status: T3 / P0 / TODO
- Dependencies: T118
- PRD: R48
- Expected outcome: Allowlisted GET client, pagination, timezone, refunds; private-address and cross-origin redirect refusal.
- Verification: Unit/integration against synthetic fixtures; no real store in CI.
- Definition of Done: Fixture results exact; refusal cases covered.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T120 — Metric snapshots (deterministic computations)

- Phase / priority / status: T3 / P0 / TODO
- Dependencies: T119
- PRD: R49
- Expected outcome: metric_snapshots with sources, counts, input hash, freshness.
- Verification: Fixture stores → exact figures; input hash stable; boundary and partial cases shown.
- Definition of Done: Numbers reproducible from fixtures.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T121 — Verified report (numbers, optional AI explanation through the egress gate)

- Phase / priority / status: T3 / P1 / TODO
- Dependencies: T120
- PRD: R49, R51
- Expected outcome: Report view; explanation only with a P2-approved endpoint; aggregates only, no customer fields; number checker.
- Verification: Tests: captured model input has zero customer personal fields; explanation with a foreign number rejected; no P2 endpoint → numbers only.
- Definition of Done: F34 passes; D9-06/D9-07 enforced.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T122 — Security and acceptance suite

- Phase / priority / status: T4 / P0 / TODO
- Dependencies: T121
- PRD: R44–R51
- Expected outcome: Isolation, auth, egress, injection, recovery and metric accuracy tests (audit gates G01–G05, G07, G10).
- Verification: Full suite plus existing suites green; mutation checks on the context chain.
- Definition of Done: All Revision 9 acceptance criteria evidenced.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
#### T123 — Owner-attended staging validation on a test store; nabiad.com only after separate approval

- Phase / priority / status: T5 / P1 / TODO
- Dependencies: T122 + owner
- PRD: R48, R49
- Expected outcome: Test store or fixture with a read key on staging; owner-attended report; evidence kept. A read-only check of nabiad.com needs a separate approval (D9-05).
- Verification: Owner-attended run, screenshots, report numbers compared with the store's own totals.
- Definition of Done: Owner acceptance recorded.
- Evidence / blockers: Deployment needs the separately required authorization. Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval).
### 2026-11-10 follow-ups outside Revision 9 (owner decisions D9-09, D9-10, D9-11)
#### T124 — Near-term proposal: personal Projects/folders, move chat, project instructions, chat organisation

- Phase / priority / status: S / P1 / DONE
- Dependencies: —
- PRD: D9-09 (planned proposal P9-A)
- Expected outcome: Approval-ready proposal (scope, schema impact, UI, tests, risks) in a docs file; must not be deferred indefinitely.
- Verification: Document review by the owner.
- Definition of Done: Owner decision recorded.
- Evidence / blockers: 2026-11-11 proposal written: docs/PROJECTS_PROPOSAL.md (R52–R55 proposed; two additive tables `projects` and `project_conversations` with composite ownership keys, no rebuild of `conversations`; API, context placement and budget for project instructions, UI, export v3, test plan, tasks T124a–T124d, 8 owner decisions). Verification is documentation only: `npm run lint` (Prettier) and `npm run secret-scan`. Owner decision recorded 2026-11-11 08:17: all 8 recommendations accepted (docs/APPROVAL_REGISTER.md) → DONE. Implementation follows as T124a–T124d (Priority 4), each with its own approval.
#### T125 — Mobile chat actions: sidebar long-press / ⋯ menu with rename, pin, archive

- Phase / priority / status: S / P1 / BLOCKED on the owner's Android acceptance (implementation approved 2026-11-11 09:23; code merged and automated checks green; Pin/Archive not in scope — need a migration)
- Dependencies: —
- PRD: D9-10
- Expected outcome: Long-press and ⋯ menu on conversations; rename (existing API); pin and archive (new fields need an additive migration — called out in the approval request).
- Verification: e2e at 360 px and desktop, axe, keyboard access; integration for new fields.
- Definition of Done: Menu works by touch and keyboard; no regression.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval). 2026-11-11 implemented (Rename and Delete only; Pin/Archive/Move prepared in the UI spec, not built). Files: web/src/components/OverflowMenu.tsx + .module.css (reusable panel: focus first item, arrows/Home/End, Tab closes, Escape/outside closes with focus back, opens upward when needed); web/src/app/AppShell.tsx (RecentRow: tap opens; contextmenu prevented → own panel for right-click, Android long-press and the context-menu key; 500 ms touch hold fallback cancelled by a 10 px move, click after a hold suppressed; Rename/Delete dialogs reused; open chat follows rename, deleting the open chat goes to /chat); AppShell.module.css (row layout, no link callout, ⋯ on hover/focus for pointer devices, always on touch); historyApi.ts `notifyConversationRenamed`; ChatPage.tsx listens for it. Tests (2026-11-11, container, Chromium 1243): new tests/e2e/sidebar-menu.spec.ts 19 passed, 3 project-skipped (desktop + 360 px: tap opens; ⋯ panel with exactly Rename/Delete, arrow keys, Escape returns focus; right-click default prevented and chat not opened; press-and-hold opens and the lifting tap does not navigate; a moving finger does not open; rename updates the list and the open chat title; delete with Cancel focused, deleting the open chat returns to /chat; rename conflict keeps the typed title with Reload; axe light/dark no serious violations, no horizontal overflow; last row opens upward). Mutation checks (each reverted): contextmenu not prevented, click not suppressed after a hold, move not cancelling, no focus return on Escape, open chat title not updated, no navigation after deleting the open chat, panel not opening upward — all 7 caught. Regression: five existing specs (a11y-visual, history-sync ×3, security) found two buttons with the same name once the sidebar shows ⋯ on desktop; their locators now scope to the main landmark (chat-export too); product behaviour unchanged. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 404 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run test:e2e` 365 passed + 6 skipped before the locator fix (5 failures were the duplicate-name locators), the four affected specs then 41 passed + 1 skipped; integration unchanged (no Worker change). Not verified: real Android long-press (Gboard/Chrome), which the owner must confirm on the phone; until then the task stays BLOCKED, not DONE. 2026-11-11 22:20 owner's Android screenshots (staging): with ⋯ on every row the recent list became taller than the drawer; `.recent` had `flex: 1 1 auto; min-height: 0`, so it shrank and the rows painted over the account ("Owner") row at the bottom. Fix (PR after #55): `.recent { flex: 1 0 auto }` — it still pushes the account row down when short, never shrinks, and a long list makes the whole drawer scroll. Regression test in tests/e2e/sidebar-menu.spec.ts ("a long recent list never runs under the account row", 360×780 and 1440×700, 12 long Bangla titles: no row overlaps the account row, the account row is what is painted there, the last row is reachable) failed on the old CSS (rows 8 and 10 overlapped) and passes after. Checks 2026-11-11: lint clean; typecheck clean; unit 410; check:bundle OK; `npm run test:e2e` 410 passed + 6 skipped. The other screenshots (account menu opening upward over the list, the ⋯ buttons on each row) look as designed. Status unchanged: BLOCKED until the owner confirms on Android after this fix is deployed.


#### T126 — Mobile keyboard overlap and composer layout

- Phase / priority / status: S / P1 / BLOCKED on the owner's Android acceptance (implementation approved 2026-11-11 09:23 and 09:53; code merged and automated checks green)
- Dependencies: —
- PRD: D9-10
- Expected outcome: Composer and last message stay visible when the on-screen keyboard opens; composer growth does not cover controls.
- Verification: e2e with mobile viewport resize emulation; owner check on Android.
- Definition of Done: No overlap at 360 px; owner confirms on the phone.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval). 2026-11-11 implemented. Root causes: (1) Android Chrome 108+ and the installed PWA resize only the visual viewport for the keyboard by default, so `100dvh` and the composer's `position: sticky; bottom: 0` keep the full height and the model chip/Send row sits behind the keyboard, with a jump when it closes; (2) the text box could grow to a fixed 240 px, which on a 320 px phone with the keyboard open pushes Send off the visible area; (3) the safe-area bottom padding stayed while the keyboard covered the home indicator (blank band). Fixes: web/index.html viewport `interactive-widget=resizes-content`; web/src/lib/keyboardInset.ts (`--keyboard-inset` and `data-keyboard` from visualViewport for browsers that ignore the hint; 0 with resizes-content, threshold 80 px, rAF-throttled) installed in main.tsx; chat.module.css composer `bottom: var(--keyboard-inset, 0px)`, keyboard-open padding, text box `max-height: min(240px, 30% of visible height)`. IME: the composer already never sends during composition (`isComposing` or keyCode 229), unchanged. Tests (2026-11-11): unit tests/unit/keyboard-inset.test.ts 3 passed; new tests/e2e/mobile-keyboard.spec.ts 18 passed on desktop and mobile projects (viewport hint; resizes-content at 360×780→430 and 320×640→330 with multiline Bangla text: composer, text and Send inside the visible area, docked with no blank band, text kept; 40-line message scrolls inside a ≤30 % box at 320×330; resizes-visual fallback with a stand-in visualViewport: data-keyboard open, inset 350 px, composer inside 430 px, back down after close; attachment chip + streaming with Stop and model chip visible at 360×430; desktop 240 px ceiling; axe light/dark at 360×430). Mutation checks (each reverted, old behaviour restored): sticky bottom 0, fixed 240 px max-height, no viewport hint, inset not installed — all 4 caught. The resizes-content tests are regression coverage (a browser test cannot open a real keyboard); the fallback test reproduces root cause (1). Also fixed a race in the T125 rename e2e (fill before the dialog had filled the current title; seen twice under full-suite load: "পুরনো বাজেটনতুন…"), now waits for the value. Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 407 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run test:e2e` 387 passed + 6 skipped with the 1 race failure, the two specs then 37 passed + 3 skipped after the fix. Not verified: Gboard, Samsung Keyboard, a Bangla IME and the installed PWA on the owner's Android phone; status stays BLOCKED until then.
#### T127 — Scroll position after Send and when returning to a chat

- Phase / priority / status: S / P1 / BLOCKED on the owner's Android acceptance (implementation approved 2026-11-11; code merged and automated checks green)
- Dependencies: —
- PRD: D9-10 (T26 finding)
- Expected outcome: Conversation scrolls to the waiting state after Send in a long chat and restores position on return.
- Verification: e2e on a long synthetic chat.
- Definition of Done: Finding from the T26 acceptance closed.
- Evidence / blockers: Implementation PENDING APPROVAL (owner decision 2026-11-10: architecture approved; implementation, migration, Access change, deployment and paid activation each need a separate approval). 2026-11-11 implemented. Before: MessageList scrolled the last turn into view whenever the number of turns changed (also while the person was reading older messages), streaming text was not followed, and a reopened chat always jumped to the end. The T26 finding (no scroll to the waiting line after Send) could not be reproduced in headless Chromium — a check that restores the old behaviour passes the "opening" and "sending" tests — so its exact cause on the owner's machine is not proven; the new code scrolls the page to its end (which includes the composer) instead of aligning the last turn, and real-device acceptance must confirm it. Files: web/src/features/chat/chatScroll.ts (pure decisions: near-bottom 80 px, restore target, stored-value validation), useChatScroll.ts (restore once per conversation after it is loaded; jump on a new turn; follow streaming, resizes, keyboard and ResizeObserver growth only at the latest; short re-apply of a saved position while the page grows; per-conversation memory + sessionStorage with try/catch, last 50), ChatPage.tsx wiring and the latest button via Composer `aboveSlot`, MessageList.tsx old effect removed, Icon `arrowDown`, chat.module.css `.composerAbove`/`.jumpLatest`, strings bn/en `chat.scrollLatest`. Tests (2026-11-11): unit tests/unit/chat-scroll.test.ts 3 passed; new tests/e2e/chat-scroll.spec.ts 18 passed on desktop and mobile (opening a long chat shows the latest above the composer; sending from the top jumps to the waiting line and the answer; an answer arriving while reading older messages does not move the page and the button appears, then works; returning restores the reading position, a chat left at the latest stays at the latest; new turns since leaving open at the latest; keyboard open/close at the latest keeps it in view; button by keyboard at 320 px with no overflow; axe light/dark with the button). Mutation checks (each reverted): no jump on send, follow while reading, no restore, restore despite new turns, no resize/growth follow, no button — all caught. Found and fixed during QA: (a) after loading, content that grows without a scroll event could leave the newest lines under the composer → ResizeObserver follow; (b) a tried `scroll-padding-top` on <html> made opening the mobile drawer move the page and broke restore → removed; (c) the T126 keyboard axe test now checks target-size separately (answer buttons partly under the sticky header at some scroll offsets were reported as too small; composer controls asserted ≥ 44 px). Full: `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 410 passed; `npm run build` ok; `npm run check:bundle` OK; `npm run test:e2e` 406 passed + 6 skipped. Not verified: real Android scrolling, keyboard and PWA; status stays BLOCKED until the owner confirms.
#### T128 — Design and security review: password/card/credential protection in plain Chat

- Phase / priority / status: S / P0 / DONE
- Dependencies: T103 (DONE)
- PRD: D9-11, R36
- Expected outcome: Design document: server-side P3 detection before egress, false-positive handling (owner can confirm 'not a secret' without the value being logged), clear warning, nothing silently transmitted or logged; test plan.
- Verification: Security review of the design; owner decision.
- Definition of Done: Design approved or changed by the owner; implementation is a separate task after approval.
- Evidence / blockers: 2026-11-11 design written: docs/CHAT_SECRET_PROTECTION_DESIGN.md (two tiers on the T103 detector — Block for API keys, private keys and bearer tokens; Confirm for card, password and account numbers with a hash-bound "not a secret" override; client advisory check plus authoritative server check before any insert; draft kept; attachments, retry, memory and project instructions covered; Block-tier history excluded from context; metadata-only logs; threat table, false-positive corpus targets, tests, tasks T128a–T128c, 7 owner decisions). Verification is documentation only: `npm run lint` (Prettier) and `npm run secret-scan`. Owner decision recorded 2026-11-11 08:17: all 7 recommendations accepted, no off switch for anyone (docs/APPROVAL_REGISTER.md) → DONE. Implementation follows as T128a–T128c (Priority 3), each with its own approval.
### Implementation tasks from the approved designs (added 2026-11-11)

Order set by the owner on 2026-11-11: Priority 1 T44a; 2 T125–T127; 3 T128a–T128c; 4 T124a–T124d; 5 T112–T123.

#### T128a — Secret protection: shared tiers, mask function, server enforcement in turns, retry and history

- Phase / priority / status: S / P1 / DONE (code, migration file and automated checks; 0023 not applied on staging)
- Dependencies: T128
- PRD: D9-11; CHAT_SECRET_PROTECTION_DESIGN.md §3–§7
- Expected outcome: Block/Confirm tiers, maskSecrets, check before insert (SECRET_BLOCKED / SECRET_CONFIRM_REQUIRED), hash-bound override, Block-tier history excluded. The `secret_override` metadata column needs migration approval.
- Verification: Unit (tiers, mask, corpus, fuzz), integration (no rows written, no quota attempt, captured request clean, logs clean, owner = member).
- Definition of Done: Verification green, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner 2026-11-11: implementation needs its own approval showing scope, dependencies, risk, tests and rollback. 2026-12-14 approved on a decision card ("হ্যাঁ, code আর migration file"; docs/APPROVAL_REGISTER.md). DONE: shared/router/secretGuard.ts (SECRET_TIERS, secretTier, detectAll, secretTextHash, evaluateSecrets, blockedHistory), maskSecrets in shared/router/dataClass.ts; worker/src/api/turns.ts checks text and attachment texts before replay, paid confirmation and reservation (422 SECRET_BLOCKED / SECRET_CONFIRM_REQUIRED with kinds and counts only); worker/src/validation/turns.ts parses `secret_override`; migrations/0023_turn_secret_override.sql and reserveTurn store the confirmed kinds; worker/src/services/context.ts skips Block-tier history (`secret_history_omitted` on the completed event and in logs); error catalog, en/bn error strings, log fields; TRD "T128a implementation", Schema, RUNBOOK §3 and Revision 9/Projects migration numbers (now from 0024) synchronized. Checks (2026-12-14, Node 22): `npx vitest run tests/unit/secret-guard.test.ts tests/unit/data-class.test.ts` 23/23; `tests/integration/secret-protection.test.ts` 9/9 (Block: no turn, attachment, usage, account bucket, lease or revision written, no provider call, no echo in body or logs; Block not overridable; Confirm without/wrong hash/extra kind refused and exact hash accepted with `["card_number"]` stored; malformed override 400; attachment hits; retry re-checked; history with a key skipped and absent from the captured provider request; member identical; 0023 CHECK); mutation checks (server check disabled → 6 of 9 fail; history skip disabled → 1 fails); `npm run lint` OK; `npm run typecheck` OK; `npm run test:unit` 45 files / 439 passed; `npm run test:integration` 46 files / 590 passed. e2e left to CI (only locale strings changed in web). Rollback: revert the commit; 0023 is additive and harmless to older code (RUNBOOK §3). Staging apply of 0023 needs the owner's backup and deploy (RUNBOOK §7). Next: T128b (composer panel), T128c, then T133.
#### T128b — Secret protection: composer warning panel, Mask, Not a secret, e2e and axe

- Phase / priority / status: S / P1 / DONE 2026-12-14 (code and tests on PR #59; not deployed)
- Dependencies: T128a
- PRD: D9-11
- Expected outcome: Inline panel with role=alert, Mask/Edit/confirm, draft kept on error.
- Verification: e2e desktop and 360 px, axe light/dark, Bangla/English.
- Definition of Done: Verification green, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner 2026-11-11: implementation needs its own approval showing scope, dependencies, risk, tests and rollback. 2026-12-14 the owner asked for T128b in this thread (docs/APPROVAL_REGISTER.md). DONE: web/src/features/chat/secretWarning.ts (checkOutgoing, fromServer, canConfirm, buildOverride, outgoingKey) and SecretWarning.tsx (alert component, Mask/Edit/Not a secret/Cancel, Escape, focus on Mask); ChatPage.tsx checks before the provider notice and before a conversation is created, masks text and attachment texts on the device without sending, binds "Not a secret" to the exact text and files, closes the panel on any change, opens it on a server SECRET_* answer and keeps the draft; web/src/lib/api.ts validates SECRET_* details (kinds and counts only); useAttachments.rewriteTexts; en/bn strings; chat.module.css (tokens only); UI spec "Secret warning panel"; TRD T128b note. Checks (2026-12-14, Node 22, local Chromium via E2E_CHROMIUM_PATH): `npx vitest run tests/unit/ui/secret-warning.test.ts` 7/7 (Block never confirmable even when forged or server-mixed; override hash equals the server's and is accepted only for the exact message; key changes on any text/file change; malformed details refused); `npx playwright test tests/e2e/secret-warning.spec.ts` 20/20 (desktop and mobile projects: key → Block panel, no confirm, no request, Mask then Send sends masked text without override; card → confirm sends `secret_override` with a 64-hex hash and a masked title; typing, attaching, Edit, Cancel, Escape; key in an attached file masked in the file text; server 422 Block keeps the draft; malformed details open no panel; 360 px bn/en × light/dark: axe wcag2a–22aa no serious/critical, no horizontal overflow, 44 px buttons fully visible, composer below the panel; desktop English); `npm run lint` OK; `npm run typecheck` OK; `npm run test:unit` 46 files / 446 passed; `npm run test:integration` 46 files / 590 passed; `npm run check:bundle` OK; full `npx playwright test` 430 passed, 6 skipped. Screenshots: project files t128b/. T128a CI: `verify` passed on 7b8b85b (https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49272562747). Rollback: revert the commit (web only; the server check from T128a still refuses secrets). Not in T128b: paste-time check, export marker for turns sent after a warning, a meta line for `secret_history_omitted` (follow-ups). Next: T128c.
#### T128c — Secret protection: memory and project instructions

- Phase / priority / status: S / P1 / DONE for current Memory scope (2026-12-14), project instructions follow T124b
- Dependencies: T128a
- PRD: D9-11
- Expected outcome: Memory profile/notes and (after T124b) project instructions refuse Block and Confirm kinds.
- Verification: Integration and e2e.
- Definition of Done: Verification green, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner approved code and tests. Profile, create, edit, Chat save, legacy context and atomic backup import covered. Local workerd + D1 integration 596 passed across the suite. Playwright memory and composer specs 36 passed using Chromium 158 and both viewports. [CI](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49349446678) and [Security](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49349447392) on the code revision of [#62](https://github.com/ruhulaminrevens/RAR-AI/pull/62). No remote changes.
- Earlier record: Owner 2026-11-11: implementation needs its own approval showing scope, dependencies, risk, tests and rollback.

#### T124a — Projects: schema (projects, project_conversations), API, move route, list filter

- Phase / priority / status: S / P1 / TODO — PENDING per-task approval
- Dependencies: T125, migration approval
- PRD: R52–R53; PROJECTS_PROPOSAL.md §3–§4
- Expected outcome: Two additive tables with composite ownership keys; routes of §4.
- Verification: Integration incl. cross-person matrix and populated-DB migration parity.
- Definition of Done: Verification green, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner 2026-11-11: implementation needs its own approval showing scope, dependencies, risk, tests and rollback.
#### T124b — Projects: project instructions in context and provider notice

- Phase / priority / status: S / P1 / TODO — PENDING per-task approval
- Dependencies: T124a
- PRD: R54
- Expected outcome: Labelled block within contextMaxChars. Apply T128c to project instructions before saving and before including legacy instructions in context. Test both tiers, import and absence of any override.
- Verification: Unit placement/budget; e2e captured request.
- Definition of Done: Verification green, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner 2026-11-11: implementation needs its own approval showing scope, dependencies, risk, tests and rollback.
#### T124c — Projects: sidebar section, project page, move dialog, composer chip, delete dialog

- Phase / priority / status: S / P1 / TODO — PENDING per-task approval
- Dependencies: T124a, T125
- PRD: R55
- Expected outcome: UI per PROJECTS_PROPOSAL.md §6.
- Verification: e2e desktop/360 px, axe.
- Definition of Done: Verification green, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner 2026-11-11: implementation needs its own approval showing scope, dependencies, risk, tests and rollback.
#### T124d — Projects: export/import v3 and single-chat export header

- Phase / priority / status: S / P1 / TODO — PENDING per-task approval
- Dependencies: T124a
- PRD: R55
- Expected outcome: schema_version 3; v2 still imports.
- Verification: Round trip, atomic failure.
- Definition of Done: Verification green, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner 2026-11-11: implementation needs its own approval showing scope, dependencies, risk, tests and rollback.

## Revision 9 traceability matrix

| Requirement / decision | Flow | UI | Data | Tasks |
|---|---|---|---|---|
| R44 Tenants and workspaces (D9-02) | F31 | Business group, workspace switcher | tenants, tenant_memberships, business_workspaces | T112, T114, T117 |
| R45 Server-side context (D9-01, D9-03) | all F31–F35 | not-found / no-permission states | composite keys | T115, T122 |
| R46 Roles and tiers (D9-03) | F32 | workspace members | workspace_roles | T114, T115, T117 |
| R47 Assets and connections (D9-04) | F33, F35 | asset status badge | assets, connections, connector_keys | T118 |
| R48 Read-only WooCommerce (D9-04, D9-05) | F33 | — | — | T113, T119, T123 |
| R49 Verified report (D9-06, D9-07) | F34 | number cards, AI explanation block | metric_snapshots | T120, T121 |
| R50 Audit (D9-08) | F31–F35 | — | audit_events | T116 |
| R51 Egress (D9-06, D9-07) | F34 | numbers-only note | egress_records | T121, T122 |
| D9-09 Projects/folders | — | — | — | T124 |
| D9-10 Mobile UX | — | — | — | T125–T127 |
| D9-11 Chat secret protection | — | — | — | T128 |
| D9-12 Presets/skills | — | — | — | later revision (no task) |
| Part B Agent access | — | — | — | T44a, then T44 Part B |

Status at a glance (2026-11-11): Verified — staging at migration 0022 with Worker 17de1ec1 (2026-11-10), T25 drill data checks MATCH; Assumption — every WooCommerce API detail and the Cloudflare behaviours listed in the Service Auth report; Blocked — T44 Part B (Access security decision), T105 (live run); Pending approval — implementation of T44a and T112–T127 (T124 and T128 documents may be written now).


## Milestone A-release — audit findings of 2026-11-13 (docs/AUDIT_2026-11-13.md)

The owner supplied a deep source audit on 2026-11-13 (baseline f2321d0) and asked to complete the project along it. The audit's own constraint stays in force: its order is technical sequencing, not blanket permission — database migrations, Cloudflare dashboard changes, deployments, paid activation and real-device acceptance each still need the owner (docs/APPROVAL_REGISTER.md). Mapping of findings to tasks:

| Finding | Task(s) | State |
|---|---|---|
| RAR-P0-01 Chat secret egress | T128a–T128c | T128a DONE 2026-12-14 (server enforcement; not deployed); T128b DONE 2026-12-14 (composer panel; not deployed); T128c DONE for Memory, project integration follows T124b |
| RAR-P0-02 Agent/Router dispatch without the P3 gate | T133 | DONE (text dispatch checks) |
| RAR-P0-03 Service Auth live validation | T44a live gates G-A1–G-A6, RUNBOOK §6 step 4 | BLOCKED on the owner's dashboard step |
| RAR-P0-04 Windows ↔ Android acceptance | T44 Part B, T45–T47 | BLOCKED on RAR-P0-03 and the Agent staging deployment |
| RAR-P1-01 smoke not fail-closed | T129 | DONE |
| RAR-P1-02 no CI proof for the deployed commit | T130 | DONE (2026-12-14) |
| RAR-P1-03 rollback table stale (0011 vs 0022) | T131 | DONE (2026-12-14) |
| RAR-P1-04 Android acceptance of T125–T127 | T125–T127 | BLOCKED on the owner's checks (drawer, keyboard and latest-button confirmed by screenshots 2026-11-11; long-press, no-jump and restore still open; "Loading free models…" seen for an unknown time — open question) |
| RAR-P1-05 no dependency/SAST/SBOM checks in CI | T132 | DONE (CI and security jobs) |
| RAR-P2-01 large files | T134 | TODO (after Release A) |
| RAR-P2-02 no real-user performance samples | T135 | TODO (after Release A) |
| RAR-P2-03 README counts, version 0.0.0, no release notes | T136 | TODO (with the Release A checklist) |

#### T129 — Deploy smoke check fails closed

- Phase / priority / status: A-rel / P1 / DONE
- Dependencies: —
- PRD: N05 release safety; audit RAR-P1-01
- Expected outcome: The post-deploy smoke passes only on a redirect to the configured Access team domain; any other status, content, redirect target, timeout or DNS failure exits 1 as FAILED or UNVERIFIED; `--smoke-only` re-checks without deploying.
- Verification: Unit status matrix, fake-fetch retries, the real script as a process; mutation checks.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: 2026-11-13 DONE. Before: scripts/safe-deploy.mjs failed only on HTTP 200 containing "data"; 404/500/503/401 printed "smoke OK" and a network error only warned and exited 0. Now: scripts/lib/deploy-smoke.mjs (`classifySmoke`, `runSmoke`: 10 s timeout, 3 attempts for network errors and 5xx, a received leak is never retried into a pass), safe-deploy.mjs step 5 exits 1 with FAILED/UNVERIFIED and says the version is deployed but unconfirmed; new `--smoke-only` and `npm run smoke:staging`; RUNBOOK §8. Tests: tests/unit/deploy-smoke.test.ts 8 passed (302/303/307 to the team domain pass; 200 data, 200 HTML, 200 empty, 401, 403, 404, 429, 500, 503, redirect to another host, look-alike host, other team, http, missing or relative Location, bad config all fail; timeout and DNS → UNVERIFIED after 3 attempts; error then correct answer passes; leak not retried; persistent 503 fails; the real script with an unreachable host exits 1 with "smoke UNVERIFIED"; config without the team domain exits 1). Mutation checks (each reverted): 401 accepted, any redirect accepted, network error treated as OK, script exiting 0 on failure — all 4 caught. `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 418 passed; `npm run secret-scan` clean. Not verified: the real staging answer (expected: 302 to the team domain, as seen on 2026-11-10); the owner can run `npm.cmd run smoke:staging` — it changes nothing.
#### T130 — Deploy only a commit whose GitHub CI passed

- Phase / priority / status: A-rel / P1 / DONE (code and automated checks; branch claude/project-thread-injs66, CI on the PR)
- Dependencies: T129
- PRD: audit RAR-P1-02
- Expected outcome: safe-deploy reads the check runs of HEAD from the public GitHub API and refuses when they are missing, pending or failed.
- Verification: Unit with fake responses; process test.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: 2026-12-14 DONE (no cloud change, nothing deployed). Owner said "ধাপ 2 শুরু করো" in the AAB plan thread (T130–T132 were already approved on 2026-11-13). Before: safe-deploy only printed "Make sure GitHub CI for it is green." Now: scripts/lib/ci-gate.mjs (`classifyChecks`, `checkCi`, `repoFromRemote`) reads `GET /repos/{owner}/{repo}/commits/{sha}/check-runs` for HEAD without a token; it passes only when at least one run exists, all runs are completed, none ended other than success/skipped/neutral and the required job `verify` succeeded; no runs, pending, failure/cancelled/timed_out/action_required, a partial list, 403/429/5xx, 404, unreadable JSON, timeout or DNS error refuse (exit 1, "STOPPED — CI gate <code>"). safe-deploy step 1 runs it after the origin/main check (also in --dry-run); new `--ci-only`; `--allow-dirty` skips it and says so. Test hook RAR_CI_GATE_TEST_API accepts only http://127.0.0.1:<port>. Checks: `npx vitest run tests/unit/ci-gate.test.ts tests/unit/deploy-smoke.test.ts` 15/15; mutation checks (pending check removed, required-job check removed) each made the suite fail; `npm run lint` OK; `npm run typecheck` OK; `npm run test:unit` 44 files / 425 tests passed. Rollback: revert the commit; deploys then fall back to the printed reminder. GitHub CI `verify` green on e4ac9ca (PR #59): https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49270096914
#### T131 — Rebuild the rollback compatibility table for migrations 0012–0022

- Phase / priority / status: A-rel / P1 / DONE
- Dependencies: —
- PRD: audit RAR-P1-03
- Expected outcome: RUNBOOK §3 lists, per live schema level, which commits can run on it, from the migration files and Plan deploy records.
- Verification: Documentation check against migrations/ and the Plan.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: 2026-12-14 DONE (documentation only). docs/RUNBOOK.md §3 now lists live schema 0022 (live since 2026-11-10, Worker 17de1ec1): versions from 31971e7 (T96b) or later are the tested rollback targets; d1e9b9f–31971e7 is marked analysis only (0022 keeps columns and widens the provider CHECK); older code is not supported without a database restore. Added a per-migration table (0012–0022 → adding commit and change), derived with `git log --diff-filter=A -- migrations/<file>` and a grep of each file's DDL; `git merge-base --is-ancestor 31971e7 HEAD` true and no migration after 0022 on main. Rollback: revert the RUNBOOK edit. GitHub CI `verify` green on e4ac9ca (PR #59): https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49270096914
#### T132 — CI security checks: dependency audit, dependency review, CodeQL, SBOM, history secret scan

- Phase / priority / status: A-rel / P1 / DONE 2026-12-14
- Dependencies: —
- PRD: audit RAR-P1-05
- Expected outcome: CI jobs added; findings triaged in the Plan.
- Verification: CI run links.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: [#61](https://github.com/ruhulaminrevens/RAR-AI/pull/61) [CI](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49348167966) and [Security](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49348168223) passed. Standard ubuntu-latest runners on the public repository. Runtime and full npm audits found zero advisories locally. GitHub dependency graph API returned 403, so the PR job reviews changed lock entries, registry and SHA-512 integrity against the base commit. CodeQL analyzes JS/TS. The CycloneDX inventory is retained for 7 days. History scan found one synthetic fixture (old crypto-gate.test.ts, replaced in 766f653). Only line 17 in that exact historical blob is exempt. No credentials printed.
- Earlier record: Changes .github/workflows; no cost expected on a public repository (to be confirmed in the task). 2026-12-14 partial triage (status stays TODO; no CI job added): `npm audit` on main ba01781 found 14 dev-only advisories (1 critical cross-spawn, 4 high wrangler/miniflare/ws/@cloudflare/vitest-plugin, 9 moderate eslint/typescript-eslint); `npm audit --omit=dev` 0. With owner approval the pins were raised to wrangler 4.173.1, @cloudflare/vitest-plugin 1.11.3, eslint 10.17.0, typescript-eslint 8.75.0 (cross-spawn 7.1.2 via lockfile) and TRD versions synchronized; `npm audit` then 0. Local checks after the upgrade: secret-scan, lint, typecheck pass; test:unit 418 passed; test:integration 581 passed; build and check:bundle OK; test:e2e 410 passed, 6 project-skipped. GitHub Actions did not start on this date (account billing block), so CI evidence is pending.

#### T133 — P3/egress guard on the Agent broker and approved Router dispatch

- Phase / priority / status: A-rel / P0 / DONE 2026-12-14 (code and tests)
- Dependencies: T128a
- PRD: audit RAR-P0-02; CLAUDE.md rule 27
- Expected outcome: Agent model calls and Router dispatch refuse P3 content (including untrusted tool output) before the network.
- Verification: Integration with fixture secrets in prompt and tool text: no provider call, task state consistent.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: Owner approved strict P3 text protection before Agent and Router requests. [CI](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49349446678) and [Security](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/49349447392) on the code revision of [#62](https://github.com/ruhulaminrevens/RAR-AI/pull/62). The broker refuses before registry access, reservation or model lease. The Companion stops without retry. 17 targeted integration tests passed across task-model and egress-gate, including untrusted file text, prior replies, quoted fields, zero attempts, unchanged fence and matching P2 approval. No new provider, migration or live execution.
- Earlier record: Separate from the Chat design; scope to be shown to the owner first.

#### T134 — Incremental extraction from ChatPage.tsx and repositories/turns.ts

- Phase / priority / status: Post-A / P2 / TODO
- Dependencies: Release A
- PRD: audit RAR-P2-01
- Expected outcome: Hooks and modules extracted without API change.
- Verification: Existing suites green.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: After Release A.
#### T135 — Privacy-safe performance indicators

- Phase / priority / status: Post-A / P2 / TODO
- Dependencies: Release A
- PRD: audit RAR-P2-02
- Expected outcome: Baseline and thresholds for first token, API p95, error rates.
- Verification: Measured report.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: After Release A.
#### T136 — Release notes, version and CI-derived test totals

- Phase / priority / status: A-rel / P2 / TODO
- Dependencies: Release A acceptance
- PRD: audit RAR-P2-03
- Expected outcome: Version, changelog and README numbers from CI artifacts.
- Verification: Release checklist.
- Definition of Done: Verification green on CI, evidence recorded here, rollback note in the PR.
- Evidence / blockers: With the Release A sign-off.

## Revision4 documentation quality record

27requirements,75atomic implementation tasks,14specialist responsibilities. Source report's18phase consolidation does not delete existing19phase detailed coverage. Static file/link/ID/dependency checks are documentation checks only. All implementation tasks TODO;no source code,package installation,SQL migrations,real research/model calls,paired device setup or deployment executed. Official Perplexity retrieval attempts returned tool errors;its current API prices/entitlement/endpoint are expressly unverified and integration disabled. Core public-web research depends on existing egress/isolation gates and needs no Perplexity account.

2026-10-30:Revision4 updates all six architecture docs and root guidance for Research & Intelligence,source-backed claims,citation timestamps/conflicts and optional research-provider gating. Main-branch publication authorized;app implementation remains unstarted.

2026-10-30 (implementation start): Owner authorized implementation. T00 gate register added to 04_TRD.md; G2 split into child T00b. T01-T04 completed with executed evidence above. Decisions recorded: Node 26.13.0, TypeScript 6.0.3 (TS 7 blocked by typescript-eslint peer range), @cloudflare/vitest-plugin replaces the deprecated vitest-pool-workers, compatibility_date 2026-10-23, run_worker_first=true, migration 0005 implemented within T03, x-request-id header. Next eligible: T00b (owner), then T05.

2026-10-31 (staging): T00b and T05 DONE after the first authorized staging deploy; owner login verified on Windows and Android, unauthenticated request redirected by Access, logout verified. Next eligible: T06. Private account identifiers stay outside the repository.

2026-10-31 (T06): /me and settings persistence implemented and verified locally (22 integration tests). Staging redeploy is an owner step on the Windows PC. Next eligible: see the first TODO task whose dependencies are DONE.

2026-10-31 (T07): conversation create/list/read implemented and verified locally (31 integration tests). Next eligible: T08.

2026-10-31 (T08): rename/delete with revision and live-generation guards verified locally (24 integration tests). Next eligible: T09.

2026-10-31 (T09): free-only model registry and GET /models verified with mocked upstream. Next eligible: T10.

2026-10-31 (T10): turn reservation, stale recovery and local quota verified locally (23 integration tests). Next eligible: T11.

2026-10-31 (T11): provider streaming adapter and context assembly verified with mocked upstream (30 unit tests). Next eligible: T12.

2026-10-31 (T12): generation finalization, status and cancel verified locally (21 integration tests, mocked upstream). Next eligible: T13.

2026-10-31 (T13): consistent JSON export verified locally (6 integration tests). Next eligible: T14.

2026-10-31 (T14): validated atomic import and storage admission verified locally (30 integration tests). Backend Chat API phase (T06-T14) complete; staging re-verification belongs to T21. Next eligible: T15.

2026-10-31 (T15): tokens, locale dictionaries, safe Markdown and shared controls verified at unit level (41 tests). Next eligible: T16.

2026-10-31 (T16): app shell, routing and auth lifecycle verified with Playwright (27 e2e tests). Next eligible: T17.

2026-10-31 (T17): model picker, composer and streamed message UI verified with Playwright (24 e2e tests across two viewports). Next eligible: T18 (T20 also eligible).

2026-10-31 (T18): history, search and multi-device reconciliation verified with two browser contexts (16 e2e tests). Next eligible: T19, T20.

2026-10-31 (T19): settings and backup preview/import/export UI verified with Playwright (20 e2e tests). Next eligible: T20.

2026-10-31 (T20): installable PWA and public-only offline shell implemented; automated checks pass, manual Windows/Android install pending on staging. Next eligible: T21 (security/integrity regression) after the owner redeploys staging.

2026-10-31 (T20): Android install verified after the manifest credentials fix; Windows installed app verified. Milestone A Chat usable on staging. Next eligible: T21.

2026-10-31 (T21): security and integrity regression suite plus OWASP Top 10:2025 audit; one Medium finding (logging) fixed. Next eligible: T22 (design upgrade proposal awaits owner approval).

2026-10-31 (revision5): Owner chose design direction 1 (হালখাতা) on the design canvas without the double margin rule, and approved voice dictation, document attachments (txt/md/csv/PDF/docx/xlsx), gated image/camera input and owner-controlled memory. PRD R28–R31 and non-goals, AppFlow F18–F21, UI Spec Revision5, TRD ADR09, Schema revision5 and tasks T76–T82 added; T22 now includes the redesign; T23 depends on T82. Proposed defaults (browser extraction, images not stored, memory saved only by owner, 32,000/48,000 character budgets) await owner confirmation. The re-supplied Final_Complete_AI_Project_Report.html is candidate input only and is not committed. Documentation change only; no code executed. Next eligible: T22 and T76.

2026-10-31 (revision6): After the impact was explained, the owner approved replacing the absolute free-only rule for Chat with an opt-in, budget-capped paid fallback: free first; ask and auto modes both selectable; keys entered in the app's admin panel and stored encrypted; Chat only (Agent/Team stay free-only); limits fully owner-configurable, paid off by default. PRD R32/R03/N06, AppFlow F22–F23, UI Spec Revision6, TRD ADR10, Schema revision6, CLAUDE.md rules 8/9 and tasks T83–T87 updated; T23 depends on T87. OpenRouter's official limits page (read 2026-10-31) states free-model daily limit 50, or 1,000 after at least 10 credits purchased, and per-key credit limits returning 402 when exhausted. Documentation change only. Next eligible: T22, T76, T83.

2026-10-31 (revision7): After the impact was explained, the owner approved invited family members: Gmail sign-in through Access (Google main, email code alternative) limited to listed addresses, members Chat now and Agent on their own computers later (T94), owner-set daily share of the free pool, owner sees usage counts only and never members' content, no public signup. PRD R33–R34 and A1/R01 notes, AppFlow F24–F25, UI Spec Revision7, TRD ADR11, Schema revision7, CLAUDE.md rules 7/10/14 and tasks T88–T92, T94 added; T23 depends on T92. T93 is intentionally unused. Documentation change only. Next eligible: T22, T76, T83, T88.

2026-10-31 (T22): approved হালখাতা redesign applied and accessibility/responsive checks automated (axe light/dark at 1440/360, 320px reflow, 200% zoom, keyboard menu). Owner staging review and manual screen-reader pass pending. Next eligible: T76, T83, T88 (gates), then T77–T81.


2026-10-31 (owner feedback from Android screenshots): a model answered "knowledge cutoff September 2023" and another denied being RAR-AI. Fixed now: the Chat system instruction includes the current Asia/Dhaka date, forbids presenting the training cutoff as today and gives a consistent RAR-AI identity; the mobile composer no longer squeezes the Free badge or shows the busy text beside Stop. Checks: `npm run lint` pass, `npm run typecheck` pass, `npm run test:unit` 121 passed, `npm run test:integration` 228 passed, `npm run test:e2e` 105 passed, 3 project-skipped. The owner asked for Gemini, Grok and other newer free providers: T95 (Gemini free tier) and T96 (Groq) added before T23; Grok has no official free tier, so it stays a possible paid provider under R32. Next eligible: T95, T76, T83, T88.

2026-10-31 (T95): Gemini free-tier adapter for Chat implemented and verified with mocks (unit 137, integration 235, e2e 107 passed). Daily caps are now per provider (OpenRouter ≤45, Gemini owner-set ≤250) with the 10/minute cap shared; this supersedes the T10 note that day attempts are summed across providers. Owner key and staging call pending. Next eligible: T96, T76, T83, T88.

2026-10-31 (T96): Groq free-plan adapter for Chat implemented and verified with mocks (unit 142, integration 239, e2e 107 passed). Owner key and staging call pending. Next eligible: T76, T83 (T88 needs the owner's dashboards).

2026-10-31 (T76): revision5 gates recorded (libraries pinned and audited, speech partial, Gemini free image input verified by contract, Workers AI candidate only, D1 estimate); owner confirmed the defaults. Next eligible: T77 (memory backend), T79 (voice), T80 (documents), T83.

2026-10-31 (T77): memory backend done (migration 0006, API, settings flag, context block, backup v2). The staging deploy script now applies D1 migrations first. Next eligible: T78 (memory UI), T79 (voice), T80 (documents), T83.

2026-10-31 (T78): memory UI done (memory page, Save to memory dialog, indicator; e2e 121 passed). Next eligible: T79 (voice), T80 (documents), T83.

2026-10-31 (T79): voice dictation done with mocked recognition (unit 153, e2e 139 passed); owner device check of Bangla accuracy is open. Next eligible: T80 (documents), T81 (image), T83.

2026-10-31 (T80): document attachments done (unit 177, integration 278, e2e 177 passed); staging deploy will apply migration 0007. Next eligible: T81 (image input, Gemini first), then T82; T83 also eligible.

2026-10-31 (T81, T83, T88): image input done (unit 185, integration 306, e2e 199 passed); T83 paid-fallback gates all verified; T88 partial — the ADR11 migration method is BLOCKED (silent data loss on local D1) and a safe full-rebuild method awaits owner approval; Google/email-code sign-in steps wait for the owner. Next eligible: T82 (revision5 regression), T84 (key vault).

2026-10-31 (T82, T84, T88): revision5 regression done (notice wording fixed); key vault and admin key API done; owner approved the full dependent-table rebuild for T89 (docs synchronised) and received the T88 dashboard checklist. Next eligible: T85 (paid policy and routing), T23; T89 after the owner's T88 sign-in checks.

2026-11-06 (revision8): After the impact was explained in the "RAR-AI Router Roadmap" document (revision 2, corrected with the owner-supplied ChatGPT audit and re-checked against official Anthropic, Google, OpenAI and OpenRouter pages), the owner approved the multi-AI Router ("Ok … sei bhabe RAR AI project er kaj suru korun", 22:34 Asia/Dhaka): official API keys only, no subscription credentials; data classes P0–P3; owner-approved sequential Router plans; evidence-based model choice; tickets with follow-ups; cross-provider review; deterministic numbers. Four locked rules change only after their gates (paid providers beyond OpenRouter Chat, multi-model plans, paid Agent/Team inference after T109, Team stays sequential). PRD R35–R41, AppFlow F26–F29, UI Spec revision8, TRD ADR12, Schema revision8, CLAUDE.md rules 9/14/18/19 and new 26–28, tasks T97–T110. Open owner decisions: first paid provider and monthly caps (before T99–T102 live use). Documentation change only. Next eligible: T28 (phone→PC first) and T97.

2026-11-06 (revision8.1): The owner asked whether personal subscriptions could still be used; after the explanation (no subscription sign-in by RAR-AI; manual handoff allowed) the owner set the order "RAR AI > Free API > subscription login > কম খরচের paid API (subscription limit ses hoye gele)" and chose "প্রতিবার জিজ্ঞেস করবে" for paid steps. Added R42, F30, UI revision8.1, ADR12 provider ladder, Schema revision8.1 fields, T111, CLAUDE.md rules 14 and 26. No locked rule relaxed. Documentation change only. Next eligible unchanged: T28 (owner PC probe) and T97.

2026-11-06 (T28): DONE with the owner's Windows probe (details in the T28 entry and 04_TRD.md). Next eligible: T29 (Agent schema), and T97 (revision8 gate) side by side.

2026-11-07 (T29): Agent schema and repository primitives DONE (migrations 0012–0015, local D1 tests). Next eligible: T30 (pairing, machine credentials, revocation) and T32 (provider registry; needs T28, T09 — both DONE); T97 side by side.

2026-11-07 (T30): pairing, device credentials and revocation DONE (local tests; deployment gates recorded in 04_TRD.md). Next eligible: T31 (policy intersection and scoped approvals) and T32 (provider registry); T97 side by side.

2026-11-07 (T31): policy intersection, approvals and step permits DONE (local tests). Next eligible: T32 (provider registry and adapters; T28, T09 DONE) and T33 (durable task APIs, claim and lease fencing; T29, T31 DONE); T97 side by side.

2026-11-07 (T33): durable task API, claim and lease fencing DONE (local tests). Next eligible: T32 (provider registry; then T34 broker needs T32, T33, T12) and T35 per its dependencies; T97 side by side.

2026-11-07 (T32): Agent provider registry, bounded routing and normalized proposals DONE (unit tests, no live call). Next eligible: T34 (task model broker and plan persistence; T32, T33, T12 DONE); T97 side by side.

2026-11-07 (T34): task model broker and plan persistence DONE (mocked provider); Chat/Agent request-ID collision fixed in turn acceptance. Next eligible per dependencies: T35 (spreadsheet/file tools in the companion) and further companion tasks; T97 side by side.

2026-11-07 (T35–T37): companion file tools and journal, public web reader (no browser) and the recipe gate (disabled without verified isolation) DONE; tests run with the Node runner. Next eligible: T38 (bounded companion task loop; T34–T37 DONE); T97 side by side.

2026-11-07 (T38): bounded companion task loop and step results DONE (real Worker + mocked provider, real Node tools in unit tests). Next eligible: T39 (reconnect, unknown-outcome reconciliation and cancellation; T38 DONE); T97 side by side.

2026-11-07 (T39): restart recovery, unknown-outcome reconciliation and cancellation DONE (crash boundaries tested, no replay). Next eligible: T40 (evidence-based reports and events; T39 DONE); T97 side by side.

2026-11-07 (T40): evidence-based report v1, finalize and report download DONE. Next eligible: T41 (Agent UI; T40 DONE); T97 side by side.

2026-11-07 (T41): Agent task composer, list, detail, approvals and report UI DONE; owner input (Respond) awaits an owner decision on storage. Next eligible: T42 (pairing, devices and permission UI); T97 side by side.

2026-11-07 (T41b): owner chose option 2 (own column, 6,000 characters); owner input (Respond) DONE. Next eligible: T42; T97 side by side.

2026-11-07 (T42): pairing confirmation, computers and permissions UI DONE. Next eligible: T43 (report, provider status and durable update UI); T97 side by side.

2026-11-07 (bundle, between T42 and T43; owner-approved test change): Agent and Computers pages load lazily (web/src/app/lazyPages.tsx, Suspense in App.tsx). `npm run check:bundle`: initial JS 193.8 → 184.7 KiB gzip of 200 (index 184.0 + shared `rolldown-runtime` 0.7); agent chunk 5.9 and devices chunk 5.0 KiB load on first visit. Two attempts to fold the runtime chunk into index (a `codeSplitting` group) did not change the output, so the owner approved relaxing the T80 assertion in tests/e2e/attachments.spec.ts from "exactly one script" to "one index script plus the build runtime, and no parser or lazy page on /chat"; the size limit itself stays in check:bundle. Commands (2026-11-07): `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 310 passed; `npm run test:integration` 534 passed; `npm run test:e2e` full run 307 passed + 3 skipped + 2 failed (the old T80 assertion mis-parsing the runtime chunk name), then `npx playwright test attachments.spec.ts` 38 passed after the fix; `npm run secret-scan` clean. Open: a Suspense fallback of null shows a blank page for a moment on the first visit to a lazy page.

2026-11-07 (T43): report, provider status and durable update UI DONE. Next eligible: T44 (companion installation/update/uninstall workflow; needs T39, T42 DONE); T17b (model-list loading state); T97 side by side.

2026-11-08 (T44): companion command line, service loop, build and owner guide implemented with 43 new automated checks; T44 is BLOCKED only on the owner's manual Windows drill (docs/COMPANION.md Part A now, Part B after the Agent deployment gates). T45 and T46 stay untouched until T44 is DONE. Eligible meanwhile: T17b (model-list loading state); T97 needs owner decisions.

2026-11-08 (T17b): model-list loading state DONE. T44 still BLOCKED on the owner's Windows drill; T45/T46 wait for it. Eligible: T97 (needs owner decisions).

2026-11-08 (T22b): sidebar account menu DONE (owner decision, new child task; total 115). T44 still BLOCKED on the owner's Windows drill. Eligible: T97 (needs owner decisions).


2026-11-08 (T97): revision8 provider gate register and owner budget decisions DONE (documentation). Next eligible: T98 (normalized provider interface and dated model catalog; depends on T97). T44 still BLOCKED on the owner's Windows drill.

2026-11-08 (T98): normalized provider interface and dated model catalog DONE. Eligible by dependency: T99 (OpenAI adapter), T100 (Anthropic adapter), T101 (DeepSeek adapter), T103 (data classes and egress gate). The T97 owner decision keeps every paid Router provider disabled and DeepSeek off, so T99–T101 wait for the owner's go-ahead; T103 needs no paid provider and is the next proposed task. T44 still BLOCKED on the owner's Windows drill.

2026-11-08 (T103): data classes and egress gate DONE. Eligible by dependency: T105 (model evaluation harness, needs only T98) and T99–T101 (waiting for the owner's go-ahead per the T97 decision); T102 needs T99, and T104 needs T102, so the Router policy engine waits for the owner's adapter decision. T44 still BLOCKED on the owner's Windows drill.

2026-11-08 (T105): evaluation harness, sets v1, storage and quarantine implemented; BLOCKED only on the live-run trigger and the owner-approved live run. Nothing else in Milestone R is eligible without the owner: T99–T101 wait for the adapter go-ahead (T97 decision), T102/T104 depend on T99, T106+ on T104.

2026-11-08 (T44): drill Part A passed on the owner's PC; T44 stays BLOCKED only on Part B (needs the Agent deployment gates).

2026-11-08 (owner: "do what is best"): every TODO task with finished dependencies is T99–T101, and each needs an owner-approved live provider call to be DONE; the path that unblocks the most work (T44 Part B → T45 → T46 → Team Workflow) is the first Agent staging deployment. docs/RUNBOOK.md section 6 now lists its exact steps (backup drill, deploy 0012–0020, Access bypass for the three machine paths only, Part B). The owner runs it when convenient; nothing was deployed by Claude.

2026-11-09 (owner order, "Approved — RAR AI Strategic Direction & Next Development Plan"): long-term direction is a Personal, Family, Multi-Business & Multi-Client Supervised AI Platform. Order of work: Priority 1 stabilize the existing app (provider reliability, free-first routing, feasibility of Claude/GPT paid APIs with at most USD 5/month per provider and no activation or charge without the owner's explicit approval, real-provider smoke on staging); Priority 2 complete the Agent deployment gates and T44 Part B (no security bypass or deployment change without explicit approval); Priority 3 prepare Revision 9 (multi-tenant workspaces, RBAC/ABAC, client isolation, asset registry, scoped OAuth, router, research verification, supervised approval, audit logs, business connectors, cost control) as an approval-ready proposal for all six documents using the 2026-11-09 audit as candidate input; Priority 4 implement only after separate approval, starting with the vertical slice multi-tenant foundation → one owned business workspace → read-only WooCommerce → verified business report → security and acceptance tests. Revision 9 is NOT approved for implementation yet.

2026-11-09 (T95b): provider reliability DONE — owner-attended staging smoke passed (OpenRouter free answered, gemini-3.8-flash recorded HEADERS_TIMEOUT, gemini-3.1-flash-lite answered). Next Priority 1 item: Claude/GPT paid-API feasibility report (documentation only, nothing activated).

2026-11-09 (Priority 1, paid Claude/GPT feasibility): report in docs/PAID_API_FEASIBILITY.md — documentation only, no purchase, no key, no paid call. Findings: ADR10 (T83–T87) already offers Claude/GPT through OpenRouter, but only after the free models are ruled out and with one shared monthly budget; official prices read 2026-11-08/09 (Sonnet 5.5 $2/$10, Haiku 5.5 $0.10/$0.50, gpt-5-nano $0.05/$0.40 per 1M); computed USD 4.50 usable ≈ 562 Sonnet or ≈ 11,250 Haiku typical turns. Options A (use as built), B (paid on request) and C (per-provider sub-caps) — B and C change ADR10 and wait for the owner's decision; D (direct APIs) stays with T99–T101. Checks: `npx prettier --check .`, `npm run lint`, `npm run secret-scan`.

2026-11-10 (owner decision, "ঠিক আছে, B+C আর T82b, T19b যোগ করুন, next"): approved the ADR10 amendment (options B and C of docs/PAID_API_FEASIBILITY.md) after the impact summary, and added T82b (assistant facts and memory hint), T96b (Cloudflare Workers AI, approved 2026-11-09 night), T19b (single chat export) and T87b/T87c (per-provider caps, then paid on request). Work order: T82b → T96b → T19b → T87b → T87c. The 2026-11-10 "Technical Implementation Proposal" (Projects, long-press menu, export, work dashboard, coding/research) is candidate input only; its single-chat export overlaps T19b; the rest waits for separate approval.

2026-11-10 (CI on main): the push run for a751875 (PR #36 merge, run 42672504263) failed with zero jobs started (no step ran); re-run attempt 2 passed (`verify` success). Recorded as a transient GitHub Actions start failure, not a code failure; the PR's own check had passed before merge. Checks for this documentation PR: `npx prettier --check .` clean, `npm run lint` exit 0, `npm run test:unit` 382 passed, `npm run secret-scan` clean.

2026-11-10 (T82b): DONE — the Chat assistant now gets true app facts and a memory hint; next eligible in the owner's order: T96b (Cloudflare Workers AI).

2026-11-10 (owner decision, AskUserQuestion): T19b first; T96b's provider table rebuild and T87b's additive migration run together later in one backup-and-deploy cycle. Order now: T19b ✓ → T87b + T96b (one migration cycle) → T87c.

2026-11-10 (T19b): DONE — single chat export (Markdown, HTML, print/PDF, share). Next eligible: T87b and T96b together (both need the owner's backup drill and staging migration).

2026-11-10 (T87b): DONE in code — per-provider caps (Claude, GPT USD 5 each by default); staging migration 0021 waits for the owner's backup and deploy together with T96b. Next: T96b.

2026-11-10 (T96b): DONE in code — Cloudflare Workers AI free provider and migration 0022. Owner's next step: RUNBOOK section 7 (backup drill, row counts, deploy 0021–0022, optional Workers AI token and smoke). Next task in the owner's order: T87c.

2026-11-10 (T87c): DONE in code — the owner can pick an approved Claude/GPT model, always confirmed, within budget and per-provider caps. All five 2026-11-10 tasks are done in code. Owner steps pending: RUNBOOK section 7 deploy; optional paid setup. Next per the 2026-11-09 order: Priority 2 (Agent deployment gates, RUNBOOK section 6, T44 Part B) after the owner's approval of the Access bypass, or Priority 3 (Revision 9 proposal, documentation only).

2026-11-10 (Priority 3, owner: "Revision 9 শুরু করুন"): docs/REVISION9_PROPOSAL.md — approval-ready proposal for the first stage (tenant foundation → one owned business workspace → read-only WooCommerce → verified report → security tests): impact on nine locked decisions (L1–L9), target model, RBAC/ABAC with action tiers (A0–A2 only in this stage), egress rules for business data, schema and additive migration plan, proposed edits to all six documents, provisional tasks T112–T123 and twelve owner decisions. Documentation only: the six documents are edited only after the owner approves; implementation needs a further approval. Revision 9 is NOT approved.

2026-11-10 (T25 drill script fix, after the owner's live drill): the owner's first live drill exported and encrypted the staging backup (rar-ai-backup-2026-11-10.sql.enc, verified) but stopped at the live fingerprint with "wrangler d1 execute DB failed", then EPERM deleting restore-drill.sqlite at exit. Cause reproduced on local D1: "too many columns in result set" — the aggregate fingerprint of the wide Agent `tasks` table returned more columns than D1 allows. Fix: scripts/lib/restore-drill.mjs splits each table's aggregate into chunks of AGG_COLUMN_CHUNK = 20 columns (at most 81 result columns) and merges them on read; scripts/restore-drill.mjs closes the SQLite file before cleanup and, if Windows still refuses deletion, prints the file to delete by hand instead of crashing. No app or schema change. Checks 2026-11-10: `npx vitest run --config vitest.unit.config.ts tests/unit/restore-drill.test.ts` 12 passed (new wide-table test: 41 columns → 3 chunks, merged fingerprint equals the unsplit one); full local rehearsal `node scripts/restore-drill.mjs --config wrangler.jsonc --source-local --drill-local … --out …` on local D1 with all 22 migrations → "OK — backup restored with identical counts and text"; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 396 passed. T25 live drill must be re-run by the owner (RUNBOOK §7) with a new empty --out folder.

2026-11-10 (T25 live drill, second run, 22:5x Asia/Dhaka, owner's PC, staging): export 189,509 bytes, encrypted to rar-ai-backup-2026-11-10.sql.enc (189,558 bytes) and the decrypted copy matched; local restore 27 tables, 291 rows, 61,044 text characters, 83 Bengali cells, FK violations 0, MATCHES live; separate D1 restore (337 statements, longest 12,385 bytes) MATCHES; rollback point printed (previous Worker version f15f57dd…, 2026-11-09). The script still printed FAILED only because the live database had 20 migrations (last 0020_model_evaluations.sql) and the repository 22 — 0021/0022 are the migrations this drill protects, so they are pending by design. Fix: `compareMigrations` in scripts/lib/restore-drill.mjs accepts a database whose applied list is exactly the start of the repository's list and reports the rest as pending; an unknown, skipped or reordered migration, or a database ahead of the repository, still fails; RUNBOOK §2 wording updated. Evidence for the backup itself is the owner's screenshot of the run (data checks all MATCH); no re-run needed for the data. Checks 2026-11-10: restore-drill unit 14 passed; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 398 passed; `npm run secret-scan` 398 files clean.

2026-11-10 23:3x (RUNBOOK §7 on staging, owner's PC): `deploy:staging` applied 0021_paid_provider_caps.sql and 0022_cloudflare_provider.sql (Time Travel bookmark 00000075-00000000-0000511f-91a2f89dd48a0423c26d994205d5f531 printed before), deployed Worker version 17de1ec1-1959-42f4-95a9-3d01394ea17d, smoke OK (/api/v1/me without a session → 302 Access); `PRAGMA foreign_key_check` executed and returned no rows. The row-count command in RUNBOOK §7 failed in PowerShell (comment lines split into stray arguments by npx.cmd, nothing executed); corrected to strip comments first — the stripped query verified here against local D1 (`npx wrangler d1 execute DB --local --json --command "$q"` returned the 14 counts). Row counts after the deploy are compared with the T25 drill report (per-table rows taken minutes before the deploy).

2026-11-11 (owner decision file 2026-11-10, Parts A–C): Revision 9 architecture and documentation approved with 12 decisions (D9-01…D9-12; audit retention 180 days, client tenants disabled, test store first, customer fields never to AI, numbers-only without a P2 endpoint). Six documents synchronized: 01_PRD.md "Confirmed revision9" (R44–R51), 02_AppFlow.md F31–F35, 03_UI_Spec.md Revision9 extension, 04_TRD.md ADR01/ADR11 amendments and ADR13–ADR16 plus audit and machine-route sections, 05_Schema.md Revision9 tables (not migrated), this Plan (Milestone T: T44a, T112–T128, traceability). Part B: Bypass → Everyone not approved; docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md recommends Service Auth with per-PC service tokens and Worker re-verification, decisions pending. No code, migration, configuration or deployment changed. Verification is documentation only (no app test applies): `npm run lint` (Prettier on docs), `npm run secret-scan`. Next: owner decisions on the Service Auth report and on starting Revision 9 implementation; T124 and T128 documents can be written without implementation approval.

2026-11-11 (T124, owner: "next"): Projects proposal written (docs/PROJECTS_PROPOSAL.md); awaiting the owner's 8 decisions. No code or migration. Still pending from the previous step: the owner's four decisions on docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md section 8.

2026-11-11 (T128, owner: "Next"): design and security review written (docs/CHAT_SECRET_PROTECTION_DESIGN.md); awaiting the owner's 7 decisions. No code. Open owner decisions now: Service Auth report (4), Projects proposal (8), this design (7).

2026-11-11 08:17 (owner, final decision on the three proposals; docs/APPROVAL_REGISTER.md): Service Auth Option B adopted and T44a code/automated tests approved (no dashboard, live configuration, Bypass, migration or deployment); Projects all 8 and secret protection all 7 recommendations accepted (no off switch for anyone) → T124 and T128 DONE; implementation tasks T124a–T124d and T128a–T128c added, each needing its own approval; priorities 1 T44a, 2 T125–T127, 3 T128a–c, 4 T124a–d, 5 T112–T123. Next: T44a.

2026-11-11 (T44a, Priority 1, owner approval 08:17): machine-route Service Auth implemented in code with automated tests (machine-auth 9, companion-install 7, CLI 28, service-token 2; unit 404, integration 581; 9 mutations caught). No dashboard, configuration, migration or deployment change. T44a2 (per-token limit) split off pending migration approval. Next: Priority 2 (T125–T127) needs the owner's per-task approval; the dashboard step for Service Auth and the Agent staging deployment need separate approval.

2026-11-11 (T125, owner approval 09:23): sidebar conversation actions implemented (Rename/Delete, press-and-hold, right-click, ⋯, keyboard); automated checks green; owner Android acceptance pending (status BLOCKED, not DONE). Next: T126.

2026-11-11 (T126): keyboard-safe composer implemented (viewport hint + visualViewport fallback + bounded text box); automated checks green; owner Android acceptance pending (BLOCKED, not DONE). Next: T127.

2026-11-11 (T127): smart chat scrolling implemented (restore, follow only at the latest, jump on send, latest button); automated checks green; owner Android acceptance pending (BLOCKED, not DONE). T125–T127 all wait for one owner-attended Android check after a separately approved staging deployment.

2026-11-11 22:20 (owner's Android screenshots): T125 regression — long recent list overlapping the account row in the drawer — fixed with a failing-then-passing e2e test; T125–T127 remain BLOCKED pending the owner's Android check.

2026-11-13 (owner: "project ti complete korun" with docs/AUDIT_2026-11-13.md): audit findings mapped to tasks T129–T136; T129 (fail-closed deploy smoke, RAR-P1-01) DONE. Also recorded from the owner's 2026-11-11 23:23–23:26 screenshots: drawer overlap fix confirmed on Android; composer, typed text and Send visible above the keyboard in the installed app (T126); latest-message button shown (T127); long-press, no-jump while reading and scroll restore not yet confirmed; model list showed "Loading free models…" for an unknown time (open question to the owner). Next eligible without owner action: T130, T131, T132; T128a needs migration approval; live gates need the owner.

2026-12-14 (staging preparation, synthetic local data only). Rehearsed the pending 0023 migration with Wrangler local D1. Applied 0001–0022, seeded ten turns and ran `scripts/restore-drill.mjs --source-local` with a separate local D1 target. The encrypted backup decrypted correctly. SQLite and the second D1 matched the source across 28 tables, 36 rows and 21 Bengali cells. After 0023, the ten turns remained, with no non-null overrides, one new column and no foreign key violations. SQLite integrity check passed separately. Local workerd rejected the optional integrity pragma, so the runbook uses the supported foreign-key and column checks. This is not a live backup or deployment record.

#### T137 — Explicit note save receipt, revision-safe Undo, search and refresh

- Phase / priority / status: upgrade / P1 / DONE for web code and synthetic checks only (2026-12-22). See [upgrade plan](RAR_AI_UPGRADE.md). Extends T77–78 and T128c. No migration or provider change.
- Verification on f0fc815 plus this change: changed TS/TSX ESLint, web tsc, Vite build and bundle budget (191.5 KiB gzip). Playwright memory.spec and launchers.spec passed 34 desktop/mobile cases with a synthetic API, including stale Undo, replay, reconnect and draft preservation. Signed-in two-device acceptance remains open. Revert the UI change to roll back.

#### T138 — Memory acceptance script on synthetic accounts (upgrade queue item 1)

- Phase / priority / status: upgrade / P1 / DONE for the API with a stub provider only (2026-12-21). Runs the six cases of the [memory acceptance script](RAR_AI_UPGRADE.md#memory-acceptance-script) before any sync change. No product code, migration, provider or deployment change. Context is inspected only through the local stub.
- Files: tests/integration/memory-acceptance.test.ts (new). Sessions A and B are two clients of the owner; C is a separately invited member with a synthetic free share.
- Verification on ee9b56d plus this change (2026-12-21): `npx vitest run --config vitest.integration.config.ts tests/integration/memory-acceptance.test.ts` → 6/6 passed (save and recall appears exactly once in a fresh chat context; stale revision → REVISION_CONFLICT and reload shows the winner; disable removes the note from context and re-enable keeps it; member C cannot read, change, reuse the ID of or receive the note; blocked fixture → 422 MEMORY_SECRET with no row, echo or log line; deleted note never returns in lists or a fresh chat). Mutation checks: ignoring the disable switch failed 1 case, dropping owner scope from context assembly failed 4 cases; source restored. Full `npm run lint`, `npm run typecheck`, `npm run test:unit` (449), `npm run test:integration` and `npm audit` (0 vulnerabilities) recorded in the PR.
- Remaining: the same six cases on staging with a signed-in test account on phone and PC (queue items 2–3), recorded as pass/fail without raw prompts. That needs the 0023 staging migration by the operator first.

#### T139 — Install the web app on phone, laptop and desktop (InstallHelp)

- Phase / priority / status: R07 follow-up / P1 / DONE for web code and automated checks (2026-12-22). Owner request 2026-12-22 ("phone, laptop, desktop সবগুলোতেই web app install করা যায়"). Extends T20: the manifest, icons and service worker were already installable; this adds the Install button and per-platform steps from 03_UI_Spec.md "InstallHelp". No API, schema, Worker, Access or deployment change.
- Files: web/src/lib/installPrompt.ts, web/src/components/InstallHelp.tsx and .module.css (new); web/src/app/pages.tsx, web/src/main.tsx, web/src/locales/en.ts and bn.ts (help.install replaced by install.*); tests/e2e/install.spec.ts (new).
- Verification (2026-12-22, this container, Chromium at /opt/pw-browsers): Playwright install, pwa, auth-navigation, workspace and csp specs on desktop and mobile → 66 passed, 2 skipped (existing Chromium-only service worker skips); install.spec covers platform ordering, simulated prompt accepted and dismissed, standalone state, iPhone user agent, axe light/dark and 360 px reflow. Lint, typecheck, unit and bundle budget recorded in the PR.
- Remaining manual check on staging after a separately authorized deployment: real install from Android Chrome, Windows Chrome/Edge and iPhone Safari behind Access, then sign-in inside the installed window.

#### T140 — On-demand local read-aloud for completed answers

- Phase / priority / status: upgrade / P1 / DONE for web implementation and simulated voice tests (2026-12-22). Extends R28 dictation. No paid voice provider or remote speech fallback.
- Verification: web and E2E TypeScript, changed TypeScript ESLint and Vite. Playwright read-aloud.spec exercises cancellation, local voice availability and text fallback. The original mobile axe check found the latest-message button obscuring a save control. On narrow screens the accessible arrow now sits on the right. Confirm actual Bengali voice availability, speech quality and interruption on target devices before release. Revert this feature PR to roll back.

#### T141 — Review a local passage before saving a personal note

- Phase / priority / status: upgrade / P1 / DONE for local document review and web implementation (2026-12-22). Extends T78 using the existing bounded text extractors and T128c guard. Scope is one temporary file and a reviewed, editable note. No source upload, document index, new data store, connector or automatic recall of unsaved text.
- Verification before integrating the install changes: web and focused E2E TypeScript, changed-file ESLint and Vite build passed. Playwright memory.spec, launchers.spec and read-aloud.spec passed 52 cases across desktop and mobile Chromium, including duplicate prevention on lost save response, corrupt PDF recovery and blocked input. Six additional local browser checks with generated PDF, DOCX and XLSX files verified extraction, search and draft without writes or viewport overflow. See PR checks for the integrated build. Live account and device checks remain open. Revert this PR for code rollback. Saved notes remain owner-managed through Memory.

#### T142 — Bangla dictation in an English app, fixed account row, honest voice answers

- Phase / priority / status: R28, T22b and T140 follow-up / P1 / DONE for code and automated checks (2026-12-22). Owner report with Android screenshots 2026-12-22. No API, schema, provider or deployment change.
- Changes: the spoken language is separate from the app language (Bangla by default, one-tap switch while listening, remembered on the device); repeated Android final results are not added twice; the account row stays fixed while the rest of the sidebar scrolls, and a row's ⋯ panel opens inside the visible list; device voices are requested when Chat opens so the first tap on read-aloud can find them; the system instruction states that the app can listen and read aloud.
- Files: web/src/features/chat/dictation.ts, Composer.tsx, useReadAloud.ts and chat.module.css; web/src/app/AppShell.tsx and .module.css; web/src/components/OverflowMenu.tsx; web/src/locales/bn.ts and en.ts; worker/src/services/context.ts; dictation, provider-stream and sidebar-menu tests.
- Verification (2026-12-22, this container, Chromium at /opt/pw-browsers, simulated speech): `npm run lint` and `npm run typecheck` clean; unit 460 passed; integration 602 passed; full Playwright 492 passed, 6 skipped; bundle budget and secret scan OK.
- Remaining manual check on the owner's Android after a separately authorized staging deployment: Bangla recognition accuracy, no repeated words, a Bangla device voice for read-aloud, and the model's answer to "আপনি কি কথা বলতে পারেন?".

#### T143 — Compact composer: one mic/Send button, listening line inside, RAR-AI robot

- Phase / priority / status: R28 and UI01 follow-up / P1 / DONE for code and automated checks (2026-12-23). Owner request with a marked screenshot 2026-12-23 ("simple, polished, professional, no wasted space"). No API, schema, provider or deployment change.
- Changes: mic and Send share one button with hold-to-talk, the same pattern the owner chose for the Finance Suite assistant; the listening state and language choice use the composer row instead of extra lines; the robot replaces the orbit emblem; a release before the browser starts never opens the microphone.
- Files: web/src/components/Mascot.tsx and .module.css (new); web/src/features/chat/Composer.tsx, ChatPage.tsx, dictation.ts and chat.module.css; web/src/locales/bn.ts and en.ts; dictation tests.
- Verification (2026-12-23, this container, simulated speech): lint, typecheck, unit 461, bundle budget and secret scan passed. Full Playwright: 488 passed, 6 skipped, 8 failed because they looked for Send on an empty box, where the button is now the mic; after updating those lookups the affected files pass on desktop and mobile. No Worker code changed.
- Not included: the master view of the owner's sites (sub-agents). It needs an approved server connection to each app first.
- Remaining manual check on the owner's Android after a separately authorized staging deployment: hold-to-talk with the real microphone.

#### T144 — Phone-style chat: one-line text box, bubbles on both sides, bold amounts

- Phase / priority / status: UI01 follow-up / P1 / DONE for code and automated checks (2026-12-23). Owner request with an iPhone Messages screenshot 2026-12-23: the T143 text box was still too big. No API, schema, provider or deployment change.
- Changes: one-line composer; model, badge and memory moved to a compact top bar; grey answer bubble (new token color.assistantBubble) and 15px message text (new token type.message); money amounts shown in bold without changing the text.
- Files: web/src/features/chat/Composer.tsx, ChatPage.tsx, MessageList.tsx, ModelPicker.tsx and chat.module.css; web/src/features/attachments/attachments.module.css; web/src/components/Markdown.tsx and .module.css; web/src/lib/amounts.ts (new); web/src/styles/tokens.css; tests.
- Verification (2026-12-23, this container): lint, typecheck, unit 478, bundle budget and secret scan passed; full Playwright 496 passed, 6 skipped (speech simulated; no real phone). No Worker code changed, so integration tests were left to CI.
- Remaining manual check on the owner's phone after a separately authorized staging deployment.

#### T145 — Robot app icon

- Phase / priority / status: UI01 follow-up / P2 / DONE for code and automated checks (2026-12-23). Owner request 2026-12-23. No API, schema, provider or deployment change.
- Files: scripts/generate-icons.mjs (new, replaces generate-icons.py, which drew the first chat-bubble icon); web/public/icons; manifest, index.html and the service worker list in vite.config.ts.
- Verification (2026-12-23, this container): lint, typecheck, secret scan and bundle budget passed; Playwright pwa.spec.ts passed on desktop and mobile.
- Remaining manual check: the installed app on the owner's phone and PC may keep the old icon until it is updated or added again.

#### T146 — One compact layout for every page, model line under the text box

- Phase / priority / status: UI01 follow-up / P1 / DONE for code and automated checks (2026-12-23). Owner requests 2026-12-23: make Settings and then every page more organized, professional and user friendly (with a link to RAR-AI-Project-OS), and move the model line and starters on the new-chat screen (marked screenshot). No API, schema, provider, permission or deployment change.
- Changes: shared Page, Section and Settings tabs; every page rebuilt on them; long lists as rows; unused link cards removed; the starters moved above and the model line below the text box. History now loads on first visit to stay inside the JavaScript budget.
- Files: web/src/components/Page.tsx and .module.css (new); web/src/features/settings/SettingsLayout.tsx and .module.css (new); web/src/app; web/src/features (agent, chat, devices, history, members, memory, providers, settings); web/src/locales; docs/02 and 03; tests.
- Page height before and after, same synthetic data (px, 1366 wide / 390 wide): Settings 1690 to 967 / 2506 to 1295; AI & cost 6484 to 2316 / 8118 to 3344; Members 1316 to 1081 / 2441 to 1852; Permissions 2080 to 1296 / 2416 to 1976; Memory 1544 to 1329 / 1792 to 1581.
- Design guide evidence (RAR-AI-Project-OS DESIGN_GUIDE.md; repository-native method, external design tools NOT_RUN):
  - DS-01 audit: PASS. 14 screens captured before editing on phone and PC. Main findings: cards that only linked elsewhere, repeated explanations, one long unpaged model list, a different layout per page.
  - DS-02 identity: PASS. Brand, palette and type unchanged.
  - DS-03 system: PASS. Existing tokens and components; no new token (tokens.test.ts).
  - DS-04 illustration: PASS. Existing robot reused on Welcome, Access denied and Not found only.
  - DS-05 components: PASS. Built from existing controls; no new dependency.
  - DS-06 verify: PASS for automated checks and rendered review at 320, 390, 768 and 1366px in light and dark; NOT_RUN on a real phone.
- Verification (2026-12-23, this container): lint, typecheck, unit 478, bundle budget (198.7 of 200 KiB) and secret scan passed. The first full Playwright run had 20 failures from moved controls, the taller composer and a new shared script; lookups were updated. The last full run: 498 passed, 6 skipped, 2 failed (an axe target-size check at a scroll offset where the docked composer cut through a Copy button); the test now picks an offset without a cut row and chat-scroll.spec.ts passes on desktop and mobile. No Worker code changed, so integration tests were left to CI.
- Remaining manual check: the owner's phone and PC after a separately authorized staging deployment.

#### T147 — Compact density: smaller text, boxes and buttons

- Phase / priority / status: UI01 follow-up / P1 / DONE for code and automated checks (2026-12-23). Owner request with five screenshots 2026-12-23: text and boxes were still too big. Style tokens only; no text, function, API, schema or permission change.
- Changes: with a mouse or trackpad, text is 13px (was 16), chat text 14px, controls 32px (were 44, fields up to 52), page width 700px and spacing tighter. On touch screens text is 15px and fields 44px (were up to 52); 44px targets and 16px text boxes stay.
- Files: web/src/styles/tokens.css; web/src/components/controls.module.css and Page.module.css; small rules in chat, history, memory, members, providers and agent styles; docs/03; tests.
- Design guide evidence: DS-01 PASS (owner screenshots measured), DS-02 PASS (brand and colours unchanged), DS-03 PASS (tokens.test.ts covers both densities), DS-04 and DS-05 NOT_APPLICABLE, DS-06 PASS for automated checks and rendered review on PC, tablet and phone sizes in light and dark; NOT_RUN on a real phone.
- Verification (2026-12-23, this container): lint, typecheck, unit 479, bundle budget (198.7 of 200 KiB) and secret scan passed. The first full Playwright run had 9 failures, all expecting 44px targets in a mouse window; they now expect 32px there and 44px on touch. The final full run: 502 passed, 6 skipped. No Worker code changed, so integration tests were left to CI.
- Remaining manual check: the owner's phone and PC after a separately authorized staging deployment.

#### T148 — Smaller boxes on phones and PC

- Phase / priority / status: UI01 follow-up / P1 / DONE for code and automated checks (2026-12-23). Owner comments pinned on the T147 screenshots 2026-12-23: the boxes were still too big, on the phone and on the PC. No function, API, schema or permission change.
- Changes: touch controls 36px (were 44; PRD N02 updated, above the WCAG 2.2 AA minimum of 24px), header 48px, tighter spacing, page titles 20px; mouse controls 28px (were 32); text areas start at two lines and grow; number boxes are 8rem wide; settings-row selects 120 to 160px; the paid-model choices are one-line pills with only the chosen description; slimmer alerts; shorter per-provider spending label. Text boxes on touch stay 16px so that iPhones do not zoom in.
- Files: web/src/styles/tokens.css; web/src/components/controls.module.css; chat, members and providers styles; ProvidersPage, MemoryPage, AgentPage; bn/en dictionaries; docs/01, docs/03; tests.
- Design guide evidence: DS-01 PASS (pinned owner screenshots), DS-02 PASS (brand and colours unchanged), DS-03 PASS (tokens.test.ts covers both densities), DS-04 NOT_APPLICABLE, DS-05 PASS (existing controls), DS-06 PASS for automated checks and rendered review at 320, 390, 768 and 1366px in light and dark; NOT_RUN on a real phone.
- Verification (2026-12-23, this container): lint, typecheck, unit 479, bundle budget and secret scan passed. The full Playwright run had 5 failures and 497 passed, 6 skipped: one real (a select was 29px, fixed), two from the shortened spending label, two from a scroll offset where the docked composer covered a Copy button (the test now also skips covered rows). Those tests passed after the fixes; the full suite was left to CI. No Worker code changed.
- Remaining manual check: the owner's phone and PC after a separately authorized staging deployment.

#### T173 — Governed RSI Evolution Studio (RAR AI v4.0 Phase 6)

- Phase / priority / status: RAR AI v4.0 Phase 6 / P1 / DONE for code, automated checks, and stacked Draft PR (`ai/t173-governed-rsi-evolution-studio`, base `ai/t172-business-economics-simulator` PR #108). No merge, remote migration, or deployment.
- Scope/files: pure L0 Governed RSI studio & evaluator wrapping `rar-decision-v1` + 6-control Immutable Governance Constitution (`shared/rsi/evolutionStudio.ts`), owner-only endpoints `GET /api/v1/admin/rsi/studio` & `POST /api/v1/admin/rsi/evaluate` (`worker/src/api/rsi.ts`, `worker/src/api/router.ts`), lazy-loaded bilingual `/settings/rsi-studio` UI (`web/src/features/rsiStudio/{RsiStudioPage.tsx,rsiStudio.module.css,text.ts}`, `web/src/app/{App.tsx,lazyPages.tsx}`, `web/src/features/settings/{SettingsLayout.tsx,text.ts}`), tests (`tests/unit/rsi-evolution-studio.test.ts`, `tests/integration/{rsi-studio.test.ts,members.test.ts}`, `tests/e2e/{rsi-studio.spec.ts,members.spec.ts}`), docs `01`–`06`, `docs/DECISION_INTELLIGENCE.md`, `.rar-ai/PROJECT_STATE.md`.
- Design guide evidence (DS-01–06): DS-01 PASS, DS-02 PASS, DS-03 PASS (semantic `tokens.css` only, zero raw colors/inline styles; `tokens.test.ts` pass), DS-04 NOT_APPLICABLE, DS-05 PASS (native shared primitives only, zero new deps), DS-06 PASS (desktop + 360/320 px mobile Playwright E2E + WCAG 2.2 AA axe light & dark with zero serious/critical violations and zero overflow; real device check NOT_RUN).
- Local verification (2026-12-28, Linux/Node 22): `npm run secret-scan` clean; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 66 files / 654 passed (17 new `rsi-evolution-studio` tests); `npm run test:integration` `rsi-studio.test.ts` + `members.test.ts` 37/37 passed (real D1 owner isolation, member 403, protected control `HARD_REJECT`, 422 `P3_BLOCKED` zero secret echo, SHA-256 packet binding, 0 D1 writes, 0 AI calls); `npm run build` & `npm run check:bundle` 202.2 / 205.0 KiB gzip (within N03 `<= 205 KiB`, `RsiStudioPage` lazy chunk 7.0 KiB gzip); desktop+mobile Playwright `rsi-studio.spec.ts`, `members.spec.ts`, `attachments.spec.ts` 32/32 passed (full suite runs in GitHub CI).
- Governance: zero schema migrations, zero D1 writes, zero AI calls, `auto_apply: false`, `auto_deploy: false`, `auto_policy_mutation: false`, `authorization: false`, `execution: 'NOT_RUN'`, zero apply/deploy UI actions.

#### T172 — Business OS Economics Simulator (RAR AI v4.0 Phase 5)

- Phase / priority / status: RAR AI v4.0 Phase 5 / P1 / DONE for code, automated checks, and stacked Draft PR (`ai/t172-business-economics-simulator`, base `ai/t171-jarvis-daily-briefs` PR #107). No merge, remote migration, or deployment.
- Scope/files: pure L0 integer-paisa + basis-point unit economics & 3-scenario simulator (`shared/business/economicsSimulator.ts`), owner-only endpoint `POST /api/v1/admin/business/economics-simulate` (`worker/src/api/economics.ts`, `worker/src/api/router.ts`), lazy-loaded bilingual `/settings/economics` UI (`web/src/features/economics/{EconomicsPage.tsx,economics.module.css,text.ts}`, `web/src/app/{App.tsx,lazyPages.tsx}`, `web/src/features/settings/{SettingsLayout.tsx,text.ts}`), tests (`tests/unit/economics-simulator.test.ts`, `tests/integration/{economics-simulate.test.ts,members.test.ts}`, `tests/e2e/{economics.spec.ts,members.spec.ts}`), docs `01`–`06`, `.rar-ai/PROJECT_STATE.md`.
- Design guide evidence (DS-01–06): DS-01 PASS, DS-02 PASS, DS-03 PASS (semantic `tokens.css` + CSS System Color `@media print`, zero raw colors/inline styles; `tokens.test.ts` pass), DS-04 NOT_APPLICABLE, DS-05 PASS (native shared primitives only, zero new deps), DS-06 PASS (desktop + 360/320 px mobile Playwright E2E + WCAG 2.2 AA axe light & dark with zero serious/critical violations and zero overflow; real device check NOT_RUN).
- Local verification (2026-12-28, Linux/Node 22): `npm run secret-scan` clean; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 65 files / 637 passed (4 new economics-simulator tests); `npm run test:integration` `economics-simulate.test.ts` + `members.test.ts` 34/34 passed (real D1 zero mutations, 0 AI calls, 422 `P3_BLOCKED`, member 403, SHA-256 input binding); `npm run build` & `npm run check:bundle` 202.1 / 205.0 KiB gzip (within N03 `<= 205 KiB`); desktop+mobile Playwright `economics.spec.ts`, `members.spec.ts`, `attachments.spec.ts` 32/32 passed (full suite runs in GitHub CI).
- Governance: zero schema migrations, zero D1 writes, zero AI calls, `simulation_only: true`, `posting_locked: true`, `authorization: false`, `execution: 'NOT_RUN'`.

#### T171 — Personal Jarvis Daily Briefs (RAR AI v4.0 Phase 4)

- Phase / priority / status: RAR AI v4.0 Phase 4 / P1 / DONE for code, automated checks, and stacked Draft PR (`ai/t171-jarvis-daily-briefs`, base `ai/t170-l0-l4-cascade-preview` PR #106). No merge, remote migration, or deployment.
- Scope/files: pure L0 Asia/Dhaka daily brief synthesizer (`shared/jarvis/dailyBrief.ts`), owner-only endpoint `GET /api/v1/admin/jarvis/daily-brief` (`worker/src/api/jarvis.ts`, `worker/src/api/router.ts`), lazy-loaded bilingual `/settings/daily-brief` UI (`web/src/features/jarvis/{DailyBriefPage.tsx,dailyBrief.module.css,text.ts}`, `web/src/app/{App.tsx,lazyPages.tsx}`, `web/src/features/settings/{SettingsLayout.tsx,text.ts}`), tests (`tests/unit/jarvis-daily-brief.test.ts`, `tests/integration/{jarvis-daily-brief.test.ts,members.test.ts}`, `tests/e2e/{daily-brief.spec.ts,members.spec.ts}`), docs `01`–`06`, `.rar-ai/PROJECT_STATE.md`.
- Design guide evidence (DS-01–06): DS-01 PASS, DS-02 PASS, DS-03 PASS (semantic `tokens.css` only, zero raw colors/inline styles; `tokens.test.ts` pass), DS-04 NOT_APPLICABLE, DS-05 PASS (native shared primitives + existing local `useReadAloud`, zero new deps), DS-06 PASS (desktop + 360/320 px mobile Playwright E2E + WCAG 2.2 AA axe light & dark with zero serious/critical violations and zero overflow; real device voice check NOT_RUN).
- Local verification (2026-12-28, Linux/Node 22): `npm run secret-scan` clean; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 64 files / 633 passed (3 new jarvis-daily-brief tests); `npm run test:integration` `jarvis-daily-brief.test.ts` + `members.test.ts` 33/33 passed (Asia/Dhaka UTC+6 boundaries, strict owner isolation, deterministic SHA-256 `dedup_key`, member 403, invalid date 400, 0 writes, 0 AI calls); `npm run build` & `npm run check:bundle` 202.0 / 205.0 KiB gzip (within N03 `<= 205 KiB`); desktop+mobile Playwright `daily-brief.spec.ts`, `members.spec.ts`, `attachments.spec.ts` 32/32 passed (full suite runs in GitHub CI).
- Governance: zero schema migrations, zero D1 writes, zero AI calls, `auto_send: false`, `authorization: false`, `execution: 'NOT_RUN'`.

#### T170 — L0–L4 Cascade Plan Preview (RAR AI v4.0 Phase 3)

- Phase / priority / status: RAR AI v4.0 Phase 3 / P1 / DONE for code, automated checks, and stacked Draft PR (`ai/t170-l0-l4-cascade-preview`, base `ai/t169-tally-readonly-office-os` PR #105). No merge, remote migration, or deployment.
- Scope/files: pure L0–L4 cascade dry-run planner (`shared/cascade/planner.ts`), owner-only endpoint `POST /api/v1/admin/cascade-preview` (`worker/src/api/cascade.ts`, `worker/src/api/router.ts`), lazy-loaded bilingual `/settings/cascade` UI (`web/src/features/cascade/{CascadePage.tsx,cascade.module.css,text.ts}`, `web/src/app/{App.tsx,lazyPages.tsx}`, `web/src/features/settings/{SettingsLayout.tsx,text.ts}`), tests (`tests/unit/cascade-planner.test.ts`, `tests/integration/{cascade-preview.test.ts,members.test.ts}`, `tests/e2e/{cascade.spec.ts,members.spec.ts}`), docs `01`–`06`, `.rar-ai/PROJECT_STATE.md`.
- Design guide evidence (DS-01–06): DS-01 PASS, DS-02 PASS, DS-03 PASS (semantic `tokens.css` only, zero raw colors/inline styles; `tokens.test.ts` pass), DS-04 NOT_APPLICABLE, DS-05 PASS (native shared primitives only, zero new deps), DS-06 PASS (desktop + 360/320 px mobile Playwright E2E + WCAG 2.2 AA axe light & dark with zero serious/critical violations and zero overflow; real device check NOT_RUN).
- Local verification (2026-12-28, Linux/Node 22): `npm run secret-scan` clean; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 63 files / 630 passed (6 new cascade-planner tests); `npm run test:integration` `cascade-preview.test.ts` + `members.test.ts` 33/33 passed (real D1 owner isolation, member 403, 422 `P3_BLOCKED`, 0 mutations, 0 AI calls); `npm run build` & `npm run check:bundle` 202.0 / 205.0 KiB gzip (within N03 `<= 205 KiB`); desktop+mobile Playwright `cascade.spec.ts`, `members.spec.ts`, `attachments.spec.ts` 32/32 passed (full suite runs in GitHub CI).
- Governance: zero schema migrations, zero D1 writes, zero AI calls, `no_silent_fallback: true`, `sequential_only: true`, `authorization: false`, `execution: 'NOT_RUN'`.

#### T169 — Tally Read-Only Office OS & Factory BOM Auditor (RAR AI v4.0 Phase 2)

- Phase / priority / status: RAR AI v4.0 Phase 2 / P1 / DONE for code, automated checks, and stacked Draft PR (`ai/t169-tally-readonly-office-os`, base `ai/t168-asi-command-center` PR #104). No merge, remote migration, or deployment.
- Scope/files: pure L0 exact integer-paisa Tally XML + Cash Book CSV reconciler & Factory BOM wastage auditor (`shared/office/tallyBridge.ts`), owner-only endpoint `POST /api/v1/admin/office/tally-reconcile` (`worker/src/api/office.ts`, `worker/src/api/router.ts`), lazy-loaded bilingual `/settings/office-os` UI (`web/src/features/officeOs/{OfficeOsPage.tsx,officeOs.module.css,text.ts}`, `web/src/app/{App.tsx,lazyPages.tsx}`, `web/src/features/settings/{SettingsLayout.tsx,text.ts}`), tests (`tests/unit/tally-bridge.test.ts`, `tests/integration/{office-tally.test.ts,members.test.ts}`, `tests/e2e/{office-os.spec.ts,members.spec.ts}`), docs `01`–`06`, `.rar-ai/PROJECT_STATE.md`.
- Design guide evidence (DS-01–06): DS-01 PASS (follows Settings tabs and Page/Section layout), DS-02 PASS (brand/palette/type unchanged), DS-03 PASS (semantic `tokens.css` + CSS System Color `@media print`, zero raw colors/inline styles; `tokens.test.ts` pass), DS-04 NOT_APPLICABLE, DS-05 PASS (native shared primitives only, zero new deps), DS-06 PASS (desktop + 360/320 px mobile Playwright E2E + WCAG 2.2 AA axe in light & dark with zero serious/critical violations and zero overflow; real device check NOT_RUN).
- Local verification (2026-12-28, Linux/Node 22): `npm run secret-scan` clean; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 62 files / 624 passed (8 new tally-bridge tests); `npm run test:integration` `office-tally.test.ts` + `members.test.ts` 33/33 passed (real D1 zero mutations, 0 AI calls, 422 `P3_BLOCKED`, XXE 400, >512 KiB 413, member 403); `npm run build` & `npm run check:bundle` 201.9 / 205.0 KiB gzip (within N03 `<= 205 KiB`); desktop+mobile Playwright `office-os.spec.ts` + `members.spec.ts` 30/30 passed (full suite runs in GitHub CI).
- Governance: zero schema migrations, zero D1 writes, zero AI calls, `posting_locked: true`, `authorization: false`, `execution: 'NOT_RUN'`.

#### T168 — ASI Command Center (RAR AI v4.0 Phase 1)

- Phase / priority / status: RAR AI v4.0 Phase 1 / P1 / DONE for code, automated checks, and Draft PR (`ai/t168-asi-command-center`, base `main` `cb2f6b8b`). No merge, remote migration, or deployment.
- Scope/files: pure L0 RSI signal synthesizer (`shared/commandCenter/summary.ts`), single-batch read-only D1 telemetry aggregator (`worker/src/repositories/commandCenter.ts`), owner-only endpoint `GET /api/v1/admin/command-center` (`worker/src/api/commandCenter.ts`, `worker/src/api/router.ts`), lazy-loaded bilingual (`bn`/`en`) `/settings/command-center` page (`web/src/features/commandCenter/{CommandCenterPage.tsx,commandCenter.module.css,text.ts}`, `web/src/app/{App.tsx,lazyPages.tsx}`, `web/src/features/settings/{SettingsLayout.tsx,text.ts}`), tests (`tests/unit/command-center-summary.test.ts`, `tests/integration/{command-center.test.ts,helpers.ts,members.test.ts}`, `tests/e2e/{command-center.spec.ts,members.spec.ts}`), docs `01`–`06`, `APPROVAL_REGISTER.md`, `.rar-ai/PROJECT_STATE.md`.
- Design guide evidence (DS-01–06): DS-01 PASS (reuses established Settings tabs and Page/Section rhythm), DS-02 PASS (brand/palette/typography unchanged), DS-03 PASS (semantic `tokens.css` only, zero raw colors/inline styles; `tokens.test.ts` pass), DS-04 NOT_APPLICABLE, DS-05 PASS (native shared primitives only, zero new deps), DS-06 PASS (desktop + 360 px mobile Playwright E2E + WCAG 2.2 AA axe checks in light and dark themes with zero serious/critical violations and zero horizontal overflow; real device check NOT_RUN).
- Local verification (2026-12-28, Linux/Node 22): `npm run secret-scan` clean; `npm run lint` clean; `npm run typecheck` clean; `npm run test:unit` 61 files / 616 passed (7 new command-center-summary tests); `npm run test:integration` 54 files / 655 passed (real D1 owner isolation, member 403, zero mutations, zero AI calls); `npm run build` & `npm run check:bundle` 201.8 / 205.0 KiB gzip (within N03 `<= 205 KiB`); Playwright desktop+mobile `command-center.spec.ts`, `members.spec.ts`, `csp.spec.ts` 36/36 passed (full E2E suite runs in GitHub CI).
- Governance: zero schema migrations, zero D1 writes, zero AI calls, `authorization: false`, `execution: 'NOT_RUN'`, no release bump on Draft PR.

#### T167 — Natural-language Decision workspace and persistent Decision Memory (phase 2)

- Phase / priority / status: owner-requested P1; implementation and scoped automated checks complete; **BLOCKED for final acceptance** until full CI/browser checks and owner review. RAR-AI [PR #103](https://github.com/ruhulaminrevens/RAR-AI/pull/103) targets main after Phase 1 [PR #102](https://github.com/ruhulaminrevens/RAR-AI/pull/102) merged at `a2e38905f19b5dfecedf4d70036078640c544c7a`; no T167 merge or deployment yet. Phase 1 CI and Security passed for head `836cbdadd4a9b5c36c17a0ab20392c9fc2ffb753`; see T166 for its local checks.
- Owner decision (2026-12-26): write migration code and a separate draft PR, no remote migration or deployment. Decision domain/risk/evidence are confirmed by owner; protected domains need review; no execution or policy changes. Optional AI alternatives use manual copy/paste through existing Chat with its safeguards, not a new inference endpoint. Draft and snapshot ratings remain human judgments; decisions are not auto-injected into Chat.
- Scope/files: lazy owner-only `/settings/decisions` page in `web/src/features/decisions/` (Bangla/English, explicit evaluate/save, history, search, outcome feedback, reuse, export/delete); `shared/decision/workspace.ts` shared validation and untrusted suggestion import; `worker/src/api/decisionMemory.ts` and `worker/src/repositories/decisionMemory.ts` owner-scoped storage, idempotent save, CAS update/delete, 100-record cap; `migrations/0028_decision_memory.sql` expand-only; existing routes/locales/error contract; tests and docs 01–06, approvals and guide.
- Local verification (2026-12-26, Linux/Node 24.24.0): 33/33 policy + workspace unit; 5/5 Decision Memory integration (owner-only, same-origin, isolation, validation/secret rejection, authority=false, no quota, replay, CAS and concurrent cap); full unit 605/609 on default, rerun with 20s timeout/2 workers 608/609 (existing unreachable-host smoke expected UNVERIFIED, proxy returns 503; companion/restore tests passed on rerun). Full integration default 649/650, existing task-detail-view timeout; isolated retry of task-detail-view + preview + memory passed 12/12 at 20s; full integration rerun at 20s 650/650. Typecheck, lint, web build, Worker dry-run, initial bundle 201.2/205 KiB, secret scan passed. New desktop/mobile Playwright tests and amended owner/member regression compiled but local Chromium executable missing; launch failed before app assertions; CI must run them. No visual/real-device or staging verification.
- CI on initial T167 head `0621ca3b9a60795f3b2e98bde6259958f47658fb` (run 51988439770): E2E 553 passed, 7 skipped, 6 failed (ambiguous textarea locator and stale four-tab expectation on both desktop/mobile); Security passed. Remediation uses exact role-based textarea locator and verifies all five owner tabs including Decisions. Reverification on the new head is required.
- Owner approval (2026-12-27): merge, migration 0027 if pending then 0028, and staging deployment after required checks; encrypted backup/restore, private config and live migration order remain gates. No paid/provider activation.
- Next: verify corrected PR head CI, merge, verify main CI, then follow RUNBOOK.md Decision Memory deployment; live deployment and schema remain unverified. JSON export is not an import/restore feature; Decision Memory is separate from existing Chat memory and its export. No new release version.

#### T166 — Central Decision Intelligence & Controlled Self-Improvement Engine (phase 1)

- Phase / priority / status: owner-requested Decision Intelligence / P1 / DONE for code and merge; PR #102 CI/Security passed, merged at `a2e38905f19b5dfecedf4d70036078640c544c7a` on 2026-12-27. No live deployment verified.
- Dependencies: existing T01/T02 foundation, T04 owner authentication and same-origin control; Project OS contract v1 proposed in [framework PR #51](https://github.com/ruhulaminrevens/RAR-AI-Project-OS/pull/51).
- Owner decision (2026-12-26): integrate both repositories, permit automatic selection of ordinary low-risk decisions, retain owner control of financial, security and production decisions; separate task branches and PRs authorized, not merge/deploy.
- Scope: owner-only metadata preview, `POST /api/v1/admin/decision-preview`; deterministic ranking and controlled improvement evidence comparison. No provider egress, external action, stored decision or policy modification. Advisory result cannot grant permission. See [contract](DECISION_INTELLIGENCE.md).
- Files: shared/decision/intelligence.ts, worker/src/api/decisions.ts and router.ts, mirrored synthetic fixtures, unit/integration tests, docs/01–06 and approval register.
- Evidence (2026-12-26, Node 24.24.0, local Linux): 29/29 new unit vectors; 3/3 new Worker integration tests (all fixture vectors, owner auth/member denial/cross-origin/non-dispatch); full integration 645/645 (52 files), typecheck, lint, web build, Worker dry-run, bundle budget 201.1/205 KiB gzip, secret scan and diff check passed. Full unit default 604/605: companion-bundle test timed out; 20-second test-timeout run 604/605 with companion passing but existing unreachable-host deployment-smoke receiving HTTP 503 instead of expected UNVERIFIED. Isolated two-file rerun: 11/12 with same 503; unchanged baseline two files with 20-second timeout passed 12/12. No changes to either test or deployment script. CI must reverify; no production smoke, real device, e2e or independent review run.
- Remaining: review exact PR head and CI; natural-language intake, persistent decision history, UI and protected evidence collection are not implemented by this phase. No new migration, release version, merge or deployment.

#### T165 — The Finance Suite bot asks RAR-AI with the chat's context, never a figure

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks (2026-12-26); not merged or live. Owner's design 2026-12-26 (every site bot a child of RAR-AI that knows its system, answers by role and keeps privacy); T163 named this as the next step. No Worker change: the `finance` child already takes role, lines and facts, and they reach only the paid child model (ADR18).
- Changes: `finance/rarbot.js` sends, with a question its rules cannot answer (after the user agreed once, as in T152), what `finance/rarbot-talk.js` `ai()` builds: up to 6 of the chat's last lines that hold no digit, `৳` or `@` (the question itself and the bot's "ask RAR-AI?" line left out) and facts that say what the app is, the person's role, the page they are on and the pages they may open. No figure, party or account is ever a fact. `finance/rar-ai-ask/handler.js` reads the role from the database (Admin and Boss as `admin`, the rest `staff`), keeps at most 6 lines and 20 facts of at most 400 characters (6,000 for the facts), drops any line or fact with an amount, a number, an email address or a Distribution party's name, and answers PROVIDER_EMPTY as "unknown". The answer's source reads "RAR-AI" when RAR-AI sent no note names; the limit message no longer says "today". Finance Suite v6.286 (nabiad).
- Files: integrations/bot/finance (rarbot.js, rarbot-talk.js, rar-ai-ask/handler.js), integrations/bot/README.md, docs/04 (ADR18), 06, RUNBOOK; in nabiad also tests/unit/rar-ai-ask-test.mjs, tests/ui/rarbot-live-test.js, docs/guides/rar-ai-ask.md, the version files.
- Verification (2026-12-26, cloud container): `node tests/unit/rar-ai-ask-test.mjs` in the nabiad clone 37 checks passed (new: the role comes from the database; only lines with no amount, number or party go on; private facts dropped and cut to 400; boss asks as admin; last 6 lines; facts stop at 6,000 characters; wrong shapes left out; PROVIDER_EMPTY is "unknown"); `talk.test.cjs` passed; `build.mjs --check` matches; nabiad's `scripts/check-perf-budget.py` passed (rarbot.js 34,992 of 35,000 B gz). NOT_RUN here: `tests/ui/rarbot-live-test.js` (no browser in this container; it runs in nabiad's CI), a live answer.
- Order of deployment: RAR-AI with T163 or later first; an older RAR-AI refuses a request with a role (VALIDATION), and the bot then says RAR-AI is off.
- Needs separate owner approval: merge (in nabiad a merge publishes app.nabiad.com), deploying the Edge Function, switching the child on.

#### T164 — The nabiad.com staff bot asks RAR-AI with what the person may see

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks (2026-12-26); not merged or live. Owner's design 2026-12-26 ("সব গুলো bot কেই Smart & intelligent করে বানিয়ে দিন … সঠিক, নির্ভুল & গোপনীয়তা রক্ষা করে"); builds on T163 (ADR18), whose child `nabiad-staff` already exists. No Worker change.
- Changes: `RAR_AI_Parent` takes `$who` (shop or staff) and reads the staff child's own token from `RAR_AI_PARENT_STAFF_ID` and `RAR_AI_PARENT_STAFF_SECRET`; the shop token never opens the staff path. `RAR_AI_Bot_Answers::missed()`, `role()` (admin when the person can manage the site, else staff) and `parent_facts()`: matching products (and the product on the page) with price, stock and category, out-of-stock and low-stock lists, and for shop staff today's and the last 7 days' order counts and totals by status; limited /staff people get products and stock only. `RAR_AI_Bot::ask` asks RAR-AI only when the rules miss, with the last six lines of the person's own chat; the answer is stored with source "RAR-AI" and still never acts (drafts still need Approve). Plugin rar-ai-admin 2.10.0.
- Files: integrations/bot/wordpress/rar-ai-admin (rar-ai-admin.php, includes/class-rar-ai-parent.php, class-rar-ai-bot.php, class-rar-ai-bot-answers.php), wordpress/tests/rar-ai-shop-sense.test.php (+ stubs/order-util.php), integrations/bot/README.md, docs/04 (ADR18), 06, RUNBOOK, APPROVAL_REGISTER.
- Verification (2026-12-26, cloud container): `php integrations/bot/wordpress/tests/rar-ai-shop-sense.test.php` 47 checks passed (10 new: a missed staff question is marked; facts hold the matching product, out and low stock, order counts and totals, never a shopper; admin role; limited people get no orders; the staff path needs its own token; it asks with that token and role; a question with a phone number never leaves); `talk.test.cjs` passed. NOT_RUN: the WordPress browser tests, a live answer.
- Needs separate owner approval: merge; the staff service token, its wp-config.php constants and the live install (backup first).

#### T163 — Site bots ask RAR-AI, their parent, with their own facts and the conversation (ADR18)

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks (2026-12-26); not merged, migrated or live. Owner's design 2026-12-26 (Asia/Dhaka) in the rar-ai channel: RAR-AI is the parent; each site bot is a child that knows its own system, answers by role and asks RAR-AI where it is stuck, and those cases should help the child improve. Owner's pick the same day: "Paid Gemini" (no training on customer, staff or finance text). Builds on T162.
- Changes: ADR18 (04_TRD.md). POST /api/v1/children/ask takes `role`, up to 6 conversation lines and up to 20 facts with optional ids and returns `picks`; new child `nabiad-shop`; `services/childAi.ts` (configuration from `GEMINI_CHILD_API_KEY`, `CHILD_AI_MODEL`, `CHILD_AI_PRICE`, `CHILD_AI_MONTHLY_USD`, `CHILD_AI_DATA_POLICY`; worst-case cost; prompt; answer check); `reservePaidChildCall`/`settlePaidChildCall` with migration 0027 `child_spend`; without the paid model a public child gets no AI and the others keep T152 unchanged. nabiad.com plugin 2.9.0: `RAR_AI_Parent` (service token from wp-config.php constants, one retry on BUSY), the shop bot asks RAR-AI only when its rules miss, with public product facts and the last six chat lines (lines with a phone number or email left out), RAR-AI's picks become cards only for products it was sent; Tools → RAR-AI shows whether the connection is on.
- Files: shared/contracts/children.ts, shared/limits/index.ts, worker/src/api/children.ts, worker/src/services/childAi.ts, worker/src/repositories/children.ts, worker/src/env.ts, migrations/0027_child_spend.sql, wrangler.staging.example.jsonc, tests/unit/child-ai.test.ts, tests/integration/children.test.ts, integrations/bot/wordpress/rar-ai-admin (rar-ai-admin.php, assets/bot.js, includes/class-rar-ai-parent.php, class-rar-ai-shop.php, class-rar-ai-shop-answers.php), integrations/bot/wordpress/tests/rar-ai-shop-sense.test.php, integrations/bot/README.md, docs/04, 05, 06, RUNBOOK, APPROVAL_REGISTER.
- Verification (2026-12-26, cloud container): `php integrations/bot/wordpress/tests/rar-ai-shop-sense.test.php` 37 checks passed (13 new for RAR-AI: not set up sends nothing, a missed question gets RAR-AI's answer, picks only among products sent, service token and no Origin, phone line left out, no sales figures, stock counts or costs in facts, email question never sent, answered questions not sent, cap or failure keeps the rules' answer, one retry on BUSY); `talk.test.cjs` passed; prettier on the changed TypeScript. Lint, typecheck, unit, integration (with 7 new paid-child tests and tests/unit/child-ai.test.ts), build, bundle and e2e passed in CI on PR #99 (head eb51fc5, 2026-12-26), after three fixes found there: a non-null assertion in the unit test, a Worker type pulled into the unit tsconfig, and `child_spend` missing from the test helpers' table lists. This container has no node_modules; installing the project's packages needs the owner's yes. NOT_RUN: a live answer from the paid key, the WordPress browser tests, a real phone.
- Next (separate tasks): the staff bot as a child with role-limited facts; the Finance Suite bot sending its facts and conversation; SmartDocs; a list of questions children missed for teaching them; offline answers from the owner's PC (AAB-005).
- Needs separate owner approval: merge; migration 0027 on staging; Google billing, key and cap (owner's own steps); the shop's Access service token and wp-config.php constants; deployment and the live install (backup first).

#### T162 — Shop bot follows the conversation and understands the kind of scent

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks (2026-12-25); not merged or live. Owner request 2026-12-25 with six phone screenshots of the nabiad.com shop bot ("unsmart"): "আমি long lasting fresh type কিছু perfume খুঁজছি" got only a general EDP/EDT answer with no products; "এইখানে কি সেই রকম কিছু আছে?" got "এই নামে কিছু পাইনি"; "এইটার মধ্যে কোনটা বেস্ট হবে?" got "ঠিক ওই নামে কিছু পাইনি"; "আমি একটা নিবো" got "এটা ঠিক বুঝতে পারিনি". Same day he described the goal for every site bot (children of RAR-AI that know their own system fully, answer by role, keep privacy, and ask RAR-AI when stuck); the AI part waits on his choice of provider and an ADR17 change. This task is the rules part only: no AI call, nothing sent out.
- Cause: answers read each question alone. talk/shop.json answered "lasting" before any product search; follow-ups had no rule for "the products just shown"; "1000-এর মধ্যে" with a hyphen did not read as a budget.
- Changes: new `includes/class-rar-ai-shop-sense.php` (pure functions, no WordPress call): kinds of scent (long lasting, fresh, sweet, woody, floral, strong) from Bangla, romanized and English words; `rank()` orders products by the scents asked for (description, tags, EDP/EDT/parfum from the name), stock, sales, discount and rating, and gives only reasons that are true of that product. `RAR_AI_Shop_Answers::sense()` runs before the ready answers: a scent request shows matching products with one line of general advice; "এর মধ্যে কোনটা ভালো" picks the best of the products just shown with its reasons and asks "cart-এ দেব?"; "হ্যাঁ" or "একটা নিবো" then puts that one in the cart (the browser adds it, as for a product asked for by name); "একটা নিবো" with several shown advises first, with none shown asks which; "সেই রকম কিছু আছে" goes on with the scent asked for; "২ নম্বরটা দিন" now adds the second product. When nothing in stock is described with the scent asked for, it says so instead of pretending. The scents and a "cart" marker travel in the existing `about` text (markers start with "~", never search words). Budget words accept "-এর". Plugin rar-ai-admin 2.8.0.
- Files: integrations/bot/wordpress/rar-ai-admin (rar-ai-admin.php, includes/class-rar-ai-shop-sense.php, includes/class-rar-ai-shop-answers.php), wordpress/tests/rar-ai-shop-sense.test.php, integrations/bot/README.md, docs/06.
- Verification (2026-12-25, cloud container): `php integrations/bot/wordpress/tests/rar-ai-shop-sense.test.php` (new: 24 checks, the four screenshot questions among them, on made-up products in SQLite behind a stand-in for $wpdb and WooCommerce) passed; `talk.test.cjs` passed; `build.mjs --check` against the nabiad.com clone matches. NOT_RUN: the WordPress browser tests (need a local WordPress; installing it needs the owner's yes), real nabiad.com product descriptions (this container cannot reach the site), a real phone.
- Needs separate owner approval: merge and the live install (backup first).

#### T161 — Site bots: a clear button in the header, a greeting without the name, the voice panel never under the robot

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks (2026-12-25); not merged or live. Owner request 2026-12-25 with three phone screenshots of the nabiad.com shop bot: a chat clear icon button in the header beside the colour button (typing "chat clear করুন" got "এটা ঠিক বুঝতে পারিনি"); the greeting should not say "আমি RAR-AI" (his text: "শুভ দুপুর! আমি Nabiad-এর স্বয়ংক্রিয় assistant। …"); in voice mode the robot sat on the voice panel's buttons.
- Cause of the overlap: each bot put the voice panel (and the chat on a wide screen) beside the robot and then only pushed it back inside the window, so with the robot near the middle the panel slid under it, and the robot is drawn above the panels.
- Changes: look.js has one `beside()` for every bot: a panel goes beside the robot only when it fits, otherwise above or below it on the side with more room; the voice panel is also drawn above the robot. A ↻ button before ✕ in every bot's header asks "এই chat-এর সব লেখা মুছে দেব?" first; "মুছে দিন" clears it (shop: this tab's chat and a fresh greeting; staff: the user's own rows through the existing DELETE /log; Finance: the T156 path). The shop and staff bots also take "chat clear করুন" in words, without sending it to the server. Greetings say "আমি {site}-এর স্বয়ংক্রিয় assistant" (shop) and "আমি আপনার নিজের assistant" (staff, Finance); the voice panel says "বলছি…" instead of "RAR-AI বলছে…". The answer to "তুমি কে / your name" still names RAR-AI.
- Files: integrations/bot/look.js, finance/rarbot.js, wordpress/rar-ai-admin (assets/bot.js, includes/class-rar-ai-bot-answers.php, rar-ai-admin.php); docs/06. Finance Suite release v6.282, plugin rar-ai-admin 2.7.0.
- Verification (2026-12-25, cloud container): `talk.test.cjs` passed; `build.mjs --check` against both site clones matches; a Node check of `beside()` over 6 window sizes × 20 robot places × 3 panels found no panel on the robot or outside the window (the old rule failed 84 of them); Finance `rarbot.js` 34,951 of 35,000 B gzip. Finance `rarbot-test` and `rarbot-live-test`, with new checks for the header button and five robot places in voice mode at 1280 and 390px, passed in `nabiad` CI run 51771520297 (PR #293); Playwright is not installed in this container. NOT_RUN: the WordPress browser tests (need a local WordPress) and a real phone.
- Needs separate owner approval: merge and every deployment (nabiad.com needs a backup first).

#### T160 — Today's free usage ring beside the account row and under the composer

- Phase / priority / status: UI01 follow-up / P2 / DONE for code and automated checks (2026-12-25); not merged or live. Owner requests 2026-12-25: a dynamic coloured usage-limit icon beside the Owner row (sketch; red and green were only to explain), then a usage line under the composer like "Session: 3% · resets in 1h 22m" (two screenshots).
- Changes: a 20px ring and the used share beside the account row, and a 14px ring with "আজ ৩০% · ৫ঘ ২০মি পরে নতুন" under the composer (docs/03_UI_Spec.md "T160"); exact numbers in the tooltip and for screen readers. One shared read of GET /api/v1/usage: a member's daily share, otherwise the owner's OpenRouter line, whose limit is what the family pool still leaves the owner. Read on open, when the tab becomes visible and after every answer (a window event from the chat page). Success, warning and danger tokens at 40% and 15% left; reset time = next UTC midnight like the server's day buckets; release 1.160. No new route, limit system, schema, permission or token; no Worker change.
- Files: web/src/features/usage (todayUsage.ts, useTodayUsage.ts, usageEvents.ts, UsageRing.tsx, ComposerUsage.tsx, usage.module.css); web/src/app/AppShell.tsx; web/src/features/chat/ChatPage.tsx; bn/en dictionaries; web/src/features/settings/releases.ts; docs/03, docs/06; tests unit ui/usage-ring, e2e usage-ring.
- N03: main measured 199.8 KiB of the 200 KiB first download before this task; the ring alone made it 200.5 KiB, and loading it lazily did not help (Rolldown split a shared chunk, 200.1 to 200.4 KiB). With the composer line it is 201.0 KiB. Owner decision 2026-12-25 16:02 ("সীমা 205 করুন"): N03 raised to 205 KiB in docs/01_PRD.md and scripts/bundle-budget.mjs (APPROVAL_REGISTER).
- Verification (2026-12-25, GitHub CI run 51767360295 on 9bd01d6; dependencies were not installed in this container): secret scan, lint, typecheck, unit (57 files, incl. usage-ring 5), integration 635, build, bundle budget 201.0 of 205 KiB and Playwright 555 passed, 7 skipped (usage-ring 3 tests on desktop and mobile) passed. Not looked at on a real phone or PC yet.
- Needs separate owner approval: merge and every deployment.

#### T159 — The app works out today's Bangla date for the AI

- Phase / priority / status: Chat context follow-up / P1 / DONE for code and automated checks (2026-12-25); not merged or live. Owner report 2026-12-25: asked in Chat for today's Bangla date, Gemini 3.1 Flash Lite and a Nemotron free model said ১১ পৌষ ১৪৩৩; by Bangladesh's calendar it is ১০ পৌষ ১৪৩৩.
- Cause: the system instruction gave only the Gregorian date (2026-12-25), so each model converted it to Bangla itself and small free models get that wrong.
- Changes: worker/src/services/banglaDate.ts works out today in Asia/Dhaka with its weekday and the Bangla date by the 2019 Bangla Academy revision (1 Boishakh 14 April; Boishakh to Ashwin 31 days; Kartik, Ogrohayon, Poush, Magh, Chaitra 30; Falgun 29, or 30 when its February is in a Gregorian leap year; year = Gregorian year minus 593 from 14 April, else minus 594). chatSystemInstruction adds it to the existing date line, in Bangla numerals and in Latin letters, and tells the model to use it exactly. Rules checked 2026-12-25 against https://en.wikipedia.org/wiki/Bangladeshi_national_calendar (month starts table) and the Dhaka Tribune report of the revision (https://www.dhakatribune.com/amp/bangladesh/191106/ashshin-in-31-days-in-revised-bangla-calendar). Release 1.159. No route, schema, provider or permission change; Agent and site-bot prompts are unchanged.
- Files: worker services/banglaDate.ts (new), services/context.ts; web settings/releases.ts; docs/04, 06; tests unit bangla-date (new).
- Verification (2026-12-25, cloud container): lint, typecheck, unit 553 (new bangla-date: today 10 Poush 1433, Dhaka midnight, all 12 month starts, 14 April new year, Falgun 29 and 30 days, 21 February / 26 March / 16 December, whole-year sweeps), integration 635, build (web and worker dry run), bundle budget and secret scan passed. The owner/present system instruction is 2,983 to 2,988 code points (under 3,000). Whether free models now repeat the given date was not tried against a live model (CI mocks providers).
- Needs separate owner approval: merge and every deployment.

#### T158 — More free models and room for 20 to 25 users

- Phase / priority / status: ADR11 / free-model follow-up / P1 / DONE for code and automated checks (2026-12-25); not merged or live. Owner request 2026-12-25 with two Settings screenshots: many paid models were listed but no free models were added; set things up so that about 20 to 25 users can be added with somewhat higher limits.
- Causes found: the paid list comes from the live OpenRouter registry by itself, while the free lists are hand-written operator settings (3 OpenRouter, 2 Gemini, 2 Groq on staging). Members were capped at 10, and the members' daily limits must fit inside the OpenRouter pool, which the code never let above 45. "Checked for Agent: 0" is not a code fault: Agent needs dated AGENT_MODEL_POLICY and AGENT_DATA_POLICY entries (renewed within 7 days), which are empty in the example config.
- Changes: members cap 25 (ADR11 amendment); DAILY_ATTEMPT_LIMIT still defaults to 45 and may now be set up to 1,000 (OpenRouter's free limit for an account that bought at least 10 credits; https://openrouter.ai/docs/api-reference/limits read 2026-12-25); FREE_MODEL_ALLOWLIST entry `*:free` adds every other zero-priced `:free` model of the live registry (at most 30, by name, never `openrouter/free`); the invite form suggests 20 a day, lowered to what the pool still has; example config lists Gemini Flash models marked "Free of charge" on the official pricing page (read 2026-12-25; its Free Tier says data is used to improve Google's products) and a third Groq model; release 1.158. No migration (the schema already allows a pool and member limits up to 1,000), no new route, no new provider, no change to Agent eligibility or the egress rules.
- Files: shared/limits; worker services/quota.ts, providers/model-policy.ts, providers/openrouter.ts; web members/MembersPage.tsx, settings/releases.ts; wrangler.staging.example.jsonc; docs/01, 04, 06, APPROVAL_REGISTER; tests unit (model-policy, turn-validation, errors, gemini), integration (members, account-quota), e2e (members).
- Verification (2026-12-25, cloud container): lint, typecheck, unit 542, integration 634, build (web and worker dry run), bundle budget and secret scan passed. Playwright could not start here (no browser installed), so the e2e run is left to CI.
- Follow-up in the same PR (owner message 2026-12-25: the paid list needs only 10 to 15 popular, best, latest, fast, secure, cost-efficient models; "Venice: Uncensored" should not be there): the paid list offers at most 15 models, the newest and then the cheapest other model of each well-known maker first; uncensored and role-play models are never offered; an earlier approval (Mistral Nemo) stays approved and listed (docs/04_TRD.md "ADR10 amendment T158"). Files: worker services/paid/pricing.ts, api/admin.ts; tests unit paid-pricing, integration paid-routing. Which models are on the list depends on the live registry, so the exact list is NOT verified here (OpenRouter's model list could not be read in full from this container).
- Not changed, for the owner to decide: at most 3 people get an answer at the same moment (schema CHECK 1-3) and 10 free answers a minute for the whole family; new free providers (each needs its official origin verified, an adapter and an ADR12 entry).
- Needs separate owner approval: merge (this changes ADR11's member cap and the 45/day ceiling), the private staging config, Access emails for new members, and every deployment.

#### T157 — The site bots understand more everyday questions

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks (2026-12-24); not merged or live. Owner request 2026-12-24: train all bots so that they answer as many human questions and dialogues as possible, about Finance Suite, the nabiad.com shop, and staff and admin work.
- Changes: one shared set of words, small talk and ready answers (`integrations/bot/talk/`) for the Finance bot (JavaScript) and the nabiad.com bots (PHP); romanized Bangla, small typing mistakes, sums, dates and follow-ups; comparisons, best and slow sellers, averages and status counts from the site's own data; an answer that finds nothing offers two questions it can answer; an administrator can teach the nabiad.com bots on Tools → RAR-AI. Still rules only: no AI model, no new route, no change to the RAR-AI app, its database or its data rules. The customer bot still gives no orders, customers, stock counts, cost or sales.
- Files: integrations/bot (talk, finance, wordpress, look.js, build.mjs, tests, README). Finance Suite release v6.281, plugin rar-ai-admin 2.6.0.
- Verification (2026-12-24, cloud container, demo data): useful answers before the change: Finance 31 of 95, shop 17 of 70, staff 14 of 57. A fourth list written after the rules, first run: Finance 20 of 25, shop 23 of 25, staff 23 of 25 (two of its misses were then judged as correct answers or mended). The same author wrote rules and lists, so real users will do worse than these numbers.
- NOT_RUN: a real phone, the live WordPress with its theme and other plugins.
- Needs separate owner approval: merge and every deployment.

#### T156 — Finance bot repeats an answer and clears the chat

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks; live since 2026-12-24 (Finance v6.280). Owner request with a screenshot 2026-12-24: "ekon bolen" and "chat clear koren" both got only "RAR-AI's notes do not answer this".
- Changes: "say it now" words answer the user's last real question again; a request to clear the chat asks first and deletes only the signed-in user's own rows (existing grant and row policy of `bot_messages`, no database change); the reply when nothing matches points to "help"; the consent text says that later unanswered questions may go straight to an outside AI (behaviour unchanged since T152: one yes per user and device). The build drops end-of-line comments from the Finance copy to stay inside its size budget.
- Files: integrations/bot/finance/rarbot.js, integrations/bot/build.mjs; docs/06. Finance Suite release v6.280.
- Verification (2026-12-24, cloud container): in the Finance Suite clone `rarbot-test` and `rarbot-live-test` passed with new checks (repeat; ask first; "no"; server down; other users' rows untouched); `rarbot.js` 34,880 of 35,000 B gzip.
- Needs separate owner approval: merge and every deployment.

#### T155 — Finance bot names what needs a look

- Phase / priority / status: R31c follow-up / P1 / DONE for code and automated checks; live since 2026-12-24 (Finance v6.279). Owner request with screenshots 2026-12-24: the greeting said two things need a look, but "kon dui taa bisoy?" was answered with "I do not know" and an offer to ask RAR-AI.
- Changes: the greeting for Admin and Boss lists the items (three at most, then a count); a short question about "which ones" is answered from the app's own alerts when the bot said it in its last three messages, in Bangla, romanized Bangla and English, and does not leave the app. No change to the RAR-AI app, its routes or data.
- Files: integrations/bot/finance/rarbot.js; docs/06. Finance Suite release v6.279.
- Verification (2026-12-24, cloud container): in the Finance Suite clone `rarbot-test` (with new checks for the greeting, five wordings and one unrelated question, PC and phone width) and `rarbot-live-test` passed; `rarbot.js` 34,599 of 35,000 B gzip.
- Needs separate owner approval: merge and every deployment.

#### T154 — Short notices in the app and the site bots

- Phase / priority / status: UI01 follow-up / P2 / DONE for code and automated checks (2026-12-24); live since 2026-12-24 (commit 6d26d1e). Owner request with screenshots 2026-12-24 ("such a big notice is not needed").
- Changes: the first-message notice is three short sentences (what is sent, that providers may keep and use it, no passwords or bank details); the bots' microphone, AI and "I do not know" texts are one or two short lines; the Finance bot says when RAR-AI is not switched on for a person; `.gitattributes` keeps LF line endings, because CRLF files made the build on the owner's PC larger than the one CI checks. voice: a bot says so when the site itself turns the microphone off, and voice mode keeps the words already shown when the phone ends without a final result. Release 1.154. No migration, route or token change.
- Files: web locales, releases; integrations/bot finance and wordpress; .gitattributes; docs/03, 05, 06, RUNBOOK.
- Verification: 2026-12-24, in the cloud container: lint, typecheck, unit tests, web and worker dry-run build, bundle budget 199.8 of 200 KiB and secret-scan passed. Playwright: 154 of 158 passed first; the 4 failures (2 tests on desktop and mobile) asserted the old long notice; after the two assertions followed the new text, their two files passed (40 of 40). Bots: nabiad `rarbot-test`, `rarbot-live-test` and size budget passed; the shop bot's voice passed a throwaway browser check with the microphone header off and on, phone and PC width. The WordPress suites were not run (no WordPress site in the container). Cause of the shop bot's silent microphone: nabiad.com's `.htaccess` sent `Permissions-Policy: microphone=()`; set to `microphone=(self)` on the live site 2026-12-24 after the owner's yes (backup `~/rar-ai-backups/htaccess-before-mic-20261224`).
- Needs separate owner approval: merge and every deployment.

#### T153 — Auto skips a provider that was just rate-limited

- Phase / priority / status: UI01 follow-up / P1 / DONE for code and automated checks (2026-12-24); live since 2026-12-24 (commit 6d26d1e). Owner pick 2026-12-24 ("Auto fix build করুন") after a review of FreeLLMAPI (one of its ideas: cool a provider after a 429 and route to the next).
- Changes: turn body `auto: true`; POST /turns refuses an Auto turn to a cooling provider with PROVIDER_RATE_LIMIT before acceptance (docs/04_TRD.md, Auto model choice); ChatPage skips that provider's models; site bots prefer a provider that is not cooling; release 1.153. No migration, no new route, no second AI call.
- Files: worker validation/turns.ts, api/turns.ts, api/children.ts, services/paid/routing.ts (providerCooling exported); web chatApi.ts, ChatPage.tsx, settings/releases.ts; docs/04, 06; tests unit turn-validation, integration auto-cooling (new), e2e auto-model.
- Verification (2026-12-24, this container): lint, typecheck, unit 538, integration 633, build and bundle budget (199.99 of 200 KiB; ChatPage uses the HTTP status for the per-provider skip to stay inside it) passed. Playwright could not start here (its browser is not installed in this container), so the e2e run is left to CI.

#### T152 — Site bots ask RAR-AI (children of RAR-AI)

- Phase / priority / status: R31c / P2 / DONE for the RAR-AI code and automated checks (2026-12-24); live since 2026-12-24. Owner request 2026-12-24 (RAR-AI is the mother, the bots and next projects are its children); plan approved by card the same day for a test copy only.
- Changes: migration 0026; POST /api/v1/children/ask with its own Access audience (ADR17); GET/PATCH /api/v1/admin/children; PATCH /api/v1/knowledge/:id; "যুক্ত bot" in Settings; "Bot-কে দেখাও" on a note; shared `Switch`; release 1.152.
- Files: migrations/0026_children.sql; shared contracts children.ts and knowledge.ts, privateData.ts, autoModel.ts (moved from web), limits; worker api/repository children.ts, childAnswer.ts, machine.ts auth, router, knowledge, models, env, log, index; web BotsSection, KnowledgeSection, Switch; wrangler configs; docs; tests.
- Verification: (2026-12-24, this container) lint, typecheck, unit 520, secret scan and bundle budget passed; the full Playwright run passed (544 passed, 6 skipped). Integration: 628 of 629 at first, one table list in members.test.ts did not know the new tables; it passed after the fix together with children.test.ts. CI then failed one mobile test on a slow run: a menu opened while the app was loading closed when sign-in finished (older bug in AppShell). Fixed, with a test that failed before the fix.
- Finance Suite side: `integrations/bot/finance` (bot, Edge Function `rar-ai-ask`), synced to the nabiad repository as v6.277 (draft). Test copy (2026-12-24): the real Worker with a fresh local D1, the real function and the real Finance page answered from a shared note, kept an amount with a party name in, asked no AI without a matching note, and stored one count and no turn. Stand-ins: Access, Supabase, the AI and all data.
- Live 2026-12-24, each step with the owner's approval: migration 0026, the Access application and token, the Worker settings, the Supabase function and settings (role admin only), Finance Suite v6.277. The switch in Settings and every note start off. NOT_RUN: a live AI answer to a site bot.

#### T151 — Knowledge about the owner's projects, websites and work rules

- Phase / priority / status: R31b / P1 / DONE for code and automated checks (2026-12-23). Owner request 2026-12-23 (RAR-AI should know all existing projects, office work and websites), owner decision by card the same day: general notes first, no customer or money data, free AI only.
- Changes: migration 0025 (new table), GET/POST /api/v1/knowledge, DELETE /api/v1/knowledge/:id, note choice per question, Knowledge section on the Memory page, release 1.151.
- The notes themselves are private: the owner adds them in the app from a file. They are never part of this public repository.
- Files: migrations/0025_knowledge.sql; shared contracts and limits; worker api, repository, service and validation knowledge.ts, context.ts, generation.ts, router.ts; web memory (KnowledgeSection, knowledgeFile, knowledgeText, MemoryPage); docs/01, 03, 04, 05, 06, RUNBOOK, AAB mapping; tests.
- Verification: (2026-12-23, this container) lint, typecheck, unit 492, integration 613, secret scan and the full Playwright run (534 passed, 6 skipped) passed; initial JavaScript stays within 200 KiB. A draft of the owner's real notes (kept outside the repository) was tried with 15 Bangla, English and mixed questions: the right note was sent for each question the notes cover, first in all but one.
- Migration 0025 is live on staging since 2026-12-24 with the owner's approval. NOT_RUN: a live AI answer using these notes, a real phone.

#### T150 — Auto model choice, compact model list and waiting instead of the busy error

- Phase / priority / status: UI01 follow-up / P1 / DONE for code and automated checks (2026-12-23). Owner request with six phone screenshots 2026-12-23: fix the marked model button and list, add free models, answer simple questions at once and send hard ones to a stronger AI automatically.
- Causes found: the button's focus ring was partly under the text box; the native select opened the phone's own large list; a message sent while another answer was running was refused and left an empty chat; `openrouter/free` had given a history question to a 1.7B model.
- Changes: ModelPicker, autoModel, ChatPage send loop, Composer Stop (it could turn into Send during the same click and submit again), InlineAlert, quote style, one accuracy sentence in the system instruction, example model lists. No migration and no route change.
- The live model lists are operator settings: they change only with an authorized staging deployment. No live provider call was made here, so answer quality of the new models is NOT verified.
- Knowledge about the owner's projects is a separate decision (D-AAB-03) and not part of this task.
- Files: web chat (autoModel, ModelPicker, ChatPage, Composer, MessageList, chat.module.css), InlineAlert, controls and Markdown styles, locales, releases; worker context.ts; wrangler.staging.example.jsonc; docs/03, 04, 06; tests.
- Verification (2026-12-23, this container): lint, typecheck, unit 486, integration 607 and the full Playwright run (526 passed, 6 skipped) passed; initial JavaScript 199.8 of 200 KiB. NOT_RUN on a real phone.

#### T149 — Own profile, app section and update popup

- Phase / priority / status: UI01 follow-up / P1 / DONE for code and automated checks (2026-12-23). Owner request with two reference screenshots 2026-12-23: app download link, app information and profile update in Settings, and the update notice as a small popup at the bottom.
- Changes: each person edits their own name and photo (four small `/api/v1/me` routes; migration 0024, one new table); App and App information sections; UpdatePopup instead of the top alert.
- Follow-up in the same PR (owner comment pinned on the PC screenshot 2026-12-23): the chat text box was too small with a mouse. New token layout.composerMin: 40px there (was 28), text 14px (was 13); touch unchanged.
- Follow-up in the same PR (two more pinned owner comments 2026-12-23): Profile is one line without empty space, and helper texts on Settings are one short line each. The affected Playwright files were run again and passed after three wording updates in tests; the full suite was left to CI.
- Migration 0024 is written and tested here only. Applying it to staging is part of the deployment the owner still has to approve.
- Files: migrations/0024_profile_photos.sql; worker api/me.ts, repositories/profile.ts, validation/profile.ts; web Avatar, UpdatePopup, features/settings (ProfileSection, AppSections, deviceApp, photo, releases, text), session, swUpdate; docs/01, 03, 04, 05, RUNBOOK; tests.
- Design guide evidence: DS-01 PASS (owner's reference screenshots), DS-02 PASS (brand and colours unchanged), DS-03 PASS (existing tokens only), DS-04 NOT_APPLICABLE, DS-05 PASS (existing controls plus Avatar and UpdatePopup), DS-06 PASS for automated checks at 320px and rendered review at 390 and 1366px in light and dark; NOT_RUN on a real phone.
- Verification (2026-12-23, this container): lint, typecheck, unit 482, integration 607, bundle budget (199.1 of 200 KiB) and secret scan passed. Full Playwright: 510 passed, 6 skipped, 8 failed because Settings now has two file inputs; the test selector was narrowed and those 8 passed.
- Remaining manual check: a real photo upload, install and update popup on the owner's phone and PC after a separately authorized staging deployment.
