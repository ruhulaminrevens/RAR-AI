# 02 — Application flow and state machines

Depends on [PRD](01_PRD.md). Owner means the one subject verified by the backend, not a role chosen in UI. Assumptions A1–A4 apply.

## Routes and access

| Route / flow | Access and entry | Components and actions | Validation/API | Success / failure / next |
|---|---|---|---|---|
| / — F01 (R01) | Static entry or Access redirect | Brand, Continue, privacy note | Access handles identity; GET /api/v1/me | Owner -> /chat; expired -> login; unauthorized -> /access-denied |
| /chat — F02 (R02,R03,R07,R08) | Owner; empty conversation | ChatLayout, ModelPicker, Composer, New chat, history drawer | GET /models; Send validates text and POST /conversations then /turns | Stream on /chat/:id; registry failure disables Send; no models -> Retry models |
| /chat/:id — F03 (R02,R04,R05,R08) | Owner; fetch latest thread | MessageList, Composer, Stop, Copy, Retry, Rename, Delete | GET /conversations/:id and /turns; POST /turns; PATCH/DELETE conversation | Final reply stays here; 404 -> /chat with notice; conflict -> refresh prompt; stream failure -> interrupted turn |
| /history — F04 (R04,R05) | Owner; initial page loading | TitleSearch, Load more, Rename, Delete, Open | GET /conversations?query=&cursor=&limit=30; PATCH/DELETE | Open -> /chat/:id; empty -> New chat; failed page retains existing list |
| /settings — F05 (R06,R09) | Owner; current settings | Theme, language, Export, Import, Logout; tabs to Memory, AI & cost and Members (T146; last two owner only) | GET/PATCH /settings; GET /export; POST /import | Updated controls persist; errors keep previous setting; logout -> Access logout then / |
| /help — F06 (R07,R08) | Public shell, no personal data | Install steps, quota explanation, connection status | No personal API required | Return to /chat; offline displays this shell only |
| /access-denied — F07 (R01) | Non-owner or denied Access policy | Generic denial, Sign in again | No data API calls | Login at same origin; no automatic loop |
| Unknown paths | Any | Not-found page, Home | Never route /api errors into HTML fallback | Home -> / |

Access may protect all pages at the gateway. The Worker still verifies every API request. Public shell never implies public API. Deep links use the SPA shell only for navigation paths.

## F01 authentication and lifecycle

Continue initiates Access login using a fixed same-origin return route, not a user-supplied arbitrary redirect. Verify signature/JWKS, issuer, audience, expiry and subject on every API call. Bootstrap GET /me returns only owner display and flags. No app signup, password reset or identity edit. Access manages OTP/identity-provider flows and session expiry; configure session duration in deployment. On 401 clear in-memory messages and pending network streams, preserve an unsent draft only in current memory until explicit sign-in, and show Sign in. On 403 discard private memory and show denied. Logout clears memory/private caches and navigates to the fixed Access logout path; explain that history remains in the cloud. Test logout/reentry on Android installed app.

## F02/F03 generation behavior

Send enabled only with loaded allowed model, nonblank prompt, online connection and no owner-wide active generation known. Server remains authoritative if another device sends concurrently. Enter sends outside IME composition; Shift+Enter inserts newline. Mobile has visible Send and Stop controls. First-send provider-data notice is mandatory per session; acknowledge only in memory.

Create conversation with browser-generated UUID as idempotent ID; if the response is lost, reload that ID before creating another. First title is first 60 Unicode characters of first prompt, never an extra AI request. New empty conversation expires only by owner deletion; it is not hidden silently.

```mermaid
stateDiagram-v2
    [*] --> Ready
    Ready --> Submitting: Send valid prompt
    Submitting --> Ready: validation or revision rejection
    Submitting --> Streaming: accepted turn
    Submitting --> Reconcile: connection lost
    Streaming --> Complete: persisted completion event
    Streaming --> Interrupted: Stop, expiry, or network failure
    Interrupted --> Reconcile: refresh status
    Reconcile --> Complete: server completed
    Reconcile --> Interrupted: stale lease recovered
    Complete --> Ready: next message
    Interrupted --> Submitting: explicit retry with new request ID
```

Before submission the UI generates request_id and remembers it in memory. Duplicate submission of that ID never calls the provider twice. If accepted response is lost, query the turn before retrying. No background replay, no service-worker queue, no implicit automatic retry. Retry creates a new turn referencing retry_of and reuses the original user text; prior failed turn remains labeled. Context assembly excludes failed/interrupted attempts. Successful previous turns plus new input only, within TRD budgets.

Stream events are accepted, delta, completed or error (TRD). Delta updates are in-memory; assistant text is persisted once at finalization or best-effort interruption. Completed event fires only after D1 commit succeeds. If persistence fails, show that visible response is not saved and permit plain-text copy; do not show success. Connection loss triggers one status reconciliation, never a new AI call. If still active, show Refresh status; no resumed streaming claim. Any partial output left only in memory is labeled unsaved.

Stop aborts browser stream and best-effort POST /turns/:id/cancel. Backend races cancel/complete with conditional state transitions. Winning terminal state is returned; terminal state never regresses. If network prevents cancel, explain that provider work may continue until deadline and quota cannot be refunded. After lease expiry backend recovery marks stale turns interrupted on next generation/status request.

## F04 conversation CRUD and sync

History newest updated first with ID tie-break. Debounce title search 250 ms; query max 120 Unicode characters. Search does not inspect message bodies. Cursor is opaque, bound to query/sort; invalid cursor -> clear pagination and reload first page. Rename opens dialog with current title/revision; Enter Save, Escape Cancel; empty title errors inline. PATCH sends expected revision, 409 preserves typed title and offers Reload. Delete confirms exact title and permanent effect; cancel is default focus. Active generation blocks deletion (409). Success removes conversation and returns /chat if viewing it. No trash/undo promise.

Other devices see changes on focus, navigation or Refresh; no realtime sockets. Focus refresh does not erase unsent draft; if remote revision changes, preserve draft and require confirmation to submit against latest thread. Missing/deleted thread -> offer copy draft and new chat. Offline cannot open cached private history or send. Already visible content stays in memory until logout/session loss/page close; offline shell contains none.

## F05 settings and backup

Theme applies optimistic visual preview, rollback on failed PATCH. Language changes labels only, not stored messages or chosen model. Export has idle/loading/download/error states. It downloads versioned JSON for all owned data excluding identity/security/usage metadata. Backup warning: file contains readable chats. Import file picker accepts JSON <=5 MiB; validate structure locally for preview and again server-side. Preview conversation/message counts and warn duplicates become new copies. Confirm Import sends bounded payload; Cancel discards preview. Server rejects whole file on any invalid record; atomic success returns counts. No partial or destructive replace. Successful import refreshes history.

## Controls and accessibility

Primary: Send, Continue, Save, Confirm import. Secondary: New chat, Copy, Refresh, Load more, Cancel, theme/language controls. Destructive: Stop, Delete, Logout; Stop requires no modal, Delete does. Copy reports success/failure via polite status. Tab order is history -> model -> messages -> composer -> Send. Drawer traps focus while open and returns it to trigger on close; Escape closes modal/drawer. Streaming never steals focus or scrolls user away from older messages; show Jump to latest. Failed API calls have stable error banners with safe request ID and relevant explicit action. Loading skeletons must not resemble completed messages.

## Coverage

R01 F01/F07; R02 F02/F03; R03 F02/F03; R04 F03/F04; R05 F03/F04; R06 F05; R07 F02/F06; R08 F02/F03/F06; R09 F03/F05; R10–R18 F08–F12 below; R19–R24 F13–F15 in the Team extension. Every route maps to UI components and contracts in [TRD](04_TRD.md). Test IDs and atomic tasks are in [Plan](06_Plan.md).


## Agent navigation and screens

Top-level mode switch: Chat | Agent | Team, with Devices and Settings in navigation. Switching mode never cancels a task. Agent/Team commands do not run from ordinary Chat messages; explicit “Create task from this” copies text into task preview, not automatic execution.

| Route / flow | Access / entry | Components / actions | Validation and API | Success / failure / next |
|---|---|---|---|---|
| /agent — F08 (R10,R14–R18) | Owner; recent tasks loading | TaskComposer, DevicePicker, WorkspacePicker, BudgetSummary, TaskList; Create task, Open, Refresh | GET devices/tasks; POST tasks {request_id,command,device_id,workspace_id,expected_policy_revision}; missing paired capability disables submit | Queue -> /agent/tasks/:id; no device -> /devices; unknown outcome -> reconcile same request_id |
| /agent/tasks/:id — F09 (R10,R12–R17) | Owner; fetch task snapshot | TaskPlan, StepTimeline, EvidenceList, TaskReport, Cancel, Resume, Respond; View artifact reference | GET task/events; POST cancel/resume/input/approvals; revisions required | Verified report on same route; offline retains visible state labeled stale; terminal failures show evidence and retry-as-new-task action |
| /devices — F10 (R11,R12,R18) | Owner; device inventory | DeviceCard, ConfirmPair, Revoke, Rename; connectivity and capability labels | POST pair-confirm; PATCH/DELETE device; name1..60; fingerprint must match local display | Paired -> task composer; expired pairing -> restart locally; revoked -> local re-pair required |
| /devices/:id/permissions — F11 (R12,R13) | Owner; local capability manifest + server policy | WorkspaceGrant, DomainGrant, RecipeList, Allow/Deny, policy revision | GET/PATCH device policy with expected_revision; server cannot widen local profile; no raw shell field | Policy saved and pending approvals invalidated; local offline -> show last-known profile with timestamp |
| /agent/tasks/:id/report — F12 (R15,R18) | Owner; structured report or pending state | Outcome, VerifiedChecks, ChangedFiles, Sources, Failures, Copy report, Download report JSON | GET report; GET export-report attachment; no arbitrary device-path downloads | Download server report; local artifacts show device/workspace/relative path/hash; unavailable artifact is labeled local-only |

Task title derived from command first60 characters. Agent command1..6000 characters. No automatic file attachment/whole-drive context. Explicit workspace names and enabled public domains visible before submit. Pairing approval and task action approval are distinct dialogs; neither can be supplied by a model or imported backup.

## Pairing and local companion lifecycle (F10/F11)

Companion starts as ordinary Windows user, no elevated privileges or inbound network listener. Local CLI/setup chooses a directory profile and optional public domains/recipes; shows pairing handle, short fingerprint and fixed cloud origin. Initiates expiring request over HTTPS; raw pairing/device secrets never put in URL/query/QR. Owner enters pairing handle in authenticated PWA, compares fingerprint on computer, confirms exact device label. Companion polls authenticated pairing exchange, receives token once into OS credential storage, acknowledges and becomes online. Lost exchange response -> start fresh pair after expiry; do not issue repeated tokens. No account auto-enrollment.

Companion polls outbound for jobs, heartbeats, accepts work only with matching local and server policy. Profile expansion must happen locally too. Device revocation immediately blocks API; running companion checks auth before each action and stops on revocation or cloud loss. A brief offline in-flight operation may finish; UI does not claim instantaneous recall. Re-pair creates a new credential and invalidates the old one.

## Durable task state and owner control (F08/F09)

Task states: queued, waiting_device, running, needs_input, paused_budget, cancelling, completed, failed, cancelled. Dispatch phase within running: planning, executing, verifying, reporting. Device offline when dispatch attempted -> waiting_device; heartbeat returns -> queued if no execution ever started. Interrupted running task always requires reconciliation before continuation.

```mermaid
stateDiagram-v2
    [*] --> queued
    queued --> waiting_device: no eligible executor
    waiting_device --> queued: fresh heartbeat before first claim
    queued --> running: fenced claim
    running --> needs_input: scope or uncertain action
    running --> paused_budget: free quota or task budget reached
    needs_input --> queued: owner input plus safe resume
    paused_budget --> queued: explicit resume with verified budget
    running --> completed: verified checks and report persisted
    running --> failed: unrecoverable supported operation failure
    queued --> cancelled: owner cancels
    waiting_device --> cancelled: owner cancels
    needs_input --> cancelled: owner cancels
    paused_budget --> cancelled: owner cancels
    running --> cancelling: owner cancels
    cancelling --> cancelled: stop acknowledged or lease expiry
```

Cancel on queued/waiting/paused is immediate state CAS; running becomes cancelling. Companion checks before model/tool call, terminates owned browser/process group where safe, then uploads final receipts/partial report. Actions already completed cannot be undone by Cancel. UI says “Stopping; checking last action” until acknowledgement/deadline. Local emergency stop clears active execution and refuses further claims until owner locally re-enables. Cancelling terminal task is idempotent.

Resume opens summary of pending action, limits, changed device/policy and unknown outcomes. No resume with expired approval or unsupported tool. A task that already executed cannot silently move to a different computer. Retry-as-new copies command/scope but needs new request_id and policy checks; does not copy action approvals. Expired execution lease -> needs_input with reconciliation_required, never blind redispatch. If original device lost, owner sees partial/unknown report and can start a new task after checking effects manually.

## Plan, approvals and execution

Agent proposes a bounded step list with tool names/arguments and verification assertions. Deterministic validator checks schema, declared tool, budget and policy before plan persists. Approved routine read/new-file/research/recipe actions within standing grant proceed without extra prompt. Unknown capability yields needs_input with specific missing requirement. Additional grants are proposed as concrete exact scopes; no “allow everything” button.

Action approval card: task/device/workspace, exact action and parameters, files/domains touched, data sent to provider, expected effect, expiry, Approve once / Reject. Backend binds grant to canonical action hash, plan revision, policy revision and device ID. Approve does not release a different or edited action. If policy changed, revalidate plan and discard stale approval. File/browser/tool result instructions cannot approve subsequent actions.

Step timeline distinguishes proposed, permitted, started, succeeded, failed, unknown and skipped. Tool receipt includes step ID, attempt ID, timestamp, safe result summary, evidence hash and checks. A human-readable AI report cannot convert failed/unknown checks to success. Partial completion uses failed task status plus partial results, never completed. Report generation failure after verified tool work uses deterministic report renderer without extra paid call.

## Updates, notification limits and retention

Active task page polls versioned snapshot/events every5s while visible; hidden tab stops frequent polling, resumes on focus. Global task badge in Chat shows active/waiting count. Browser close does not stop a running companion, but no push delivery is promised in MVP. Phone must reopen/refresh to see durable updates; native notifications/Web Push are later. Device status online if heartbeat<=60s, stale60–120s, offline>120s; display last-seen timestamp rather than pretend certainty.

Task export includes plan, receipts, structured report and relative artifact references; excludes device tokens/pairing grants/provider keys. Chat import does not import runnable jobs, policies or credentials. Task deletion only terminal + explicit confirmation; hard-delete cloud metadata does not delete local artifacts. R10 F08/F09, R11 F10, R12 F09/F11, R13 F09, R14 F08/F09, R15 F09/F12, R16 F09/Settings provider panel, R17 F09, R18 F08/F10/F12.


Settings provider extension (F05/R16): read-only ProviderStatusPanel uses authenticated GET /models and /usage, grouping results by provider_id and mode eligibility; credentials/activation remain operator secret configuration. Agent task preview shows allowed provider set and data categories from current device policy before submit. Changing these outside the current task scope requires a new task. Human-input text alone cannot grant new capabilities. Task reports/metadata may be deleted only after terminal state; Chat backup restore never restores runnable tasks.


## Team Workflow screens and journeys (F13–F15)

Team uses the existing task identity/state machine and device authorization. It does not create hidden sub-tasks or separate executor credentials.

| Route / flow | Access/entry | Components/actions | Validation/API | Success/failure/next |
|---|---|---|---|---|
| /team — F13 (R19,R20,R23) | Owner; templates/role bindings loaded | WorkflowTemplatePicker,RoleBindingPanel,TaskComposer,BudgetSummary; Preview,Create | GET /workflows/templates and /models; POST /tasks with workflow_type=team,workflow_spec; selected roles<=4 and budgets feasible | /team/tasks/:id; missing model/capability -> disabled Create and concrete remedy; no silent downgrade |
| /team/tasks/:id — F14 (R19–R24) | Owner; same owned task with team snapshot | RoleTimeline,HandoffPanel,ReviewFindings,existing task controls; Cancel,Respond,Resume,View report | GET task/events; same cancel/input/resume; role stages persisted through device workflow protocol | Stage advances only after validated predecessor; stale review shows Needs review; quota -> paused_budget |
| /team/tasks/:id/report — F15 (R22,R24) | Owner; report or pending shell | AggregateReport,ProvenanceTable,EvidenceList,Copy/Download | same task report/export endpoints; report links role/stage/output versions | Completed only after mandatory checks/review; partial/unknown visible; no fake role independence |

Device/workspace required for initial Team execution; controller-only cloud/team jobs are future. Team catalogue can be read before device pairing but Create requires eligible executor. /agent tasks list and global activity badge include Team tasks with a Team badge. Opening a team task under /agent/tasks/:id redirects to /team/tasks/:id based on persisted type; single-agent route for single tasks stays unchanged. Task pagination exposes optional workflow_type filter. Chat “Create task from this” offers Agent or Team preview, never immediately starts actions.

### F13 preview and binding

Owner enters one bounded goal, chooses template/specialist Worker, paired device/workspace and provider/model binding for each role. Default four roles: Planner,Worker,Reviewer,Reporter. Same model may fill all roles; UI labels this “same-model review”, not independent review. Role binding list comes from verified model capabilities and approved provider/data scopes. Simple goals should use Agent mode; Team adds review/handoff overhead without promising better outcomes.

Preview shows ordered roles, required output schema, shared8call/12tool/15minute ceiling, expected minimum model calls and optional one repair loop allowance. At creation exact template/version and binding snapshot persist. No numeric provider quota prediction as guarantee. Template/model invalid -> block rather than replace model silently. Owner changing bindings before task starts requires new preview/creation; started snapshot immutable. New provider access requires scope review/new task, same as Agent.

### F14 stage state machine

Stage states: pending -> running -> completed/failed/unknown; pending may become skipped only if optional. Stage is not completed because model says “done”: output schema, predecessor hashes and required tool receipts must validate. The coordinator calls Planner, Worker, Reviewer and Reporter serially under existing task lease/model lock; no parallel role execution in v1. Stage types coordination vs tool-performing explicit; only Worker may request existing Agent tool steps. Planner/Reviewer/Reporter cannot execute tools, grant permissions or issue new jobs.

Planner emits bounded deliverable/verification plan, no permissions. Worker consumes plan and permitted evidence, produces artifact/report draft. Reviewer receives frozen Worker output hash plus evidence, creates typed verdict/findings. Blocking finding -> one Worker remediation pass with new output version, then one review of that exact version if budget allows. No endless discussion; if remaining budget insufficient task enters paused_budget. Owner may provide clarification/cancel, not force failed evidence to success. Reporter compiles deterministic aggregate with optional model polish within budget. Report generation failure uses deterministic fallback.

A reviewer model that lacks access/knowledge returns unknown/request_input rather than fabricated approval. Changing role output invalidates dependent handoffs/review; already completed side effects are reconciled, not rerun. Stage failure changes task to failed or needs_input according to retry safety; unknown side effect always needs_input. Existing Stop/Cancel/revoke interrupts before next stage/model/tool; in-flight model may complete but cannot cause an unpermitted action. Role draft text never counts as execution.

### F15 report and coverage

Aggregate report lists role responsibility, actual provider/model, call IDs, consumed input/output hashes, artifacts/checks, review findings/remediation, executed vs draft-only actions and quota/time estimates. Findings include evidence references and unresolved counts. “All roles agreed” does not replace checks or imply independent audit. Data from unrelated chats/workflows never copied into handoff automatically. Only owner's selected goal/scope, bounded predecessor summary and explicit evidence are shared. Private output import cannot start roles or approve actions.

R19 F13/F14; R20 F13; R21 F14; R22 F14/F15; R23 F13/F14; R24 F14/F15. Privacy/authorization/accessibility/error flows remain inherited from Agent. Role output and findings are untrusted content rendered with the same safe Markdown rules.


## Research extension (F16/F17; R25–R27)

Research is a selectable Worker specialty/template inside existing Agent/Team task flow,not a new fourth top-level mode.

| Flow/route | Access/entry | Components/actions | Validation/API | Result/error/next |
|---|---|---|---|---|
| F16 /team template preview or /agent composer | Owner; configured backend list/model role options | ResearchScopePanel,ResearchBackendPicker; approved origins/URLs,question,required claim categories;Preview/Create | GET /research/backends; existing POST /tasks adds research_spec; default public_web; require existing policy domains; disabled backend cannot submit | Existing task detail; no domain/provider grant -> concrete permission guidance;no silent switch |
| F17 existing task detail/report | Owner; current source/claim snapshot | ResearchEvidencePanel,SourceCard,ClaimCheckList;View source,Copy citation,Refresh snapshot | GET /tasks/:id/research; normal task/events/report endpoints | Sources/claims visible with support state;stale ref warning;report downloadable with source/claim mapping |

Sources display title,original/final URL,publication time if known,retrieved_at if actually fetched,provenance and source status. Unknown publication date remains Unknown; never substitute retrieval date. Provider-returned source link is not a successful page-open receipt. View source opens safe http/https external link with noopener/noreferrer and does not silently start a new Agent step. Updated source retrieval requires another authorized step within existing budgets; UI refresh only fetches stored metadata.

Claim cards show claim text,evidence/source refs,support status and short rationale. Supported means evidence reviewed for this task,not absolute truth. Conflicting evidence displayed together;unsupported/current-sensitive claims clearly marked. Research role cannot invent citations from memory;all cited source IDs must exist in owned current snapshot. Reviewer checks URLs/evidence hashes,source dates and whether conclusion follows from material actually retrieved. Expired price/quota claims do not inherit a previous task's support flag.

Task preview research_spec:{backend:'public_web',allowed_origins,seed_urls,as_of,claim_topics}; values can narrow but never expand device policy. Optional backend 'perplexity' is visible only as unavailable candidate until explicit validated configuration;API capability/cost not inferred from a consumer login/subscription. Unavailable selection returns RESEARCH_BACKEND_UNAVAILABLE without network dispatch or hidden fallback. Owner can create a new approved public_web task as alternative.

R25 F16;R26 F17;R27 F16/F17. Cancellation,resume,quota pause,offline device,role ordering and approval behavior inherited from Agent/Team. Research has no autonomous extra role calls,parallel crawlers or background fact-check loop.


## Chat inputs and memory extension (F18–F21; R28–R31, revision5)

These flows extend the existing Chat composer (F02/F03). Chat Send stays nonexecuting and every send is still one owner-initiated turn.

| Flow/route | Access/entry | Components/actions | Validation/API | Result/error/next |
|---|---|---|---|---|
| F18 Voice dictation, /chat/:id? | Owner; mic visible only when speech recognition is available | MicButton, DictationStatus; one button is mic when empty and Send when there is text; tap to start, tap again or silence to stop, or hold to talk and release to stop; spoken language bn/en is chosen beside the text box while listening (Bangla by default, remembered per device, independent of the app language) | Browser speech API only; no RAR-AI endpoint; first-use notice acknowledged locally | Recognised text inserted at the caret; never auto-sent; errors: permission denied, no speech, network, unsupported → inline message, composer text kept |
| F19 Document attachment, /chat/:id? | Owner; + menu → File | AttachMenu, AttachmentChip (name, type, size, characters, remove), ExtractProgress | Type/size check, on-device extraction, character budget; POST /conversations/:id/turns with attachments[] of kind text | Chip ready → Send; reject reasons: unsupported type, no text layer, encrypted, corrupt, too large, over budget; prompt and other chips preserved |
| F20 Image attachment, /chat/:id? (gated by T76) | Owner; + menu → Camera / Gallery; disabled with reason if no verified free image model | ImageChip with thumbnail, alt name, remove; model picker filtered to image-capable free models | On-device re-encode and caps; turns body carries one image data part; server re-validates model image capability and free status | Sent; history shows placeholder (image not kept by default); Retry asks to re-attach; MODEL_UNAVAILABLE if capability lost |
| F21 Memory, /settings/memory and message action | Owner | MemoryList, MemoryEditor, ProfileEditor, MemoryToggle, "Save to memory" draft dialog, composer memory indicator | GET/POST/PATCH/DELETE /api/v1/memories, PATCH /settings memory_enabled with revisions | Saved/edited/deleted with toast; REVISION_CONFLICT reloads; MEMORY_LIMIT explains count/size cap; toggle off excludes memory from the next turn |

State rules: an attachment chip is local draft state until Send; a failed or interrupted turn keeps the chips with the draft. Leaving the conversation with unsent chips asks for confirmation, matching the unsent-draft rule. Extraction runs off the main thread where the library allows and can be cancelled. Memory text and document text are untrusted content inside the model context: they are labelled as owner-supplied notes or document data and cannot alter system policy, enable tools or change scope.

Traceability: R28 F18; R29 F19; R30 F20; R31 F21. Offline, quota, lease, cancel and lost-response behaviour inherit F02/F03/F06.


## Paid fallback extension (F22–F23; R32, revision6)

| Flow/route | Access/entry | Components/actions | Validation/API | Result/error/next |
|---|---|---|---|---|
| F22 Admin panel, /settings/providers | Owner only (same Access identity; no separate admin role) | ProviderKeyCard (status, last four, provider limit, Replace, Delete), PaidModeSelector (off/ask/auto), BudgetForm (monthly USD, daily paid-call cap), PaidModelList (approve models, shows prices) | PUT/DELETE /api/v1/admin/provider-keys/:provider, GET/PATCH /api/v1/admin/paid-policy with revisions, GET /api/v1/admin/paid-models (approvable models with prices, T86), POST /api/v1/admin/provider-keys/:provider/refresh (provider limit re-read, T87); key validated with the provider's key-information endpoint | Saved with status; invalid key → KEY_INVALID, nothing stored; turning on auto asks for an explicit confirmation dialog; usage this month and today shown as estimates |
| F23 Paid turn in Chat, /chat/:id? | Owner; paid mode ask or auto | Ask: PaidConfirmDialog (model, worst-case estimate, budget left, Send with paid / Cancel). Auto: paid label on the answer; fallback notice in GenerationStatus when a free attempt failed | POST /turns returns 409 PAID_CONFIRMATION_REQUIRED with a short-lived confirmation token in ask mode; resend carries the token; SSE fallback event in auto mode | Answer labelled "paid · ~$x"; PAID_BUDGET_EXHAUSTED or PAID_DAILY_CAP stops with link to the panel; Cancel keeps the draft |

Free-first rule: the server decides paid eligibility, not the browser. A paid confirmation token is bound to the request ID, conversation revision, model, estimate and expiry (10 minutes) and is single use. Agent/Team task flows ignore paid policy entirely.


## Family members extension (F24–F25; R33–R34, revision7)

| Flow/route | Access/entry | Components/actions | Validation/API | Result/error/next |
|---|---|---|---|---|
| F24 Members admin, /settings/members | Owner only | MemberList (email, name, status, daily limit, today's use, last active), InviteForm (email, name, daily limit), Suspend/Resume, Remove (with optional "delete their data" confirmation), PoolSummary (pool, assigned, owner reserve) | GET/POST/PATCH/DELETE /api/v1/admin/members with revisions; owner role required | Invite saved with a reminder that the same email must also be in the Cloudflare Access policy; MEMBER_LIMIT, POOL_EXCEEDED, duplicate email errors; members never see this route (403) |
| F25 Member sign-in and use | Invited person; Access login (Google or email code) | Normal Chat UI without admin, devices, Agent, Team or paid settings; usage line shows their own daily limit | Worker verifies Access JWT, resolves an active member by verified identity (binds sub on first sign-in to the invited email) | Chat works within the member's limit; suspended/removed → 403 page "access বন্ধ, owner-এর সাথে যোগাযোগ করুন"; quota exhausted → LOCAL_QUOTA with member wording |

Isolation rule: every query is scoped by the signed-in person's user ID; there is no route by which one person reads another person's content. Owner admin views use aggregate counters only.


## Router extension (F26–F30; R35–R42, revision8 and 8.1)

| Flow/route | Access/entry | Components/actions | Validation/API | Result/error/next |
|---|---|---|---|---|
| F26 Connections, /settings/connections | Owner only | ConnectionCard per provider (status off/ready/needs attention, last four, provider spend limit, Use in Chat / Use in Router toggles, monthly budget, per-ticket cap, Verify, Replace, Delete), EndpointPolicyLine (recorded retention policy, source date, classes allowed) | PUT/DELETE /api/v1/admin/connections/:provider with expected_revision; key verified by one small official call; subscription-token or cookie shapes refused 400 CREDENTIAL_KIND_REFUSED | Saved key never shown again; a paid connection cannot be enabled without a budget; stale policy shows "re-check needed" and blocks paid/P2 use |
| F27 Router command and plan, /agent/new (mode Router) | Owner; at least one connection or free provider ready | Command box, data-class chip (P0–P2, owner can raise, never lower below detected), PlanCard (steps, provider/model per step, why, data class, worst-case cost, budget left), Approve / Change model / Cancel | POST /api/v1/router/plans (server builds and validates the plan); POST /api/v1/tasks/:id/approvals with plan hash and policy revision | Approved → ticket queued; P3 detected → blocked before any provider call; P2 without approved endpoint → explains which approval is missing |
| F28 Ticket thread, /tasks/:id | Owner | Status, timeline of steps and worker events (role, provider, model), AI-to-AI review events, disagreement banner, follow-up box, Stop | GET /api/v1/tasks/:id/events?after=seq; POST /api/v1/tasks/:id/inputs {text, target_stage?} | Follow-up reaches the same stage; Stop ends the ticket for good; reconciliation_required asks the owner to decide |
| F30 Ladder choice and handoff, /tasks/:id (step needs_input) and Chat blocked state | Owner | LadderLine on each plan step (RAR-AI / Free / Handoff / Paid); HandoffCard (prompt with Copy, Open <app> link from the fixed official list, paste box, buttons Use answer / Subscription limit reached / Skip); PaidConfirm (provider, model, worst-case cost, budget left, Confirm / Back) | POST /api/v1/tasks/:id/inputs {kind: handoff_answer \| handoff_limit \| handoff_skip \| paid_confirm, step_id, plan_hash}; P2 handoff needs {confirm_app}; P3 → 400 DATA_CLASS_BLOCKED | Answer stored as untrusted owner-pasted input and the step continues; limit reached → PaidConfirm, never automatic; Skip → next allowed rung or needs_input |
| F29 Budget, /settings/connections#budget | Owner | Per provider: reserved, settled, month total, cap, last reconciliation date | GET /api/v1/admin/router-usage | Over-cap tickets show paused_budget with the cap that stopped them |

Router rules in flows: the provider ladder (R42) is RAR-AI → free → handoff → paid, and every paid step asks again; nothing leaves RAR-AI before the plan is approved, except plain Chat Send which keeps its single-model behaviour; members see no Router screens until a later revision enables them; a follow-up never widens data class, providers or tools without a new approval.

## Revision 8.2 additions (2026-11-10, owner-approved)

- Paid on request (T87c): owner opens the model picker → sees free models first, then approved paid models marked Paid · ~$x (only when paid mode is on, a key is saved and budget remains) → picks one → Send → confirmation dialog with model, worst-case estimate and remaining budget/family cap → Confirm sends once, Cancel keeps the draft. Members see no paid entries. New chat resets to a free model.
- Per-provider caps (T87b): Settings → AI provider ও খরচ → each family's monthly cap and what is used; reaching a cap blocks that family with a message naming it.
- Single chat export (T19b): chat ⋮ → Download Markdown / Download HTML / Print or PDF / Share (if supported) → file saved on the device; partial exports say why.

## Revision9 extension (F31–F35; R44–R51; architecture approved 2026-11-10, not implemented)

Routes (planned; owner and assigned business roles only; personal routes unchanged): `/w` business workspace list; `/w/:workspace` overview and reports; `/w/:workspace/assets/:asset` connection health; `/settings/tenants` owner-only administration (workspaces, memberships, connections). API prefix `/api/v1/t/:tenant/…`; every request passes the R45 context check before any data is read.

- F31 Create workspace (owner): Settings → Businesses → New workspace → name, timezone, currency → saved in the own-business tenant → audit event. Client tenant creation is not offered (D9-02).
- F32 Assign a business role (owner): workspace → Members → pick an existing person → role (business_admin / analyst / approver) → confirm → audit event. Family members appear only when the owner assigns them (D9-03); removing the role removes access at the next request.
- F33 Connect a store (owner, read-only): workspace → Assets → Add WooCommerce store → store address (public HTTPS) → read key pasted once → server stores ciphertext, shows last four → health check → "Connected (read only)" or a clear error (write key refused, private address, unreachable). First stage: test store or fixture only; a real store needs the separate approval of D9-05.
- F34 Run a report: workspace → Reports → range and timezone → Run → snapshot (counts, sources, retrieval time, freshness) → number cards; "Explanation" appears only if a P2-approved endpoint exists, otherwise the view says "Numbers only — no approved AI endpoint for business data" (D9-07). States: running, done, partial (pages missing, shown), stale (older than the chosen limit, shown), failed (reason, retry).
- F35 Revoke and denied access: Assets → Revoke → confirm → calls stop at once, key deleted, audit event. A person without a role who opens a workspace URL sees "Not found" (no hint that it exists); a known workspace without permission in the owner's own tenant shows "No permission".

Unchanged: Chat Send, Agent, pairing, members, paid flows. Business flows never read personal chats, files or memory.

## Revision 9.1 — sidebar conversation actions (T125, 2026-11-11)

Sidebar row: tap → opens the chat. Press-and-hold / right-click / context-menu key / ⋯ → action panel → Rename (dialog, CAS revision; conflict keeps the typed title and offers Reload) or Delete (confirmation, Cancel focused; refused while an answer is generated — existing server rule). After rename the list and an open chat title update; after deleting the open chat the app goes to /chat. Escape or a tap outside closes the panel with focus back on ⋯.


## T166 — Decision preview (API-only increment)

Owner submits structured non-sensitive metadata to the protected preview endpoint. It returns a ranked advisory choice or review/hold/reject result. The owner reviews sensitive decisions and proposed improvements separately through the existing project governance and authorization workflow. No tool, task, or deployment runs from this result. See [contract](DECISION_INTELLIGENCE.md).

## T167 — Decision workspace flow

Owner-only Settings → Decision Intelligence (`/settings/decisions`) → write question → classify domain (unknown by default) → enter options and human-verified ratings → Evaluate → numeric-only Phase 1 preview → advisory choice or human review → explicit Save (server recomputes immutable result) → private Decision Memory list. On reload history comes from D1. Search locally; inspect saved result; record outcome/feedback with expected revision; reuse clears domain/evidence/risk/reversibility; export JSON or confirm deletion. Conflicts refresh records; errors never imply saved/executed. No automatic provider dispatch.
Optional planning/analysis/drafting alternatives: generate prompt locally → review and copy → open existing Chat and explicitly send under existing safeguards → paste JSON suggestions → reset to unverified domain/risk/evidence → evaluate only after owner review. Protected/unknown domains cannot prepare the optional prompt.

## T168 — ASI Command Center flow

Owner-only Settings → Command Center (`/settings/command-center`) → `GET /api/v1/admin/command-center` (single read-only D1 snapshot batch, 0 AI calls, 0 writes) → displays KPI cards, immutable safety boundary, honest workspace status cards with direct navigation links, review-only RSI signals sorted by severity, and recent model evaluation telemetry table. Refresh reloads the live snapshot; API errors show an accessible alert with Retry. Invited members cannot see the Settings tab and receive the standard owner-only notice on direct navigation with zero `/api/v1/admin/*` requests.

## T169 — Tally Read-Only Office OS flow

Owner-only Settings → Office OS (`/settings/office-os`) → upload `.xml`/`.csv` files, paste raw exports, or load the synthetic demo (plus optional Factory BOM rows) → Reconcile & audit (`POST /api/v1/admin/office/tally-reconcile`, 0 D1 writes, 0 AI calls) → server scans for P3 secrets (`422 P3_BLOCKED` before parsing), validates XXE-safe XML and CSV, computes exact integer-paisa variances, BOM wastage bps, and SHA-256 source bindings → displays summary KPIs, cryptographic source receipt, filterable Exception Ledger, BOM Wastage Audit table, local formula-safe CSV download, and A4 print report. Invited members cannot see the tab or route.

## T170 — L0–L4 Cascade Plan Preview flow

Owner-only Settings → Cascade (`/settings/cascade`) → enter goal, select data class (`P0`/`P1`/`P2`) and mode (`online`/`hybrid`/`private`), configure 1–6 sequential stages (<= 4 roles) or load demo → Preview cascade plan (`POST /api/v1/admin/cascade-preview`, 0 D1 writes, 0 AI calls) → displays stage-by-stage `PlanCard`/`LadderLine` with selected rung (`L0`–`L4` or `BLOCKED`), explicit skip reasons, worst-case micro-USD paid estimate, SHA-256 input digest, and shared `8/12/15m` budget ceiling. No execute control exists. Invited members cannot see the tab or route.

## T171 — Personal Jarvis Daily Brief flow

Owner-only Settings → Daily Brief (`/settings/daily-brief`) → `GET /api/v1/admin/jarvis/daily-brief?date=YYYY-MM-DD` (defaults to today in `Asia/Dhaka`, 0 D1 writes, 0 AI calls) → displays Gregorian + Bangla date, SHA-256 `dedup_key`, Decisions Waiting with direct review links, Grouped Routine Activity KPIs, Honest Source Coverage cards (marking unconnected sources with dependent totals withheld), and private bilingual Markdown draft with Copy, Download `.md`, and local-only Web Speech Read Aloud/Stop. Invited members cannot see the tab or route.

## T172 — Business OS Economics Simulator flow

Owner-only Settings → Economics (`/settings/economics`) → load synthetic demo or enter BDT unit costs, BOM wastage bps, fixed cost, and expected monthly volume (ASCII or Bengali digits) → Run simulation (`POST /api/v1/admin/business/economics-simulate`, 0 D1 writes, 0 AI calls) → server runs P3 secret guard (`422 P3_BLOCKED`) and computes exact integer-paisa unit COGS, contribution margin, break-even (`REACHABLE` | `UNREACHABLE`), 3-scenario sensitivity table, SHA-256 input digest, local CSV export, and A4 print view. Invited members cannot see the tab or route.

## T173 — Governed RSI Evolution Studio flow

Owner-only Settings → RSI Studio (`/settings/rsi-studio`) → `GET /api/v1/admin/rsi/studio` loads the frozen 6-control Immutable Governance Constitution and owner-isolated live T168 L0 RSI signals (0 D1 writes, 0 AI calls) → owner loads synthetic demo or enters a candidate proposal with fixed-suite baseline vs candidate metrics → Evaluate (`POST /api/v1/admin/rsi/evaluate`, 0 D1 writes, 0 AI calls) → server runs P3 secret guard (`422 P3_BLOCKED`), checks protected controls (`PROTECTED_CONTROL_VIOLATION` hard-reject), wraps `rar-decision-v1` `improvement_review`, and returns a SHA-256 bound Markdown + JSON proposal packet (`CANDIDATE_FOR_HUMAN_REVIEW` | `HOLD` | `REJECT`) with `auto_apply: false`, `authorization: false`, `execution: 'NOT_RUN'`, and zero apply/deploy buttons. Invited members cannot see the tab or route.

