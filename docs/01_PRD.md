# 01 — Product requirements

Baseline: 2026-10-30. Status: proposed architecture; implementation not authorized by this documentation request.

## Vision and problem

RAR-AI gives one owner a familiar, private-entry chat interface across desktop, laptop and Android, backed by existing AI APIs rather than training a new model. The owner wants a personal free AI app and is already exploring OpenRouter. Current provider interfaces, model switching and device setup are fragmented. The objective is dependable personal access with an explicit free-only boundary and recoverable history, not a new public AI business.

## Discovery and scope decisions

| Classification | Decision |
|---|---|
| CONFIRMED | Personal AI app; free usage is important; desktop/laptop/Android; OpenRouter context; plan first and upload to ruhulaminrevens/RAR-AI. |
| CONFIRMED | Architecture and documentation only, six documents plus CLAUDE.md and .cursorrules, as supplied in the attached instructions. |
| ASSUMPTION A1 | One owner, at most three devices and one active generation across them. No team or public signup. |
| ASSUMPTION A2 | First release is text chat; model quality in Bengali must be evaluated rather than assumed. |
| ASSUMPTION A3 | Cloud-synchronized history is worth the extra D1 component. Owner can instead choose local history before implementation; that would require coordinated flow/schema changes. |
| ASSUMPTION A4 | Cloudflare free tiers and Access-protected hosting will be suitable; account and hostname checks remain a foundation gate. No purchase is authorized. |
| RECOMMENDATION | Installable PWA instead of maintaining separate Windows and Android applications. |
| UNRESOLVED configuration | Owner identity, Cloudflare account/team/audience, deployment hostname and OpenRouter secret; supply privately during setup, never in GitHub documents. |

No further product answer is necessary to publish this proposed plan. Decisions are not falsely marked approved. If zero-cost authentication/hostname cannot be established, T00 blocks deployment and records an alternative for review. Exact versions remain verification gates in the TRD.

## Personas and outcomes

One person has three use contexts: desktop work (long prompts and code discussion), laptop continuity (resume earlier chats), and Android quick use (short Bengali/English requests). This is the same authorization identity. Pain points are repeated configuration, accidental paid calls, inconsistent history and unclear provider errors. Expected outcome: enter once, select a free model, send and recover conversations without exposing the API key.

## MVP requirements and acceptance

Every row is an MVP user story; P0 required for release, P1 included after P0 foundation. P2 items are future candidates only.

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R01 / P0 | As the owner, I want private login so only I can use my quota and history. | Access login admits configured subject; missing/expired/forged/wrong-audience tokens rejected by Worker; another valid identity gets 403; direct worker URLs cannot bypass authorization. Logout clears private UI. |
| R02 / P0 | As the owner, I want Bengali/English text chat so I can ask naturally. | Unicode prompt 1–12,000 characters accepted; Enter sends, Shift+Enter adds newline; response streams; model name shown; errors preserve prompt and never invent a successful answer. |
| R03 / P0 | As the owner, I want free-only models so I avoid inference charges. | Server accepts only openrouter/free or curated :free IDs with currently verified zero prompt/completion prices; no client URL/key overrides, paid fallbacks, paid plugins or tools; stale price data fails closed. |
| R04 / P1 | As the owner, I want conversation organization so previous work is easy to find. | Create, list, reopen, rename and hard-delete; Unicode title 1–120; search titles; 30-item cursor pages; delete needs confirmation and cannot run during a live generation. |
| R05 / P1 | As the owner, I want device continuity so I can resume on another device. | D1 is authoritative; refresh/focus fetches latest; revision mismatch returns 409 without overwriting; one live owner-wide generation allowed; no offline sends or private offline cache. |
| R06 / P1 | As the owner, I want export/import so history is portable. | Versioned JSON download and import preview; strict validation, bounded size/count; imported IDs regenerated; import is atomic and never calls AI; duplicates explicitly reported as new copies. |
| R07 / P0 | As the owner, I want app-like access so I can use all devices. | HTTPS manifest/icons; install tested in Windows Chrome/Edge and Android Chrome; responsive at 360 px; offline explains connection needed without showing cached private transcripts. |
| R08 / P0 | As the owner, I want understandable limits and failures so quota is not wasted. | Local attempted-call count labeled estimate; upstream 429/402/timeouts distinct; one explicit retry action only; no silent retry or model fan-out. Stop/disconnect has explicit interrupted state. |
| R09 / P1 | As the owner, I want readable preferences and safe output so chat is comfortable. | Light/dark/system theme and bn/en UI persisted; Markdown excludes raw HTML; code copy works; external links safe; no model-generated command execution. |

## Rules and non-functional requirements

- N01 Security: all /api/v1 routes authenticate and authorize server-side; SQL values parameterized; secrets absent from browser, git, logs and backups; no raw provider errors shown.
- N02 Accessibility: WCAG 2.2 AA target, keyboard operation, 44 px touch targets, reduced motion and Bangla wrapping. Token stream is not announced token-by-token.
- N03 Performance: initial compressed application JS target <=200 KiB, excluding lazy editor/render utilities; own API p95 <500 ms excluding cold starts, provider, Access and network. First AI token is provider-dependent, with waiting state after 2 seconds and 90-second total generation deadline.
- N04 Integrity: idempotent turn acceptance, durable attempted-call accounting, owner-wide concurrency guard, atomic import; never promise exactly-once execution across an external API.
- N05 Privacy: private API responses no-store; prompts sent to OpenRouter and downstream provider, so app is not offline or end-to-end encrypted. Explain provider data policies before first send. No analytics or prompt logging.
- N06 Cost: free quotas are finite and can change; no paid plan activation, domain purchase or automatic upgrade. Fail closed on model registry/DB/auth failure.
- N07 Maintainability: six docs traceable to tasks/tests; dependencies pinned after verification; no microservices or unnecessary queues.

## Permissions

Owner: own chats/settings/exports and generation only. Anonymous: static shell/help only if not gated at Access. Other authenticated identities: no data. Operator: deploy/configure/backup through infrastructure tools, no browser admin interface. No user-controlled role elevation.

## Metrics and release acceptance

Targets, not measured results: 20 representative Bengali/English prompts complete in controlled availability tests; zero paid upstream requests in malicious model-selection tests; zero unauthorized data access in negative tests; 100% export/import round-trip text fidelity; same cloud revision visible on another device after manual refresh; keyboard-only primary journey passes. Run at least 5 prompts in each language and include mixed-script text. Owner evaluates usefulness; this does not imply benchmark superiority.

Release requires R01–R09 acceptance evidence, N01–N07 checks, version gate cleared, auth/hostname proof, restore drill and owner implementation/release authorization. No implementation task is complete today.

## Risks and mitigations

Free capacity and model removal: refresh allowlist, stop on failure, let owner select another free model. Quota exhaustion: conservative local cap and no retry loops; other apps can share the provider quota. Sensitive input: first-send notice and no content logs. Multi-device races: revisions and database lease. Cloud history loss: manual export and pre-migration backup. Free hosting/auth uncertainty: block at T00, do not conceal a paid prerequisite. Model hallucinations: label generated text and let owner check important claims.

## Out of Scope / Non-Goals

Training/fine-tuning models, unlimited free inference, native APK/EXE packaging, public users, billing, teams, autonomous computer control, tools/MCP execution, voice, web search, PDF/RAG, image/video generation, image uploads, background scheduled agents, push notifications and end-to-end encryption. P2 candidates: image understanding and local-only alternative; neither belongs to this MVP execution plan.

Related: [Flows](02_AppFlow.md), [UI](03_UI_Spec.md), [TRD](04_TRD.md), [Schema](05_Schema.md), [Tasks](06_Plan.md).
