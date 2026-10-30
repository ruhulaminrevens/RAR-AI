# 06 — Atomic implementation roadmap and execution tracker

Status: documentation baseline only. **All implementation tasks are TODO.** The current request authorizes planning and GitHub upload, not application development or deployment. No command below has been executed as an application test; scripts do not exist yet.

References: [PRD](01_PRD.md), [Flows](02_AppFlow.md), [UI](03_UI_Spec.md), [TRD](04_TRD.md), [Schema](05_Schema.md).

## Execution rules

Read all six docs and agent file; select one task whose dependencies are DONE; inspect existing code; implement smallest increment; run listed verification; update this tracker with date/result/evidence; then report next task. Missing prerequisite, credentials or failed checks means BLOCKED, not DONE. Do not guess versions or bypass failed auth/cost gates. T00 is the next eligible planning/verification task after separate implementation authorization. Atomic tasks group only one feature boundary; where failures require more work, append child tasks with dependency and verification rather than mark parent complete.

Task priority is release importance, not permission to skip prerequisites. Every task includes phase, priority, requirement traceability, exact expected result, verification and Definition of Done. Tests run with provider mocks except T26's explicitly invoked smoke. No paid service/purchase is authorized by this document.

## Phase 0 — Project Foundation

### T00 — Verify proposed assumptions, authorization to implement, exact versions, free-tier eligibility, Access hostname and D1 capacity.

- Phase / priority / status: 0 / P0 / TODO
- Dependencies: —
- PRD: R01,R03,R05,R07; specifications: 04_TRD.md.
- Expected outcome: Decision register with source URLs, exact compatible package patches, account/hostname proof and documented import limits; no guessed pins.
- Verification: Manual official-doc/account review; no app code before authorization.
- Definition of Done: Gate record complete; owner scope decisions captured; otherwise BLOCKED.
- Evidence / blockers: Not executed; implementation not started.

### T01 — Create runtime/package foundation and repository folders.

- Phase / priority / status: 0 / P0 / TODO
- Dependencies: T00
- PRD: R01,R02,R07; specifications: 04_TRD.md.
- Expected outcome: Exact package pins, lockfile, Node/npm pin, verified compatibility_date; no production secrets.
- Verification: npm ci; npm run typecheck; npm run build
- Definition of Done: Clean reproducible build with version evidence in TRD.
- Evidence / blockers: Not executed; implementation not started.

### T02 — Add validation tooling and CI contracts.

- Phase / priority / status: 0 / P0 / TODO
- Dependencies: T01
- PRD: R01,R03; specifications: 04_TRD.md.
- Expected outcome: Lint/type/unit/integration/build script definitions; mock-only CI; pinned action SHAs.
- Verification: npm run lint; npm run typecheck; npm run test:unit
- Definition of Done: CI passes without provider credentials; secret scan clean.
- Evidence / blockers: Not executed; implementation not started.

## Phase 1 — Database & Authentication

### T03 — Implement D1 migrations and transactional repository primitives.

- Phase / priority / status: 1 / P0 / TODO
- Dependencies: T02
- PRD: R04,R05,R06,R08; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: All schema constraints/indexes, guarded batch helper, snapshot and partial-index support proven.
- Verification: npm run test:integration -- schema
- Definition of Done: Actual local D1/Workers binding tests prove rollback, lease and concurrent guard behavior.
- Evidence / blockers: Not executed; implementation not started.

### T04 — Implement owner provisioning and JWT validation.

- Phase / priority / status: 1 / P0 / TODO
- Dependencies: T03
- PRD: R01; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: Trusted issuer/JWKS/audience/subject checking; no public enrollment or runtime auth bypass.
- Verification: npm run test:integration -- auth
- Definition of Done: Forged/expired/wrong-sub/aud and missing tokens denied; valid owner accepted.
- Evidence / blockers: Not executed; implementation not started.

### T05 — Configure staging Access topology and validate direct-origin protection.

- Phase / priority / status: 1 / P0 / TODO
- Dependencies: T04
- PRD: R01,R07; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: Same-origin protected hostname, preview restrictions, PWA session behavior and logout procedure.
- Verification: Manual real-host Access and direct-origin negative tests
- Definition of Done: Owner login succeeds on Windows/Android; no direct-origin data or quota access; no unapproved purchases.
- Evidence / blockers: Not executed; implementation not started.

### T06 — Implement /me and settings persistence.

- Phase / priority / status: 1 / P0 / TODO
- Dependencies: T05
- PRD: R01,R09; specifications: 05_Schema.md + 04_TRD.md.
- Expected outcome: Sanitized bootstrap, validated preferences and revision CAS.
- Verification: npm run test:integration -- settings
- Definition of Done: Defaults, invalid enums, conflicts and unauthorized access covered.
- Evidence / blockers: Not executed; implementation not started.

## Phase 2 — Core Backend & API

### T07 — Implement conversation create/list/read endpoints.

- Phase / priority / status: 2 / P1 / TODO
- Dependencies: T06
- PRD: R04,R05; specifications: 04_TRD.md.
- Expected outcome: Idempotent UUID create, escaped title search, stable cursor and older-turn paging.
- Verification: npm run test:integration -- conversation-read
- Definition of Done: Owner filtering and pagination verified with Unicode fixture.
- Evidence / blockers: Not executed; implementation not started.

### T08 — Implement rename/delete and revision guards.

- Phase / priority / status: 2 / P1 / TODO
- Dependencies: T07
- PRD: R04,R05; specifications: 04_TRD.md.
- Expected outcome: CAS mutation, active-generation delete block and hard-delete cascade.
- Verification: npm run test:integration -- conversation-write
- Definition of Done: Concurrent rename/delete and stale revisions cannot silently overwrite.
- Evidence / blockers: Not executed; implementation not started.

### T09 — Implement free-only model registry.

- Phase / priority / status: 2 / P0 / TODO
- Dependencies: T06
- PRD: R03; specifications: 04_TRD.md.
- Expected outcome: Strict upstream URL, sanitized text-only model allowlist,5-minute cache and fail-closed behavior.
- Verification: npm run test:unit -- model-policy
- Definition of Done: Paid IDs, stale registry, malformed prices, plugins/fallback injection rejected.
- Evidence / blockers: Not executed; implementation not started.

### T10 — Implement turn reservation and local quota API.

- Phase / priority / status: 2 / P0 / TODO
- Dependencies: T07,T09
- PRD: R02,R05,R08; specifications: 04_TRD.md.
- Expected outcome: Atomic idempotency, owner lease, UTC day/minute accounting and stale recovery.
- Verification: npm run test:integration -- turn-reservation
- Definition of Done: Concurrent devices and duplicate request IDs produce one accepted dispatch; quota does not reset on delete.
- Evidence / blockers: Not executed; implementation not started.

### T11 — Implement provider streaming adapter and context assembly.

- Phase / priority / status: 2 / P0 / TODO
- Dependencies: T10
- PRD: R02,R03,R08; specifications: 04_TRD.md.
- Expected outcome: Bounded successful-turn context; safe SSE parsing, timeouts, no hidden retries or tools.
- Verification: npm run test:unit -- provider-stream
- Definition of Done: Chunk split/error/DONE/empty/context-limit fixtures pass with mocked upstream.
- Evidence / blockers: Not executed; implementation not started.

### T12 — Connect generation finalization/status/cancel.

- Phase / priority / status: 2 / P0 / TODO
- Dependencies: T11
- PRD: R02,R05,R08; specifications: 04_TRD.md.
- Expected outcome: Durable terminal states, request status reconciliation, cancel/complete race and no replay.
- Verification: npm run test:integration -- generation
- Definition of Done: At most one terminal transition; DB failure never emits completed; crash test never auto-replays.
- Evidence / blockers: Not executed; implementation not started.

### T13 — Implement consistent JSON export.

- Phase / priority / status: 2 / P1 / TODO
- Dependencies: T08,T12
- PRD: R06; specifications: 04_TRD.md.
- Expected outcome: Versioned owned snapshot and explicit active-turn omission; no identity/key/usage export.
- Verification: npm run test:integration -- export
- Definition of Done: Unicode round trip and snapshot integrity verified; oversized exports fail explicitly.
- Evidence / blockers: Not executed; implementation not started.

### T14 — Implement validated atomic import and storage admission.

- Phase / priority / status: 2 / P1 / TODO
- Dependencies: T13
- PRD: R06; specifications: 04_TRD.md.
- Expected outcome: Preview contract, regenerated IDs, strict bounds/unknown fields and exportability reservation.
- Verification: npm run test:integration -- import
- Definition of Done: Bad single record rolls back entire import; cap/race tests pass; no provider requests.
- Evidence / blockers: Not executed; implementation not started.

## Phase 3 — Frontend & UI Integration

### T15 — Implement tokens, locale dictionaries and shared controls.

- Phase / priority / status: 3 / P0 / TODO
- Dependencies: T02,T06
- PRD: R07,R09; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Exact UI tokens, keyboard dialogs, safe Markdown and light/dark/system theme.
- Verification: npm run test:unit -- ui
- Definition of Done: Shared states, locale key parity and hostile Markdown fixtures pass.
- Evidence / blockers: Not executed; implementation not started.

### T16 — Implement app shell, routing and auth lifecycle.

- Phase / priority / status: 3 / P0 / TODO
- Dependencies: T05,T15
- PRD: R01,R07; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Deep links, denied/expired/logout flows, drawer and help screen.
- Verification: npm run test:e2e -- auth-navigation
- Definition of Done: No private data after logout or HTML API fallbacks; mobile navigation usable.
- Evidence / blockers: Not executed; implementation not started.

### T17 — Implement model picker, composer and streamed message UI.

- Phase / priority / status: 3 / P0 / TODO
- Dependencies: T12,T16
- PRD: R02,R03,R08; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: IME-safe send, request IDs, Stop, Copy, explicit retry and unsaved-output state.
- Verification: npm run test:e2e -- chat
- Definition of Done: Accepted/delta/completed/error and offline interruption UI match AppFlow.
- Evidence / blockers: Not executed; implementation not started.

### T18 — Implement history, search and multi-device reconciliation.

- Phase / priority / status: 3 / P1 / TODO
- Dependencies: T08,T17
- PRD: R04,R05; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Cursor pagination, rename/delete, focus refresh, draft-safe conflict UI.
- Verification: npm run test:e2e -- history-sync
- Definition of Done: Two contexts see revision updates and preserve unsent draft on conflict.
- Evidence / blockers: Not executed; implementation not started.

### T19 — Implement settings and backup preview/import/export UI.

- Phase / priority / status: 3 / P1 / TODO
- Dependencies: T14,T18
- PRD: R06,R09; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Theme/language controls, readable backup notice and import confirmation.
- Verification: npm run test:e2e -- backup-settings
- Definition of Done: File cancellation, invalid JSON, duplicate copies and failed save keep valid state.
- Evidence / blockers: Not executed; implementation not started.

### T20 — Implement installable PWA and public-only offline shell.

- Phase / priority / status: 3 / P0 / TODO
- Dependencies: T16,T17
- PRD: R07; specifications: 02_AppFlow.md + 03_UI_Spec.md.
- Expected outcome: Manifest/icons, service-worker asset-only cache and update notice.
- Verification: npm run build; manual Windows/Android install tests
- Definition of Done: No private API or transcript cached; deep-link install/update/auth tested.
- Evidence / blockers: Not executed; implementation not started.

## Phase 4 — Edge Cases, Security & Quality Assurance

### T21 — Run security and integrity regression suite.

- Phase / priority / status: 4 / P0 / TODO
- Dependencies: T19,T20
- PRD: R01,R03,R05,R06; specifications: 01_PRD.md + 04_TRD.md + 05_Schema.md.
- Expected outcome: JWT/CSRF/IDOR/XSS/import/model-price/cancel/quota race evidence; fix failures in isolated increments.
- Verification: npm run test:unit; npm run test:integration; npm run test:e2e
- Definition of Done: Every negative case has executed evidence; no skipped critical failures.
- Evidence / blockers: Not executed; implementation not started.

### T22 — Verify accessibility and responsive Bengali rendering.

- Phase / priority / status: 4 / P0 / TODO
- Dependencies: T21
- PRD: R02,R07,R09; specifications: 01_PRD.md + 04_TRD.md + 05_Schema.md.
- Expected outcome: Axe plus keyboard/screen-reader checks, 200% zoom,320px reflow and360/768/1440 screenshots.
- Verification: npm run test:a11y; manual assistive-tech/device review
- Definition of Done: WCAG issues triaged and release-blocking issues fixed; no clipped Bangla.
- Evidence / blockers: Not executed; implementation not started.

### T23 — Verify performance and failure budgets.

- Phase / priority / status: 4 / P0 / TODO
- Dependencies: T22
- PRD: R02,R05,R08; specifications: 01_PRD.md + 04_TRD.md + 05_Schema.md.
- Expected outcome: Bundle budget, API latency measurement, 90s/30s timers, storage outage and multi-device tests.
- Verification: npm run build; npm run test:e2e -- resilience
- Definition of Done: Targets met or deviations documented for owner decision; no fabricated provider latency guarantee.
- Evidence / blockers: Not executed; implementation not started.

## Phase 5 — Deployment & Release Readiness

### T24 — Prepare production configuration and release pipeline.

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T23
- PRD: R01,R03,R07; specifications: 04_TRD.md.
- Expected outcome: Least-privilege deploy secret binding, no-cost limits review, sanitized logging and manual deploy gate.
- Verification: Staging CI rehearsal; configuration/secret audit
- Definition of Done: No staging/prod binding confusion or publicly exposed alternative origin.
- Evidence / blockers: Not executed; implementation not started.

### T25 — Verify backup restoration and rollback.

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T24
- PRD: R04,R05,R06; specifications: 04_TRD.md.
- Expected outcome: Encrypted backup restored to separate DB; old Worker compatible with schema; incident instructions.
- Verification: Manual restore drill plus record/text count comparison
- Definition of Done: Evidence of restored Unicode fidelity and successful rollback; production untouched by drill.
- Evidence / blockers: Not executed; implementation not started.

### T26 — Run final acceptance and optional real-provider smoke.

- Phase / priority / status: 5 / P0 / TODO
- Dependencies: T25
- PRD: R01,R02,R03,R04,R05,R06,R07,R08,R09; specifications: 04_TRD.md.
- Expected outcome: All PRD criteria, 20 language prompts total using available quota, actual host/device evidence.
- Verification: All planned npm checks; manually invoked provider smoke within quota
- Definition of Done: Owner acceptance recorded; failures remain BLOCKED, no automatic paid fallback.
- Evidence / blockers: Not executed; implementation not started.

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

## Documentation review record

Reviewed proposed baseline for requirement-flow-component-contract-entity-task-test links. All nine requirements mapped above. No application source, migrations, dependencies, model requests or deployments were created. Exact package versions, real Access topology/eligibility, D1 import transaction limits, and provider contract behavior remain openly gated in T00. Documents are suitable for architecture review; implementation readiness is conditional on those checks and separate authorization. No production-readiness claim is made.

Local documentation checks performed for this baseline: file presence, nonempty documents, relative Markdown links, all R01–R09 coverage and dependency references/order. These structural checks do not substitute for runtime, security, UI or provider testing. GitHub publication evidence belongs in the completion report, not invented task completion states.

## Change log

2026-10-30: Proposed planning baseline; assumptions A1–A4 recorded; implementation statuses TODO. Future entries must name changed decisions, affected specs and executed verification.
