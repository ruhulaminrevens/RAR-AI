# 04 — Technical requirements and architecture

Status: proposed design, not a production readiness claim. Requirements [PRD](01_PRD.md); persisted entities [Schema](05_Schema.md). No application dependencies installed or runtime compatibility tested during planning.

## Decisions and system boundaries

ADR01: PWA for one owner; React client with client-side routing, one same-origin Cloudflare Worker for static assets and /api/v1, D1 for synchronized history, Cloudflare Access for identity. Assumptions A1–A4 are explicit proposals. No SSR, ORM, queues, Redis, Kubernetes or background agent. Native fetch for OpenRouter and SQL prepared statements for D1. A service worker caches only public versioned app assets, never chat/API/login responses. No remote fonts or public analytics.

ADR02: server holds one dedicated OpenRouter API key. Browser sends conversation ID, prompt and allowed model ID, never a provider key or arbitrary history. Worker loads owned context. AI output is untrusted text; no execution, tools, browse plugins or remote callbacks. Markdown raw HTML disabled and links restricted to http/https; no image tags, data URLs, iframes or script execution.

ADR03: synchronize through D1 on refresh/focus; optimistic revisions rather than sockets. One owner-wide generation lease, bounded context and no server auto-retries. Attempt accounting is conservative, not a billing guarantee.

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

Do not insert guessed package versions or ranges. T00 records official release URLs, date and compatibility evidence; T01 then pins exact dependencies and lockfile, runtime file and a verified Workers compatibility_date. Using today's date as compatibility_date without tests is forbidden. This register is deliberately unfinalized, as permitted by the supplied version policy. No locked implementation baseline exists until these tasks pass.

## Identity, network and secret handling

Access policy allows exactly the configured owner identity. Worker verifies Cf-Access-Jwt-Assertion cryptographically against configured team JWKS, trusted issuer, application audience, expiry/not-before and configured owner sub. Do not trust email/headers alone. Cache JWKS with bounded TTL and allow one key refresh on unknown kid; never let request data select JWKS URL. Auth dependency failure denies access. Owner sub is preconfigured by operator from verified login, not public first-user signup. Subject is stable identity; display email need not be persisted.

Use an Access-protected HTTPS hostname with same-origin frontend/API. Verify whether a no-cost workers.dev Access setup supports this exact arrangement and installed PWA flow. If a custom hostname is required and no existing domain is available, record cost/alternative and block deployment rather than buy a domain. Disable preview and alternative public origins or enforce the same JWT check there. Static asset routing cannot bypass API middleware; SPA fallback excludes /api. No wildcard CORS. Reject mutating requests without matching Origin, reject cross-site Fetch Metadata and require application/json for JSON endpoints. No custom sessions/tokens in localStorage; Access owns its secure cookie lifecycle.

Bindings/config: DB (D1), OPENROUTER_API_KEY (Worker secret), ACCESS_TEAM_DOMAIN, ACCESS_AUD, OWNER_SUB, APP_ORIGIN, FREE_MODEL_ALLOWLIST (operator configuration, initially openrouter/free), DAILY_ATTEMPT_LIMIT=45, MAX_OUTPUT_TOKENS=2048. No secrets prefixed with VITE_. Env examples contain names only, no real identity or credentials. Cloudflare API token for future CI uses least privilege and environment-scoped secret, never browser. Deployment not authorized in this planning phase.

## Model policy and provider contract

Only https://openrouter.ai/api/v1 is a permitted upstream. List models via GET /models, sanitize model IDs, text capability and numeric prices. Allow openrouter/free as the documented free router, plus explicit curated IDs ending :free whose prompt and completion price are both zero. Cache registry in isolate memory <=5 minutes; on cold-cache fetch failure or expired cache fail closed. Revalidate policy immediately before accepting a generation using a nonexpired registry snapshot. Never expose general user-supplied OpenRouter body fields, paid fallback arrays, plugins, tools or endpoint URLs. Explicitly request no paid fallback where provider contract supports this; verifying current request semantics is part of T00. There is no guarantee of zero infrastructure cost forever; monitor actual account limits.

POST /chat/completions uses Authorization Bearer secret, model, server-assembled messages, stream=true and max_tokens=2048. No additional AI calls for titles, summaries or classification. Stream parser handles SSE chunk boundaries, provider error events, [DONE], malformed chunks and optional actual-model metadata. Reject success with empty assistant output as PROVIDER_EMPTY. Overall upstream deadline 90s; idle timeout 30s. No tools or sensitive system config sent. Optional user system prompts are not in MVP. Server fixed instruction: helpful Bengali/English personal assistant, no claims of tools not available.

Context budget: max 12 complete successful turns and 24,000 total Unicode characters including fixed system instruction and new input; reserve output budget. New prompt max12,000; trim oldest whole successful turns only, never new text; show older history omitted flag. Character budget is conservative and not exact token counting; if model rejects context, return CONTEXT_LIMIT with no automatic retry.

## Common API rules

All endpoints below require verified owner. Request/response JSON UTF-8, UUID IDs, UTC integer milliseconds, no-store, request ID header. Non-stream success uses {data:...}; error {error:{code,message,request_id,retryable}}. Never serialize raw provider errors. Errors: 400 VALIDATION, 401 AUTH_REQUIRED, 403 FORBIDDEN, 404 NOT_FOUND, 409 REVISION_CONFLICT/BUSY/IDEMPOTENCY_CONFLICT, 413 PAYLOAD_TOO_LARGE, 429 LOCAL_QUOTA/PROVIDER_RATE_LIMIT, 502 PROVIDER_ERROR/PROVIDER_EMPTY, 503 MODEL_UNAVAILABLE/STORAGE_UNAVAILABLE, 504 PROVIDER_TIMEOUT; 402 UPSTREAM_ACCOUNT_REQUIRED is preserved as safe account-status information. Before stream acceptance use HTTP errors; after acceptance use error event. Wrong content type ->415 UNSUPPORTED_MEDIA_TYPE. Unknown API paths -> JSON 404, never HTML.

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
| POST /api/v1/conversations/:id/turns | {request_id:UUID,text,model_id,expected_revision,retry_of?:UUID} | 200 SSE described below; duplicate same body returns JSON turn/status without upstream replay; changed body under same ID ->409 |
| GET /api/v1/turns/:id | none | Turn plus current conversation revision, after stale-lease reconciliation |
| POST /api/v1/turns/:id/cancel | {} | Turn in winning state; terminal request idempotent |
| GET /api/v1/export | none | Download JSON schema_version=1, exported_at, settings, conversations:[{title,created_at,turns:[{input_text,output_text,model_id,status,created_at}]}]; snapshot omits active turns and indicates omitted_active_count |
| POST /api/v1/import | {schema_version:1,settings?:{theme,locale},conversations:[...]} | {imported_conversations,imported_turns,settings_applied}; all or nothing; see bounds below |

Turn response fields: id,conversation_id,input_text,output_text,requested_model,actual_model(nullable),status,error_code(nullable),created_at,finished_at(nullable),retry_of(nullable). Private ownership fields are never accepted from client. Settings-only export import accepts zero conversations.

SSE events (JSON data): accepted {turn_id,conversation_revision}; delta {turn_id,text}; completed {turn_id,conversation_revision,status:"completed",actual_model}; error {turn_id,code,message,request_id}. Response content-type text/event-stream, no-cache/no-store; no caching proxy buffering. Accepted is emitted only after turn/lease/attempt transaction commits. DB terminal commit happens before completed event. Retry UI remains explicit even when retryable=true.

## Persistence and concurrency protocol

Use D1 transactional batch of conditional prepared writes; do not hold a SQL transaction open during provider fetch and do not assume BEGIN works across binding calls. At acceptance atomically: require expected conversation revision; require owner has no unexpired live lease; require daily/minute caps; claim lease; insert unique request_id turn; increment attempts and conversation revision. Each write must be guarded by the same winning request/lease condition. Verify affected rows/results; on failed guard do not call upstream. Concurrent duplicate request IDs resolve existing turn; no automatic resend on uncertain outcome.

Lease is 120s, beyond 90s provider deadline; lease references request ID. One attempted upstream call consumes quota reservation, including uncertain failures. Local caps45/day and10 per UTC-minute are conservative app defaults, not claims of provider quota; upstream may be stricter or shared with other apps. Mark dispatching before calling provider. A crash between reservation/dispatch/provider response cannot prove whether provider executed: stale recovery marks interrupted, releases expired lease, preserves attempt, never replays automatically. Finalization conditional on owning lease and nonterminal status; cancel and completion race has one winner. Stale reconciliation uses compare-and-set so two devices cannot acquire simultaneously.

Imports cap5MiB UTF-8,100 conversations,1000 turns,model ID capped200 and content input<=12,000/output<=32,000 each; all nested strings counted toward total size. Ignore no unknown fields: reject them. Completed imported turns require nonempty output; other terminal states may have empty output; no importing active state. Validate timestamps and lengths, regenerate all IDs and ownership, strip retry references, do not trust imported model IDs for future calls. Import uses transactional batch after verifying actual D1 parameter/batch limits in T00; if capacity is below proposed caps, lower documented limits across UI/API before implementation. Import doesn't erase/replace history. Export capped5MiB and same count bounds; if exceeded, return EXPORT_TOO_LARGE with guidance to export per conversation through future scope change, not silent truncation. Storage admission must preserve exportability: reject new imports/turns before total owned export exceeds those bounds, with STORAGE_LIMIT; deletion/export still work. Export consistency uses D1 batch snapshot semantics verified at T00.

## Planned repository layout

web/src/{app,components,features/chat,features/history,features/settings,lib,locales,styles}; web/public/{manifest.webmanifest,icons}; worker/src/{index,auth,api,services/openrouter,repositories,validation,errors}; shared/{contracts,limits}; migrations; tests/{unit,integration,e2e,fixtures}; scripts; docs. No directories need scaffolding during planning. Domain logic never belongs in route/UI components; repositories own SQL and ownership filters, services own provider policy, validation shared but always enforced server-side.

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

G1 exact dependency versions and compatibility: T00/T01. G2 owner Access subject/hostname and no-cost eligibility: T00/T05. G3 D1 batch/snapshot/import capacity: T00/T03. G4 OpenRouter zero-price/free-router payload guarantees: T00/T09. G5 owner review of A1–A4 and authorization to implement: T00. No unresolved gate is hidden behind a production-ready label.
