# 04 — Technical requirements and architecture

Status: proposed design, not a production readiness claim. Requirements [PRD](01_PRD.md); persisted entities [Schema](05_Schema.md). No application dependencies installed or runtime compatibility tested during planning.

## Decisions and system boundaries

ADR01: Chat + Personal Agent + Team Workflow PWA for one owner; React client with client-side routing, one same-origin Cloudflare Worker for static assets and /api/v1, D1 for synchronized history/tasks, Cloudflare Access for human identity and a paired Windows companion for bounded local execution. Assumptions A1–A4 are explicit proposals. No SSR, ORM, Redis or Kubernetes. Durable task records plus outbound companion polling form the queue; no always-running orchestrator inside a Worker request. Native fetch for OpenRouter and SQL prepared statements for D1. A service worker caches only public versioned app assets, never chat/API/login responses. No remote fonts or public analytics.

ADR02: server holds one dedicated OpenRouter API key. Browser sends conversation ID, prompt and allowed model ID, never a provider key or arbitrary history. Worker loads owned context. Chat AI output is untrusted text with no execution. Agent proposals may invoke only typed tools through independent server/local policy validation; provider-hosted tools, paid browse plugins and arbitrary remote callbacks remain disabled. Markdown raw HTML disabled and links restricted to http/https; no image tags, data URLs, iframes or script execution.

ADR03: synchronize through D1 on refresh/focus; optimistic revisions rather than sockets. One owner-wide model-call lease shared by Chat and Agent, a separate fenced task lease, bounded context and no inference auto-retries. Attempt accounting is conservative, not a billing guarantee.

## Technology and version gate (T00/T01)

| Component | Selection | Exact version status |
|---|---|---|
| Build runtime / package manager | Node.js active LTS / npm bundled with chosen Node | VERIFICATION REQUIRED; record exact patch pair before install |
| Client | React and React DOM, TypeScript, Vite | VERIFICATION REQUIRED; verify peer/runtime ranges together |
| Routing / form validation | React Router; native forms plus shared TypeScript validators | Router exact version VERIFICATION REQUIRED; no form/state library |
| Styling / state | CSS modules + tokens.css; React state/context | No separate runtime dependency |
| Markdown | react-markdown + remark-gfm, raw HTML disabled | VERIFICATION REQUIRED; verify safe URL policy with adversarial fixtures |
| Identity verification | jose, Cloudflare Access JWKS | VERIFICATION REQUIRED; verify Workers Web Crypto support |
| Backend/tooling | Workers managed runtime, Wrangler, workers-types | Exact packages VERIFICATION REQUIRED; no independently pinned workerd production engine |
| Database | D1 managed SQLite semantics; native binding, no ORM | Managed engine version not user-pinnable; record observed SQLite version in staging |
| Testing | Vitest, Playwright, axe-core, ESLint, Prettier | Exact versions and compatibility VERIFICATION REQUIRED |
| Companion | Node.js active LTS + TypeScript; Playwright Chromium; OS credential-storage binding | Exact versions, Windows support, secret-store and filesystem safety binding VERIFICATION REQUIRED; never downgrade to plaintext token file |

Do not insert guessed package versions or ranges. T00 records official release URLs, date and compatibility evidence; T01 then pins exact dependencies and lockfile, runtime file and a verified Workers compatibility_date. Using today's date as compatibility_date without tests is forbidden. This register is deliberately unfinalized, as permitted by the supplied version policy. No locked implementation baseline exists until these tasks pass.

## Identity, network and secret handling

Access policy allows exactly the configured owner identity. On human control routes Worker verifies Cf-Access-Jwt-Assertion cryptographically against configured team JWKS, trusted issuer, application audience, expiry/not-before and configured owner sub. Do not trust email/headers alone. Cache JWKS with bounded TTL and allow one key refresh on unknown kid; never let request data select JWKS URL. Auth dependency failure denies access. Owner sub is preconfigured by operator from verified login, not public first-user signup. Subject is stable identity; display email need not be persisted.

Use an Access-protected HTTPS hostname with same-origin frontend/API. Verify whether a no-cost workers.dev Access setup supports this exact arrangement and installed PWA flow. If a custom hostname is required and no existing domain is available, record cost/alternative and block deployment rather than buy a domain. Disable preview and alternative public origins or enforce the same JWT check there. Static asset routing cannot bypass API middleware; SPA fallback excludes /api. No wildcard CORS. Reject mutating requests without matching Origin, reject cross-site Fetch Metadata and require application/json for JSON endpoints. No human sessions/tokens in localStorage; Access owns its secure cookie lifecycle. Companion tokens are separate, scoped OS-stored machine credentials and cannot access human routes.

Bindings/config: DB (D1), OPENROUTER_API_KEY (Worker secret), ACCESS_TEAM_DOMAIN, ACCESS_AUD, OWNER_SUB, APP_ORIGIN, FREE_MODEL_ALLOWLIST (operator configuration, initially openrouter/free), DAILY_ATTEMPT_LIMIT=45, MAX_OUTPUT_TOKENS=2048. No secrets prefixed with VITE_. Env examples contain names only, no real identity or credentials. Cloudflare API token for future CI uses least privilege and environment-scoped secret, never browser. Deployment not authorized in this planning phase.

## Model policy and provider contract

For the baseline OpenRouter adapter only https://openrouter.ai/api/v1 is permitted. Optional Gemini/Groq adapters use the fixed origins specified in the provider section below; no caller chooses an upstream URL. List models via GET /models, sanitize model IDs, text capability and numeric prices. Allow openrouter/free as the documented free router, plus explicit curated IDs ending :free whose prompt and completion price are both zero. Cache registry in isolate memory <=5 minutes; on cold-cache fetch failure or expired cache fail closed. Revalidate policy immediately before accepting a generation using a nonexpired registry snapshot. Never expose general user-supplied OpenRouter body fields, paid fallback arrays, plugins, tools or endpoint URLs. Explicitly request no paid fallback where provider contract supports this; verifying current request semantics is part of T00. There is no guarantee of zero infrastructure cost forever; monitor actual account limits.

POST /chat/completions uses Authorization Bearer secret, model, server-assembled messages, stream=true and max_tokens=2048. No additional AI calls for titles, summaries or classification. Stream parser handles SSE chunk boundaries, provider error events, [DONE], malformed chunks and optional actual-model metadata. Reject success with empty assistant output as PROVIDER_EMPTY. Overall upstream deadline 90s; idle timeout 30s. Chat never sends tool definitions or sensitive system config. Optional user system prompts are not in MVP. Server fixed Chat instruction: helpful Bengali/English personal assistant, no claims of tools not available. Agent uses separate structured-plan instructions and registered capability schemas.

Context budget: max 12 complete successful turns and 24,000 total Unicode characters including fixed system instruction and new input; reserve output budget. New prompt max12,000; trim oldest whole successful turns only, never new text; show older history omitted flag. Character budget is conservative and not exact token counting; if model rejects context, return CONTEXT_LIMIT with no automatic retry.

## Common API rules

All Chat endpoints below require verified human owner. Provider_id defaults to openrouter for legacy/imported Chat; GET /models returns provider_id and mode eligibility for each entry. Optional provider activation does not enable tool execution in Chat. Machine-authenticated companion endpoints are enumerated separately and never accept human identity headers as a substitute. Request/response JSON UTF-8, UUID IDs, UTC integer milliseconds, no-store, request ID header. Non-stream success uses {data:...}; error {error:{code,message,request_id,retryable}}. Never serialize raw provider errors. Errors: 400 VALIDATION, 401 AUTH_REQUIRED, 403 FORBIDDEN, 404 NOT_FOUND, 409 REVISION_CONFLICT/BUSY/IDEMPOTENCY_CONFLICT, 413 PAYLOAD_TOO_LARGE, 429 LOCAL_QUOTA/PROVIDER_RATE_LIMIT, 502 PROVIDER_ERROR/PROVIDER_EMPTY, 503 MODEL_UNAVAILABLE/STORAGE_UNAVAILABLE, 504 PROVIDER_TIMEOUT; 402 UPSTREAM_ACCOUNT_REQUIRED is preserved as safe account-status information. Before stream acceptance use HTTP errors; after acceptance use error event. Wrong content type ->415 UNSUPPORTED_MEDIA_TYPE. Unknown API paths -> JSON 404, never HTML.

| Endpoint | Input | Result / behavior |
|---|---|---|
| GET /api/v1/me | none | {owner:true,display_name:"Owner"}; no token returned |
| GET /api/v1/models | none | {models:[{id,label,input_modalities:["text"],free:true}],checked_at}; only authorized registry subset |
| GET /api/v1/usage | none | {utc_day,attempts,local_limit,provider_limit_known:false}; local estimate only |
| GET /api/v1/settings | none | {theme,locale,revision} |
| PATCH /api/v1/settings | {theme:"system"|"light"|"dark",locale:"bn"|"en",expected_revision} | same object, revision+1; strict known fields |
| POST /api/v1/conversations | {id:UUID,title?:string} | 201 {id,title,revision:0,created_at,updated_at}; same owned ID returns existing 200, different owner invisible |
| GET /api/v1/conversations | query<=120,limit 1..30,cursor? | {items:[summary],next_cursor:null|string}; updated_at desc,id desc; cursor bound to normalized query |
| GET /api/v1/conversations/:id | cursor? limit 1..100 | {conversation,turns:[Turn],next_cursor}; older-turn paging; initial returns latest100 in display order |
| PATCH /api/v1/conversations/:id | {title,expected_revision} | summary, revision+1 |
| DELETE /api/v1/conversations/:id | {expected_revision} | {deleted:true}; 409 while active; hard-delete cascade |
| POST /api/v1/conversations/:id/turns | {request_id:UUID,text,model_id,provider_id?:string,expected_revision,retry_of?:UUID} | 200 SSE described below; duplicate same body returns JSON turn/status without upstream replay; changed body under same ID ->409 |
| GET /api/v1/turns/:id | none | Turn plus current conversation revision, after stale-lease reconciliation |
| POST /api/v1/turns/:id/cancel | {} | Turn in winning state; terminal request idempotent |
| GET /api/v1/export | none | Download JSON schema_version=1, exported_at, settings, conversations:[{title,created_at,turns:[{input_text,output_text,model_id,provider_id,status,created_at}]}]; snapshot omits active turns and indicates omitted_active_count |
| POST /api/v1/import | {schema_version:1,settings?:{theme,locale},conversations:[...]} | {imported_conversations,imported_turns,settings_applied}; all or nothing; see bounds below |

Turn response fields: id,conversation_id,input_text,output_text,requested_model,provider_id,actual_model(nullable),status,error_code(nullable),created_at,finished_at(nullable),retry_of(nullable). Private ownership fields are never accepted from client. Settings-only export import accepts zero conversations.

SSE events (JSON data): accepted {turn_id,conversation_revision}; delta {turn_id,text}; completed {turn_id,conversation_revision,status:"completed",actual_model}; error {turn_id,code,message,request_id}. Response content-type text/event-stream, no-cache/no-store; no caching proxy buffering. Accepted is emitted only after turn/lease/attempt transaction commits. DB terminal commit happens before completed event. Retry UI remains explicit even when retryable=true.

## Persistence and concurrency protocol

Use D1 transactional batch of conditional prepared writes; do not hold a SQL transaction open during provider fetch and do not assume BEGIN works across binding calls. At acceptance atomically: require expected conversation revision; require owner has no unexpired live lease; require daily/minute caps; claim lease; insert unique request_id turn; increment attempts and conversation revision. Each write must be guarded by the same winning request/lease condition. Verify affected rows/results; on failed guard do not call upstream. Concurrent duplicate request IDs resolve existing turn; no automatic resend on uncertain outcome.

Lease is 120s, beyond 90s provider deadline; lease references request ID. One attempted upstream call consumes quota reservation, including uncertain failures. Local caps45/day and10 per UTC-minute are conservative app defaults, not claims of provider quota; upstream may be stricter or shared with other apps. Mark dispatching before calling provider. A crash between reservation/dispatch/provider response cannot prove whether provider executed: stale recovery marks interrupted, releases expired lease, preserves attempt, never replays automatically. Finalization conditional on owning lease and nonterminal status; cancel and completion race has one winner. Stale reconciliation uses compare-and-set so two devices cannot acquire simultaneously.

Imports cap5MiB UTF-8,100 conversations,1000 turns,model ID capped200 and content input<=12,000/output<=32,000 each; all nested strings counted toward total size. Ignore no unknown fields: reject them. Completed imported turns require nonempty output; other terminal states may have empty output; no importing active state. Validate timestamps and lengths, regenerate all IDs and ownership, strip retry references, do not trust imported model IDs for future calls. Import uses transactional batch after verifying actual D1 parameter/batch limits in T00; if capacity is below proposed caps, lower documented limits across UI/API before implementation. Import doesn't erase/replace history. Export capped5MiB and same count bounds; if exceeded, return EXPORT_TOO_LARGE with guidance to export per conversation through future scope change, not silent truncation. Storage admission must preserve exportability: reject new imports/turns before total owned export exceeds those bounds, with STORAGE_LIMIT; deletion/export still work. Export consistency uses D1 batch snapshot semantics verified at T00.

## Planned repository layout

web/src/{app,components,features/chat,features/agent,features/team,features/devices,features/history,features/settings,lib,locales,styles}; web/public/{manifest.webmanifest,icons}; worker/src/{index,auth,device-auth,api,services/providers,services/tasks,services/workflows,services/policy,repositories,validation,errors}; companion/src/{pairing,credentials,runner,policy,tools,journal}; shared/{contracts,limits}; migrations; tests/{unit,integration,e2e,fixtures}; scripts; docs. No directories need scaffolding during planning. Domain logic never belongs in route/UI components; repositories own SQL and ownership filters, services own provider policy, validation shared but always enforced server-side.

## Security, operations and release

Threats: leaked public repo, forged Access headers, XSS output/imports, CSRF, IDOR, quota races, direct origin bypass. Controls above plus CSP default-src self; scripts self; connect self; no framing; object-src none; base-uri none; MIME sniff protection; external links noreferrer/noopener. API key never in browser requests, settings or exported data. CSRF rejection also applies cancel and delete. Production cannot enable local auth bypass; local test identity injection lives only in test harness.

Logs: request ID, route template, duration, safe status/error, truncated operational counts only; no prompts/output/JWT/email/key/SQL parameters. No content analytics. Cloudflare request/metrics dashboards track failure rates, CPU, D1 size and provider rejects; document provider data-retention policies at setup. Cleanup usage rows older than30days opportunistically in bounded batches; history persists until owner deletes. No scheduled background worker needed.

CI future scripts: npm run lint, npm run typecheck, npm run test:unit, npm run test:integration, npm run build, npm run test:e2e and npm run test:a11y. These are planned script contracts, not existing runnable commands. CI mocks provider by default, never spends quota. Real-provider staging smoke requires manual invocation and configured secret. Private D1 export files never Actions artifacts or git files. Pin action SHAs after verification. Deploy to staging, run auth tests on actual protected hostname, then production only with explicit authorization.

Recovery: encrypted operator D1 export before migrations plus owner JSON backups; restore into separate staging DB and compare counts/text. Managed D1 Time Travel availability/retention must be verified for chosen plan, not assumed. Rollback code via previous Worker version; DB migrations expand/contract and preserve old-code compatibility until acceptance. Never reverse destructive migration without verified backup; prefer forward fix. Incident: disable provider key/API routes, preserve sanitized logs, restore staging, verify and reopen.

## Evidence and unresolved gates

Official pages checked for capability direction on 2026-10-30; package compatibility and account eligibility were NOT verified:
- https://openrouter.ai/docs/quickstart — endpoint and compatible API.
- https://openrouter.ai/collections/free-models — free router, model availability and limits (currently20/min and50/day before qualifying credit purchase); limits apply across provider usage, not independently per device.
- https://developers.cloudflare.com/workers/platform/limits/ — Workers free quotas; hosting quota is not model quota.
- https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/ — JWT signature/audience/issuer verification.
- https://developers.cloudflare.com/d1/sql-api/foreign-keys/ — foreign-key enforcement equivalent to SQLite foreign_keys=on.
- https://developers.cloudflare.com/d1/platform/limits/ — actual capacity must gate batch/import design.
- https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable — installability direction.

G1 exact dependency versions and compatibility: T00/T01. G2 owner Access subject/hostname and no-cost eligibility: T00/T05. G3 D1 batch/snapshot/import capacity: T00/T03. G4 OpenRouter zero-price/free-router payload guarantees: T00/T09. G5 owner review of A1–A4 and authorization to implement: T00. Scope expansion to Chat + Personal Agent is confirmed on2026-10-30; application implementation remains unauthorized. Agent gates G6–G9 below also apply. No unresolved gate is hidden behind a production-ready label.


## ADR04 — Local executor, cloud coordination

Phone/laptop/PC PWA is a controller and Chat UI. Worker authenticates, stores task state, mediates model calls, enforces budgets/policy and serves reports. Paired Windows companion performs bounded local steps and orchestrates the bounded plan over short API requests. This avoids depending on a long-lived free Worker invocation. Outbound HTTPS only; no remote desktop server, inbound port forwarding, remote unlock or permanent admin privileges. Each PC/laptop executor installs/pairs separately; controller-only devices need no companion.

Normal task: owner creates durable task -> assigned companion claims fenced lease -> requests a bounded model plan via broker -> persists validated plan -> obtains policy clearance for each step -> executes locally -> persists receipts/evidence summaries -> verifies deterministic assertions -> commits structured report -> owner views timeline/report. Process crash can leave uncertain effects; reconciliation must happen before continuation. Computer sleeping/offline produces waiting_device, not an inferred success.

One active task per owner, at most3 paired executors,50 stored tasks,12 steps/task,8 attempted model calls/task,15min active execution,64KiB result upload/step and256KiB aggregate report/evidence per task. Limits may be lowered at account gate. No recurring scheduler or invisible autonomous task creation. Task planning/verification/reporting counts toward same budget. Keep model call output <=2048 tokens; step plans limited accordingly; if valid plan cannot fit, needs_input rather than truncating a command into a different action.

## ADR05 — Provider registry and free routing

Uploaded AI_API_Final_Report.html is a user-supplied research reference, not verified pricing authority. Its numeric trial/pricing/availability claims are not adopted as guarantees, and its paid-fallback proposal is excluded from free-only mode. No copy of the private attachment is published in this public repo.

| Provider | Intended role | Enable condition |
|---|---|---|
| OpenRouter | Baseline Chat/free model selection; Agent only on a tested plan-capable free model | :free zero-price validation or documented free router; model capability suite; free router not Agent default because routed model capabilities can vary |
| Gemini Developer API | Optional direct Chat/Agent planning | Account explicitly on free-only tier/project; exact model ID verified free with required capability, no paid hosted tools; owner accepts data policy |
| Groq | Optional direct fast Chat/Agent planning | Verified free project/model, exact quota/capabilities and owner data-policy acknowledgement |
| Other providers in report | Candidate future adapters only | Separate official account/region/license/cost review; no automatic activation |

Fixed direct origins: https://generativelanguage.googleapis.com and https://api.groq.com; use current official API version/path verified at T00/T32 rather than inventing a common wire API. Worker secrets GEMINI_API_KEY/GROQ_API_KEY optional. Native fetch adapters normalize text/tool proposals to {kind:"final"|"plan",text?,steps?}; no dependency on a paid agent platform. Structured syntax/function calling does not grant tool authority. Model/provider output validated against local versioned tool schemas; invalid structure -> MODEL_PLAN_INVALID, no execution. No AI-generated code evaluated as parser repair.

Policy registry records provider_id/model_id, modes chat|agent|team, verified_free_at, policy_valid_until, capability evidence and data-policy summary; do not commit account IDs/keys. For fixed-provider free tiers, account billing mode cannot always be proven through pricing page: use dedicated no-billing project where available; if fail-closed no-charge configuration cannot be established, leave that adapter disabled. Operator verifies at setup, valid policy max7days then requires renewal; OpenRouter price cache remains<=5min. Exact provider quotas are config derived from account dashboard, not one pooled unlimited allowance.

Routing default is owner-selected provider/model for task. Standing provider grants may preauthorize future-call fallback only when prior call clearly failed and had no tool execution; at most one alternate free provider per model step, all attempts counted. Unknown timeout, partial streamed proposal or uncertain dispatch -> pause, not automatic replay. No bypassing provider rate limits with extra keys/accounts. Global task budgets and provider-specific usage buckets apply; 429 marks provider cooling until explicit resume. Never silently send file content to another provider; owner approves task data categories and allowed provider set before first send. Raw files/screenshots never automatically attached.

Official sources checked2026-10-30: https://ai.google.dev/gemini-api/docs/pricing (free availability is model/feature specific and free-tier data may improve products); https://ai.google.dev/gemini-api/docs/available-regions (Bangladesh listed, account eligibility still independent); https://console.groq.com/docs/rate-limits and https://console.groq.com/docs/tool-use/overview (model/account limits and tool use); https://playwright.dev/docs/browsers (browser/runtime installation); https://developer.android.com/develop/background-work/background-tasks (Android background constraints). Exact model IDs, runtime pins and credentials remain implementation gates. No “all providers free”, “NIM always needs this license”, “trial guaranteed” or precise report price is asserted without separate verification.

## ADR06 — Capability and permission enforcement

Tool registry v1:

| Tool | Inputs and execution | Hard limits / verification |
|---|---|---|
| files.list | local workspace_id,relative directory | <=200 entries; no recursive drive crawl; deny hidden credential/system paths; return relative names only |
| files.read_text | workspace_id,relative file | UTF-8 text<=256KiB/file and<=512KiB/task; model sees only explicitly approved extracted text budget<=24,000chars; read receipt hash |
| files.write_new | workspace_id,relative output path,UTF-8 content | <=256KiB; existing file never overwritten; atomic exclusive create; receipt records SHA-256,size; verify fresh read hash |
| web.read_public | approved exact HTTPS origin + URL | browser context isolated/no auth state; <=5pages/task,<=1MiB response/page; redirect/subresource destinations filtered; cite URL and retrieval time |
| project.run_recipe | workspace_id,registered recipe_id | optional, disabled until isolation gate passes; fixed executable/args/time120s/no model shell interpolation; exit/log evidence<=32KiB |

Public research initially uses owner-provided URLs or a locally configured public search URL template with approved origin; no guaranteed paid/free search API or premium grounding. Forms/POST/login/checkout and authenticated browser profiles are disabled. Browser tools run no downloaded executables; scripts needed to render pages run only in isolated browser context, never as trusted instructions. Web content and files are untrusted data; separate source text from tool schema/policy. All absolute paths, UNC/network paths, traversal, device paths, symlinks/junctions/reparse escapes and alternate data streams rejected through a verified filesystem boundary implementation. Node path.resolve alone is insufficient on Windows. G6 must prove race-resistant root confinement or disable write capability.

Workspace profile lives locally and specifies real root, allowed read/write-new subtrees, exclusions, web origins and registered recipes. Cloud sees workspace IDs/display names and capability/schema hashes, not arbitrary host paths. Server grant only narrows local profile. Every step must satisfy both local and server policy plus task scope; a new local profile increments revision and invalidates mismatched task approvals. Explicitly granting work in a folder does not permit reading browser profiles/passwords/SSH/cloud credentials elsewhere.

Recipe execution is trusted-code-only, not sandboxed merely by Node or cwd. Require verified OS/container isolation, no host secret mounts, no network, fixed resource limits and clear owner registration before enabling. Sandbox/runtime availability and licensing are G7; if unavailable, tool returns CAPABILITY_UNAVAILABLE, never falls back to unrestricted shell. Existing-file edits, arbitrary commands, file moves/deletion, external messaging/payment/posting, app clicking and unrestricted MCP are unsupported in v1, regardless of model request.

Additional action approval binds SHA-256 of canonical tool name/normalized args/evidence-relevant inputs, task/plan revision, device ID, policy revision and expiry<=10min. User confirms exact additional scope; no model approval. Single-use consumption atomic with step authorization; mutations invalidate approval. Already approved standing scope runs without repetitive prompts. New/ambiguous scope stops with concrete needs_input.

## Machine identity and device protocol

Public pairing bootstrap is the sole unauthenticated mutation endpoint: POST /api/v1/pairing/start {device_name,public_fingerprint,workspace_manifest_hash} -> {pairing_id,pairing_secret,expires_at}. Body<=4KiB, TTL5min, per-IP cap5/hour and account pending cap3; fingerprint is for comparison, not authentication. Random256bit pairing_secret delivered only to companion; store hash, never URL/log. Owner POST /api/v1/pairing/:id/confirm confirms fingerprint/device_name under authenticated Access. Companion POST /api/v1/pairing/:id/exchange with pairing secret returns random256bit device token once, only after confirmation; store token hash+prefix, TLS only. Token lost before acknowledgement -> fresh pairing/revocation flow, not token redisclosure. Expired/reused pairing denied. No sequential6-digit code as sole credential.

Device token goes into Windows OS credential storage through verified maintained binding. No plaintext fallback. Token authenticates Authorization Bearer only on device-specific routes; derive owner_id/device_id from hashed token record. JWT human owner routes reject device tokens; device routes cannot change grants, confirm pair, read other devices/tasks or initiate arbitrary jobs. Revoke atomically clears valid credential/revoked flag; compare on every machine request and before every step; companion never caches permission beyond an action authorization lease<=30s. A malicious/compromised local user can tamper with local machine; this is an explicit trust boundary, not a remote attestation claim.

Companion heartbeat every30s and job poll every15s idle with jitter/backoff to60s; only one claim per device. Durable D1 queue plus pagination replaces infrastructure queue. Rate-limit logs/receipts and task/event retention to stay within free quotas; do not poll a million-row table. Task lease60s, renewed every20s while executing; increment monotonically increasing fence on each permitted claim. Every plan/step/result/finalize request carries fence and expected task revision. Stale executor can't commit or get next action clearance. It may still have completed an offline side effect: never reassign an executed task automatically. Local journal provides reconciliation receipts.

## Agent API contracts (all /api/v1)

Human owner routes use Access JWT and same-origin mutation protections. Device routes use scoped device token, fixed TLS origin and strict JSON; pairing exceptions as above. Error envelope follows Chat conventions with DEVICE_OFFLINE, DEVICE_REVOKED, POLICY_CHANGED, APPROVAL_REQUIRED, UNSUPPORTED_TOOL, BUDGET_EXHAUSTED, OUTCOME_UNKNOWN, TASK_BUSY and STALE_FENCE. Version=integer CAS; duplicates compare canonical body hash. Re-sending an already committed exact receipt may return its stored acknowledgement after fence expiry, but must not mutate state or authorize another action. Uncommitted late evidence with stale fence is rejected until owner-led reconciliation.

| Endpoint / actor | Input | Output / behavior |
|---|---|---|
| GET /devices / owner | none | sanitized devices, capability manifest, workspace IDs,last_seen,policy revision; no secrets |
| PATCH /devices/:id / owner | {name,expected_revision} | renamed device |
| DELETE /devices/:id / owner | expected_revision | revocation; retains audit/task references; active task cancels/reconciles |
| GET/PATCH /devices/:id/policy / owner | policy + expected_revision on PATCH | scope intersection and policy revision; cannot expand local roots |
| POST /tasks / owner | {request_id,command,device_id,workspace_id,provider_id,model_id,expected_policy_revision} | 201 task summary; identical request_id returns existing, changed body409; max queued10 |
| GET /tasks / owner | state?,limit<=30,cursor? | {items,next_cursor},created_at desc/id desc |
| GET /tasks/:id / owner | none | task,plan,steps,report summary,revision; includes stale connectivity |
| GET /tasks/:id/events / owner | after_seq,limit<=100 | ordered events,next_seq; gaps/expired retention request full task refresh |
| POST /tasks/:id/cancel / owner | {expected_revision} | cancelling/cancelled terminal winner |
| POST /tasks/:id/resume / owner | {expected_revision,reconciliation_ack?,budget_override?} | queued only if safe; limit override cannot enable paid providers or exceed configured hard ceilings |
| POST /tasks/:id/input / owner | {expected_revision,text<=6000} | appends owner instruction event, updates command context and plan revision; no direct tool execution |
| POST /tasks/:id/approvals / owner | {step_id,action_hash,plan_revision,policy_revision,decision} | immutable scoped grant/rejection; TTL<=10min |
| GET /tasks/:id/report / owner | none | structured report with verified/partial/unknown checks |
| GET /tasks/:id/export-report / owner | none | versioned JSON attachment; no tokens or executable import |
| DELETE /tasks/:id / owner | {expected_revision} | terminal-only hard-delete metadata; local artifacts unaffected |
| POST /device/heartbeat / device | {manifest,version,local_policy_revision,local_stop} | {server_time,revoked:false,policy_revision}; manifest max16KiB |
| POST /device/claim / device | {claim_id:UUID} | task + fence + expiry or204; idempotent for same live lease |
| POST /device/tasks/:id/renew / device | {fence,expected_revision} | renewed lease,revision,cancel_requested |
| POST /device/tasks/:id/plan / device | {fence,expected_revision,plan} | validated persisted plan,revision;12 steps maximum |
| POST /device/tasks/:id/model / device | {call_id,fence,expected_revision,provider_id,model_id,messages} | normalized final/plan proposal; bounded input and quota reservation; duplicate ID returns persisted result/status, never replays |
| POST /device/tasks/:id/steps/:step/authorize / device | {fence,attempt_id,action_hash,policy_revision} | short-lived execution permit or needs_input; persist authorized before local start |
| POST /device/tasks/:id/steps/:step/result / device | {fence,attempt_id,receipt,evidence} | idempotent result CAS; actual file hash/recipe exit/cited URL not AI success string |
| POST /device/tasks/:id/finalize / device | {fence,expected_revision,report} | terminal state chosen by server from persisted checks, not proposed outcome; clears lease |

Device authorization token plus permit both required locally; permit used once and journaled. All payloads strict schema/size checked. Task creation snapshots the previewed policy provider-set/data categories; it never silently adds providers later. Additional action approval can authorize a concrete action only within original task scope and local capability ceiling. Expanding original workspace/provider/data scope requires policy review and a new task, not editing a signed action approval. Agent model request accepts only registered tool schemas from server/companion version; arbitrary user-supplied function definitions rejected. Model outputs are proposals. Broker attempts share owners model-call lease and provider usage buckets with Chat, but persist task_model_calls rather than polluting chat turns. Busy lock returns409 and lets task wait without consuming a provider call; network polling retry is distinct from inference retry.

## Durable execution, reporting and failure recovery

Local journal uses SQLite via a verified compatible Node binding (exact package VERSION REQUIRED at T00); sensitive content minimized and located under owner-only ACL. Journal entries keyed(task_id,step_id,attempt_id), canonical input hash, fence, state and receipt. Never store provider keys or device token in journal. For write_new: journal authorized -> record intent -> exclusive deterministic filename keyed by attempt -> create -> hash -> receipt -> upload. Lost ack resends same receipt; existing exact file/hash reconciles without overwrite; conflicting file becomes unknown/needs_input. Crash after ambiguous side effect never auto-retries. File operations check root handles again immediately before action; unsafe directory replacement aborts.

Each step declaration includes tool, typed args, capability revision, expected verification checks and dependencies (linear sequence in v1). Server derives task outcome from succeeded mandatory steps and verified receipts; skipped/unknown/failed mandatory step prevents completed. Report version1 fields: task_id,outcome,summary,checks[{step_id,assertion,result,evidence_id}],changes[{device,workspace,relative_path,sha256}],sources[{url,retrieved_at}],errors,unknowns,usage_estimate,started_at,finished_at. Model may draft summary, but deterministic fallback constructs same report if model budget exhausted. Execution success and report delivery are distinct; final state requires report persisted. Contentful artifacts stay local; only bounded metadata/report text syncs. Download is only for report JSON/text, not arbitrary host file paths.

Heartbeat silence120s on running task marks needs_input/reconciliation_required on next authenticated coordinator tick; no scheduled always-on cloud process assumed. Thus detection may wait until UI poll or companion reconnect. Task budgets pause before next action. Cancel without device ack finalizes cancelled after lease expiry with unknown effects flagged; token/fence blocks further authorization. Physical offline action already running cannot be recalled; expose uncertainty honestly. Tests must inject crashes at intent/write/receipt/ack boundaries.

## Agent security, storage, deployment and additional gates

Keep chat/agent data separate in exports; imported chat cannot create executable tasks. Task/report metadata retained until explicit delete or50-task cap; events limited500/task and compacted only by verified snapshot, no unbounded poll logs. Source text/receipts redacted and bounded; secrets excluded before provider sharing. No full-home filesystem permission, administrator service or public unauthenticated job API. Test malicious web instructions, URL redirects to localhost/private/link-local/metadata/IPv6 addresses, DNS rebinding and browser subresources. If isolation/filtering cannot prove public-only origin, disable web capability. Browser managed Chromium profile is separate and contains no personal cookies.

Cloud deployment remains staged and manually authorized. Companion is a separate installer/setup milestone with version/capability handshake, local emergency stop and documented uninstall/revoke. Native installer/signing cost is not silently added; initial dev distribution/setup requires explicit local install permission. Android controller is supported via PWA; native Android execution requires a new permission/API/background-design gate before promise or implementation.

G6 filesystem confinement and Windows credential/local journal implementation: T29/T35. G7 browser egress and optional recipe sandbox/resource licensing: T36/T37. G8 provider model/free-only/capability verification and data-policy acknowledgement: T32. G9 device pairing/fence/approval/reconciliation proofs: T30–T39. All exact companion/SQLite/tool dependencies are VERIFICATION REQUIRED; no production-ready claim while these remain unresolved. The architecture update is documentation only.


Revision2 consistency notes: original bounded export/import/storage-admission rules apply to Chat history only; Agent report export has its own256KiB/task and50-task limits. Task APIs and machine protocol are not exposed through Chat imports. Recipe registration is optional; mandatory Agent acceptance must demonstrate disabled-state rejection if no proven sandbox exists. Paused task resumption is permitted only from needs_input/paused_budget after reconciliation; completed/failed/cancelled tasks are immutable and require a new task. Renewal/heartbeat retries may repeat idempotently but must not duplicate model dispatch, tool attempt count or effects. Active time is accumulated from server lease intervals, with total cap checked before every permit; no permit may extend beyond task active-time budget.


## ADR07 — Team Workflow on the same task engine (revision3)

Requirements R19–R24 extend Chat + Personal Agent without increasing device, identity, tool or budget privileges. Team is a new controller mode and persisted tasks.workflow_type='team', not a cloud employee platform or an unbounded multi-agent swarm. One coordinator on the assigned companion runs role stages sequentially under the existing fenced task lease. No parallel role calls, child task creation, recursive delegation or independent per-role credentials in initial release. Chat and Agent behavior remain available independently. Team is Milestone B extension; native Android/connector expansion remains separately gated Milestone C.

Templates are versioned static repository configuration, exposed read-only by authenticated GET /api/v1/workflows/templates. Each template declares id,version,goal description,supported deliverable category,ordered stage kinds,required input/output schema versions,specialist role key,tool boundary and default budget.14 responsibility templates from PRD feed one Worker specialist slot; coordinator responsibilities Planner/Reviewer/Reporter are fixed. max4 distinct role identities/task. Example built-ins: research-report,documentation-draft,code-review-draft,project-plan,support-copy-draft. No custom executable role prompts, downloadable agent scripts, unrestricted team graph editor or privileged template from imported report. Exact configs created only during implementation, not in this planning update.

At task creation, persist immutable normalized template/version/hash plus role->provider/model snapshot and current policy/data-scope. Validate each binding against registry free status, mode=team, schema output capability and grant. Missing capability returns WORKFLOW_MODEL_UNAVAILABLE before claim; no silent replacement by paid/untested model. A role name is not evidence of expertise and no specific model from uploaded report is hard-coded “best”. Record actual provider/model if known, requested binding otherwise clearly labeled unconfirmed. Same-model review is distinct-pass feedback, not an independent assessment. Different-model review still does not prove correctness.

### Shared budget allocation and context

Existing hard ceilings remain8attempted model calls/12tool attempts/15min active time for entire task; not reset on role change, repair, provider switch or resume. Default allocation: Planner<=1 call, initial Worker<=3, initial Reviewer<=1, optional Worker remediation<=1, optional rereview<=1, optional Reporter polish<=1. Deterministic report construction consumes no model call. Minimum feasible plan is3 model calls (Planner/Worker/Reviewer); role report stage can be deterministic. Failed/unknown dispatch counts as attempted. If fewer than3 calls remain before starting Team, pause without dispatch. Runtime quota still depends on actual provider/account availability; this allocation is a ceiling, not completion guarantee.

Reserve a bounded handoff/context contract for every stage: task goal/scope,role schema,explicit source refs,predecessor stage output hashes,artifact/evidence receipts and known unresolved findings. Input<=24,000Unicode chars/normalized model call, output<=2048tokens; persist normalized stage output<=32KiB. <=4role identities and<=6stage instances if the one remediation+rereview loop is used. Cap20findings/task and<=8KiB each structured handoff with aggregate task report/evidence256KiB. No hidden chain-of-thought storage/retrieval; only concise plans, decisions, artifacts and evidence. Reusing same model does not merge unrelated chats/session context; all handoff data comes from explicitly authorized task sources.

Budget check precedes each stage/model/tool authorization, including checks for provider cooldown and active-time remaining. Tool steps belong to Worker stage only; Planner/Reviewer/Reporter produce structured text, cannot execute tools or approve changes. Model attempt results, tool receipts and role outputs remain untrusted. Validate against known schemas before state transition; malformed plan/review -> needs_input or failed safe state, not executing arbitrary repair code. Optional Reporter model cannot change deterministic outcome/checks.

### Stage outputs and review gate

Planner output: {deliverable,assumptions,worker_instructions,required_checks,source_refs}; declared checks must be from assertion registry, not model-written executable code. Worker output: {summary,artifact_refs,check_refs,limitations}; actual tool steps use existing Agent API/policy. Reviewer output: {verdict:"pass"|"changes_requested"|"unknown",reviewed_output_hash,findings:[{key,severity:"blocking"|"warning"|"info",description,evidence_refs,requested_change}],resolved_findings?:[{finding_id,resolution_refs}]}. Reporter output is existing structured report plus workflow section; deterministic renderer fills it even when no model polish available.

Mandatory required checks must succeed, the exact current Worker output must have a schema-valid pass review, and no unresolved blocking finding may remain before task.completed. Findings resolution requires a new Worker output/check evidence and rereview of that exact hash; owner cannot simply set tests passed or force review pass. A source/version mutation invalidates dependent role stages and review; any executed local effects remain journaled and must be reconciled rather than repeated. A model review “pass” is necessary workflow feedback but never a substitute for actual file/test/network receipt when execution is claimed.

One remediation+rereview sequence maximum: initial pass indices1; repair indices2. Review pass2 still changes_requested or unknown -> needs_input/failed with partial report, never loop. Owner can cancel or start a newly scoped task. A draft-only deliverable may complete when agreed draft checks succeed and report labels no deployment/tests executed; a request requiring unsupported execution must stop needs_input rather than silently reinterpret as draft. No role relaxes existing messaging/payment/edit/delete/deploy restrictions.

### API and protocol additions

All inherit private owner/device authorization, JSON bounds, idempotency, task revisions and fences. No external framework/agent SaaS/new runtime dependency needed; workflow code is a module of existing task coordinator.

| Endpoint/change | Input | Result / rules |
|---|---|---|
| GET /api/v1/workflows/templates / owner | none | {templates:[{id,version,label,role_catalog,stage_schema_versions,min_calls,max_calls,supported_deliverables}],registry_version}; read-only, no prompts/secrets |
| POST /api/v1/tasks / owner | existing fields plus workflow_type:'single'|'team', workflow_spec?:{template_id,template_version,specialist_role,bindings:[{stage_kind,provider_id,model_id}]} | single default for older clients; team requires exactly one binding per selected stage kind, validated snapshot; canonical idempotency hash includes spec |
| GET /api/v1/tasks / owner | existing filters plus workflow_type? | only owned tasks, stable cursor bound to filters |
| GET /api/v1/tasks/:id / owner | none | existing task fields plus immutable workflow snapshot,role stages and findings; no private reasoning |
| POST /api/v1/device/tasks/:id/workflow/stages/:stage/start / device | {fence,expected_revision,input_refs,input_hash} | CAS running stage if predecessor versions valid, role budget available and assigned device; duplicate body returns existing stage, no call |
| POST /api/v1/device/tasks/:id/model / device | existing fields plus stage_id for team | dispatch bound to stage's provider/model; no client role/provider escalation; same shared broker/call_id idempotency |
| POST /api/v1/device/tasks/:id/plan / device | existing plus stage_id for team Worker | tool plan accepted only from running Worker; non-worker tool plan403 POLICY_DENIED |
| POST /api/v1/device/tasks/:id/workflow/stages/:stage/complete / device | {fence,expected_revision,output_json,output_hash,call_refs,evidence_refs} | atomic schema/provenance validation, persisted output and findings, event and task revision; mandatory receipt references checked |
| Existing step-authorize/result | step.role_stage_id persisted for team | only current Worker stage; old stage permits cannot authorize new output revision |
| Existing task finalize/report/export | workflow report section appended | aggregate derived from latest stage versions/checks/findings, not proposed model verdict alone |

Server creates default4role stages from normalized snapshot with task creation. It may append exactly2repair stage instances once in a guarded batch if needed. Companion cannot introduce arbitrary roles or stage order. Report output schema adds workflow:{template_id,template_version,roles:[{stage_id,kind,specialist_role,provider_id,requested_model,actual_model,pass_index,input_hash,output_hash}],same_model_review,review_findings,remediation_count,limitations}. No executable workflow import in Chat or task report exports.

New safe errors: WORKFLOW_INVALID,WORKFLOW_MODEL_UNAVAILABLE,STAGE_NOT_READY,STALE_HANDOFF,REVIEW_REQUIRED,REVIEW_BLOCKED,WORKFLOW_BUDGET_EXHAUSTED; use existing400/409/429/503 envelope as appropriate. API retry may retrieve persisted status, never replay inference/tool effects. Stage-start/complete responses idempotent for same canonical hash and context; differing body409. Timeout during model pass -> unknown, same recovery as Agent. UI polls existing events every5s visible only, no new background polling per role.

### Lifecycle coverage, threats and validation gates

Uploaded reports(2)/(4) supply roles and19lifecycle phases, mapped in PRD. Their recommended model rankings, terminal/deployment authority and free tiers are not treated as permissions/verified entitlements. Support/marketing/legal/admin work is draft-only within allowed input; personal/customer data needs existing task data-sharing scope. Vision/UI screenshots remain future tool capability. Product suggestions are not release approvals.

Threats: cross-role prompt injection, malicious reviewer instructions, leaked unrelated context, stale review/changed output, role-generated side-effect requests and multi-model quota amplification. Defenses: typed provenance handoffs, immutable scope/bindings, Worker-only tool authorization, exact version/hash checks, shared caps, review not permission, bounded role sequence and deterministic finalization. Template version change affects new tasks only; old snapshot stays immutable. Disabled/removed model pauses current task, no silent rebind. Same host/device trust assumptions as Agent remain.

G10 Team template/model capability and bounded-budget viability: T53/T55/T56. G11 handoff/review/finalization and crash safety: T57–T63. Exact external dependency gates from earlier architecture still apply; no new unverified “agent framework” requirement. No application implementation or actual role-agent execution occurs in this documentation update.


Team implementation precision: catalog specialist keys are research-intelligence,product-strategy,design,engineering,code-quality,devops,qa,security,documentation,legal,marketing,business-admin,customer-support,customer-insight. Stage kind is separate from specialist key. Coordinator assertion registry v1 is output_created,file_hash_match,text_contains,source_retrieved,recipe_exit_zero; each has typed bounded parameters and receipt requirements. Proposed checks outside registry are rejected; unsupported execution is not silently replaced by draft acceptance. Missing recipe capability means recipe_exit_zero cannot pass. Role report output_json includes generation_method:'deterministic'|'model' so Reporter can finish without a model call and provenance never implies one occurred.

Team bindings are immutable to exact provider/model per stage. General Agent preapproved fallback does not silently rebind a Team stage; unavailable bound model pauses for owner decision/new task. Stage output input_hash/output_hash uses the shared versioned canonical JSON contract verified in T57; body hashes include schema version and all referenced hashes. Initial stage ordinals1,2,3,6 have explicit prerequisites (not ordinal-1 arithmetic); optional4/5insert only once before Reporter starts. Reviewer pass2 resolved_findings may reference only existing same-task findings with actual correction/check evidence. Pending initial stages start with empty input_refs array and NULL input_hash/output; start computes current bounded input refs/hash atomically. Findings aggregate cap20applies across both review passes,not20each.


## ADR08 — Research role, sources and claim provenance (revision4)

R25–R27 add research-intelligence specialist to existing Worker slot. Existing public-web tool is baseline;no new network permission,parallel crawler,role credential or model-provider entitlement. research-report template may select this Worker and existing Planner/Reviewer/Reporter. Catalogue has14specialties,active roles<=4. Keep detailed19lifecycle mapping;new report's18phase consolidation is input reference,not scope deletion.

Perplexity is a candidate research service adapter,not an automatically enabled model binding and not a guaranteed free API. Official pricing/API verification could not be completed during this documentation update (web retrieval returned errors); no endpoint/version/price/credits is asserted verified. Future verification must inspect provider's official docs,account API entitlement,terms,region,data policy and no-charge hard-stop controls. References to verify:https://docs.perplexity.ai/ and https://www.perplexity.ai/. No packages/key/account setup or paid calls are authorized now. Keep adapter disabled unless free-only/account safety gate passes; if none exists,record optional paid integration as future scope requiring explicit approval,never weaken current free-only policy. Consumer subscription access is not evidence of API entitlement.

### Backend abstraction and cost boundary

research_backend registry:public_web enabled only if existing web egress/isolation gate passes;perplexity candidate disabled by default. Public-web tool retrieves owner-approved URLs/search template;same5retrieved pages/task limit. Optional candidate adapter must normalize returned source links,provider response provenance and usage without treating links as page-open receipts. Do not implement a guessed upstream URL or use API key in browser. Hypothetical PERPLEXITY_API_KEY is Worker-only secret after separately verified activation;never local companion/browser/template field. Until verified,request is rejected before dispatch with RESEARCH_BACKEND_UNAVAILABLE.

Existing task8attempted model-call ceiling is interpreted as combined billable-risk inference/research API attempts:each future external research API call consumes one existing slot,not an extra research budget. It also consumes a tool attempt when invoked as a Worker research step;no per-source/per-role quota reset. Public page reads consume existing web/tool limits;do not count an ordinary HTTPS page fetch as a model call. Report includes distinct usage estimates but combined cap remains8. Optional adapter capability/version/usage units need official verification before any enabling task,not an assumption in runnable contract. No automatic paid search,grounding or provider fallback.

### Bounded source/claim contract

At most20discovered source records,5successfully retrieved public pages,20claims and40claim-source links/task. Source records<=2KiB metadata each;claim text<=1000Unicode chars;short evidence snippet<=240Unicode chars/source;all serialized evidence/reports within existing256KiB aggregate task cap. No full HTML/PDF/screenshot copying or embedded executable media. Sources have immutable task-scoped IDs,canonical URL and actual retrieval-attempt refs. Private/internal URLs rejected by existing domain/IP/redirect controls before fetch or report-link rendering. Raw API returned URLs cannot bypass this normalization/filter.

Normalized source:{id,original_url,final_url?,title?,published_at?,retrieved_at?,status:'discovered'|'provider_returned'|'retrieved'|'failed',origin_backend,tool_attempt_id?,content_sha256?,snippet?,verification_note?}. retrieved status requires successful owned web tool receipt plus content hash/retrieved_at. Provider-returned/source-only links remain unverified until actual authorized retrieval;status never promoted by model text. API dates are UTC integer milliseconds;source ISO8601 dates are parsed/validated before normalization;unknown remains null. Canonical source URLs use http/https only in report,fetch HTTPS only in tool;default strips known tracking params while preserving query parameters needed for content identity. No fetching/reporting credential-bearing URLs.

Normalized claim:{id,text,as_of,support_status:'supported'|'conflicting'|'unverified'|'stale',is_inference,source_refs:[{source_id,source_hash,relationship:'supports'|'contradicts'|'context'}],rationale,checked_by_call_id?,checked_by_stage_id?}. Only retrieved current-hash evidence can support supported/conflicting;unopened citation can supply context but cannot pass research verification. Source changed/hash unavailable -> stale/unverified and reviewer must reassess,not silently preserve support. A deterministic validator proves evidence references/receipt ownership and status consistency;semantic truth assessment remains a fallible model/owner review,not a guaranteed fact oracle. Clearly label inferred conclusions and unknowns. Official/primary sources preferred for prices,API/rules/version claims;contradictions/unknown publication dates disclosed.

No blanket time-to-live makes changing prices permanently correct. Each report includes as_of and retrieved_at;templates identify current-sensitive claims (pricing,limits,versions,availability) and require fresh retrieval in that task. Historical reports remain timestamped snapshots;new tasks cannot reuse supported state without new retrieval. Search/ranking output or source domain alone not proof of support. No secret/private user data in queries unless explicitly in approved task data-sharing categories;baseline public research excludes credentials and personal identifiers.

### Research API additions

| Endpoint/change | Actor/input | Result/rules |
|---|---|---|
| GET /api/v1/research/backends | owner;none | {backends:[{id,enabled,verification_status,verified_at:null|timestamp,reason}],limits};no secret/price guesses |
| POST /api/v1/tasks addition | owner;research_spec?:{backend,allowed_origins,seed_urls,as_of,claim_topics} | strict canonical scope snapshot;disabled backend503 before dispatch;origins must narrow existing policy;single/team tasks accepted |
| GET /api/v1/tasks/:id/research | owner | {sources,claims,as_of,revision,limitations};owned sources only,no fetch triggered |
| POST /api/v1/device/tasks/:id/research/evidence | device;{fence,expected_revision,evidence_batch_id,sources,claims} | idempotent bounded source/claim/link commit from current Worker;references actual task tool receipts;server hashes normalized batch,changed replay409 |
| Existing task report/export | owner/device finalize flow | optional research:{backend,as_of,sources,claims,limitations};required if task has research_spec;report supports evidence mapping without executable import |

No runnable Perplexity query endpoint is finalized until verification. Registry has disabled stub/capability contract only. Existing optional provider model enums remain openrouter/gemini/groq;Perplexity is not silently added to chat/Team model binding list. If later verified adapter needs new tool/API/schema enum,update all docs and account/cost proof first. Reviewer/Reporter can read persisted permitted source summaries but cannot fetch/activate tools themselves.

evidence_batch_id plus canonical body hash stored durably (schema below) gives idempotent ingestion;new source/citation cannot overwrite earlier source hash under same ID. Add versioned source retrieval record if content changes,link claims to exact version and mark previous references stale. Cap20sources includes versions. Failed attempted fetch stored with safe code,not raw response/error/secret body. Coordinator appends one bounded research.evidence_updated event;existing event cap/poll cadence applies.

### Verification and reporting gates

Tests:URL/citation fabrication,private redirect/DNS targets,provider-returned link without fetch,wrong-task attempt ID,source content changed,unverifiable publication date,conflicting snippets,stale pricing,unsupported inference,oversized source/claim lists and disabled Perplexity before any network call. Actual source receipt required for retrieved label;claim support is evidence-reviewed status,not global truth. Report/draft can finish with disclosed nonmandatory unverified claims,while a task requiring verified current pricing cannot complete until required claim/evidence checks pass. Extend assertion registry with research_claim_supported:requires matching current retrieved source refs,checked_by_call_id (plus matching reviewer stage for Team) and policy-declared required claim;not executable model code. Unresolved contradictions on mandatory claim block verified-completion and enter needs_input or failed partial report.

G12 source/claim integrity and research role gates:T67–T71. G13 optional Perplexity API/account/free-only verification:T72;unavailable means candidate stays disabled,not core research failure. Existing dependency/runtime/tool isolation gates remain. No real provider research calls,implementation,dependencies or migrations created during revision4.


Research/API consistency note:single Agent claims may reference its scoped verification model call without a Team stage;Team claims additionally bind exact reviewer stage/output version. All supporting evidence still requires actual retrieval receipts;model assessment does not become professional certification. A research report's method section records whether assessment came from single-agent pass or Team review. No research backend is a fourth Chat model provider;disabled candidate causes503/no-dispatch until future verified adapter contract is approved.
