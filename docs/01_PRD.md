# 01 — Product requirements

Baseline: 2026-10-30. Status: Chat + Personal Agent + Team Workflow planning revision 7 (Chat inputs and memory, opt-in paid fallback and invited family members added 2026-10-31); implementation not authorized by this documentation request.

## Vision and problem

RAR-AI gives one owner private AI chat, a bounded personal agent and role-based Team Workflow: command from desktop, laptop or Android, perform supported work on a paired computer, verify outcomes and return progress plus an evidence-backed report. Existing AI APIs supply reasoning; companion tools supply actions. It does not train a new model. The owner wants a personal free AI app and is already exploring OpenRouter. Current provider interfaces, model switching and device setup are fragmented. The objective is dependable personal access, useful task execution and honest reports with an explicit free-only boundary and recoverable history; no public AI business is planned.

## Discovery and scope decisions

| Classification | Decision |
|---|---|
| CONFIRMED | Personal AI app; free usage is important; desktop/laptop/Android; OpenRouter context; plan first and upload to ruhulaminrevens/RAR-AI. |
| CONFIRMED | Architecture and documentation only, six documents plus CLAUDE.md and .cursorrules, as supplied in the attached instructions. |
| ASSUMPTION A1 (superseded for people by revision7) | One owner, at most three paired computers and multiple controller sessions; one active task and one simultaneous model call owner-wide. No team or public signup. |
| ASSUMPTION A2 | First release supports text chat plus bounded computer tasks. Windows 11 is the initial executor target (ASSUMPTION); Android is a command/report controller. Model quality and structured tool-planning capability must be tested. |
| ASSUMPTION A3 | Cloud-synchronized history is worth the extra D1 component. Owner can instead choose local history before implementation; that would require coordinated flow/schema changes. |
| ASSUMPTION A4 | Cloudflare free tiers and Access-protected hosting will be suitable; account and hostname checks remain a foundation gate. No purchase is authorized. |
| CONFIRMED update | Owner explicitly requested RAR AI app — Chat + Personal Agent, commands from phone/laptop/PC, execution, progress and final reports. |
| RECOMMENDATION | One PWA controller plus paired Windows companion first; native Android execution is a separately gated later milestone. |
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
| R03 / P0 | As the owner, I want free-only models so I avoid inference charges. | Server accepts only verified free provider/model pairs: baseline openrouter/free or curated zero-price :free IDs, plus explicitly verified optional Gemini/Groq free-tier configurations and, since 2026-11-10 (T96b), Cloudflare Workers AI within its daily free allocation; no client URL/key overrides, paid fallback or paid hosted tools; expired verification fails closed. Revision6: free models are always tried first; the only exception is the owner-activated, budget-capped paid fallback for Chat defined in R32, which is off by default. |
| R04 / P1 | As the owner, I want conversation organization so previous work is easy to find. | Create, list, reopen, rename and hard-delete; Unicode title 1–120; search titles; 30-item cursor pages; delete needs confirmation and cannot run during a live generation. |
| R05 / P1 | As the owner, I want device continuity so I can resume on another device. | D1 is authoritative; refresh/focus fetches latest; revision mismatch returns 409 without overwriting; one live owner-wide generation allowed; no offline sends or private offline cache. |
| R06 / P1 | As the owner, I want export/import so history is portable. | Versioned JSON download and import preview; strict validation, bounded size/count; imported IDs regenerated; import is atomic and never calls AI; duplicates explicitly reported as new copies. |
| R07 / P0 | As the owner, I want app-like access so I can use all devices. | HTTPS manifest/icons; install tested in Windows Chrome/Edge and Android Chrome; responsive at 360 px; offline explains connection needed without showing cached private transcripts. Settings has install, the app link, app information and Check for update; a new version is announced in a small popup at the bottom (T149). |
| R08 / P0 | As the owner, I want understandable limits and failures so quota is not wasted. | Local attempted-call count labeled estimate; upstream 429/402/timeouts distinct; one explicit retry action only; no silent retry or model fan-out. Stop/disconnect has explicit interrupted state. |
| R09 / P1 | As the owner, I want readable preferences and safe output so chat is comfortable. | Light/dark/system theme and bn/en UI persisted; Markdown excludes raw HTML; code copy works; external links safe; no model-generated command execution. Each person can change their own name and photo in Settings, visible only to them except the name in the owner's member list (T149). |

## Rules and non-functional requirements

- N01 Security: all private /api/v1 routes authenticate and authorize server-side; pairing bootstrap/exchange are the explicitly rate-limited secret-protected exceptions; SQL values parameterized; raw provider/device credentials absent from browser, git, logs and user exports; operator secret storage is separate from D1 backups; no raw provider errors shown.
- N02 Accessibility: WCAG 2.2 AA target, keyboard operation, touch targets per layout.touchMin (36 px since T148, owner request; 44 px before), reduced motion and Bangla wrapping. Token stream is not announced token-by-token.
- N03 Performance: initial compressed application JS target <=205 KiB (raised from 200 KiB by the owner on 2026-12-25, T160), excluding lazy editor/render utilities; own API p95 <500 ms excluding cold starts, provider, Access and network. First AI token is provider-dependent, with waiting state after 2 seconds and 90-second total generation deadline.
- N04 Integrity: idempotent turn acceptance, durable attempted-call accounting, owner-wide concurrency guard, atomic import; never promise exactly-once execution across an external API.
- N05 Privacy: private API responses no-store; prompts sent to OpenRouter and downstream provider, so app is not offline or end-to-end encrypted. Explain provider data policies before first send. No analytics or prompt logging.
- N06 Cost: free quotas are finite and can change; no paid plan activation, domain purchase or automatic upgrade. Paid inference happens only through R32: owner-supplied key, owner-chosen mode, owner-set budget, Chat only, free first. Fail closed on model registry/DB/auth failure.
- N07 Maintainability: six docs traceable to tasks/tests; dependencies pinned after verification; no microservices or unnecessary queues.

## Permissions

Owner: own chats/settings/exports, tasks/reports, pairing and policy decisions. Anonymous: static shell/help plus bounded pairing start/exchange only. Paired computer: only assigned task protocols with revocable token, never owner control routes. Other identities: no data. Operator: deploy/configure/backup through infrastructure tools, no public admin interface. No user-controlled role elevation.

## Metrics and release acceptance

Targets, not measured results: 20 representative Bengali/English prompts complete in controlled availability tests; zero paid upstream requests in malicious model-selection tests; zero unauthorized data access in negative tests; 100% export/import round-trip text fidelity; same cloud revision visible on another device after manual refresh; keyboard-only primary journey passes. Run at least 5 prompts in each language and include mixed-script text. Owner evaluates usefulness; this does not imply benchmark superiority.

Release requires R01–R34 acceptance evidence (R35–R42 for the Router extension, revision8 and 8.1), N01–N07 checks, version gate cleared, auth/hostname proof, restore drill and owner implementation/release authorization. No implementation task is complete today.

## Risks and mitigations

Free capacity and model removal: refresh allowlist, stop on failure, let owner select another free model. Quota exhaustion: conservative local cap and no retry loops; other apps can share the provider quota. Sensitive input: first-send notice and no content logs. Multi-device races: revisions and database lease. Cloud history loss: manual export and pre-migration backup. Free hosting/auth uncertainty: block at T00, do not conceal a paid prerequisite. Model hallucinations: label generated text and let owner check important claims.

## Out of Scope / Non-Goals

Training/fine-tuning models, unlimited free inference, unrestricted full-device control, public users, billing, teams, arbitrary model-generated shell execution, unreviewed MCP servers, audio clips sent to a model, spoken AI replies, RAG/vector search over document collections, OCR of scanned documents without a verified free vision model, image/video generation, automatic AI-extracted memory, automatic payments, public posting/messaging, CAPTCHA/OTP handling, secret/password-store access, unattended recurring schedules and end-to-end encryption. Native Android execution, native Windows packaging/code signing and Web Push are later gated milestones, not MVP claims. Research through approved public web domains is in scope; unrestricted browsing is not. No promise to automate every application.

Related: [Flows](02_AppFlow.md), [UI](03_UI_Spec.md), [TRD](04_TRD.md), [Schema](05_Schema.md), [Tasks](06_Plan.md).


## Personal Agent MVP requirements

These requirements extend R01–R09; chat remains a first-class separate mode. All below are P0 for the Agent milestone, not prerequisites for an earlier Chat-only release. One requirement's unsupported action must never be disguised as completed.

| ID | User story | Explicit acceptance criteria |
|---|---|---|
| R10 | As the owner, I want to give a task command so the agent can carry out supported work. | Command names target paired device and workspace; plan uses declared tools only; ambiguity becomes needs_input; before any action a persisted plan/version exists; never infer credentials or expand scope. |
| R11 | As the owner, I want to pair/revoke computers so phone commands reach the correct device. | One-time expiring pairing initiated locally, owner confirmation, device-bound token; revocation blocks new claims immediately and stops local execution on next auth check; PC off -> waiting_device, never fake execution. |
| R12 | As the owner, I want standing permissions so routine authorized work proceeds without repeated prompts. | Local workspace/domain/recipe limits and server policy intersect; plans cannot widen grants. Exact additional action approval binds parameters/hash/version and expires; money/external communication/deletion unsupported in MVP, not silently approved. |
| R13 | As the owner, I want useful tools so tasks produce real results. | Registered file list/read, create-new report and public browser research work within bounds; optional owner-registered test recipes work only after isolation verification and otherwise display CAPABILITY_UNAVAILABLE; write verification checks hash/existence; recipe exit code/log reported; unsupported work names missing capability. |
| R14 | As the owner, I want durable task state so failures do not repeat actions. | Persist task/step state and receipts; device lease fencing; uncertain side-effect outcome -> reconcile/needs_input, no automatic replay; retries reuse safe identity or create explicit new attempt according to TRD. |
| R15 | As the owner, I want progress and final reports so I know what actually happened. | Timeline lists steps and evidence references, updates via refresh/poll; final structured report distinguishes verified outcome, partial work, failure and unknown; files have device/workspace reference, no fabricated download link. |
| R16 | As the owner, I want configurable free providers so a single quota failure does not force payment. | OpenRouter baseline, optional Gemini/Groq only after capability/free-account checks; no paid fallback; provider switch needs preauthorized routing plus task data-sharing scope; exhausted budgets pause task and explain next action. |
| R17 | As the owner, I want Stop/Cancel/Resume controls so I remain in control. | Cancel prevents next tool action; in-flight external action may finish and is reconciled; resume cannot replay ambiguous side effects; local emergency stop works without cloud; no always-online guarantee. |
| R18 | As the owner, I want device limits stated clearly so I can use phone and PC realistically. | Android PWA creates/monitors tasks while browser active; computer execution requires running paired companion; remote PC wake/unlock not promised; native Android execution requires a later capability/permission design. |

## Agent delivery and autonomy

Milestone A: retain Chat MVP R01–R09. Milestone B: deliver Windows companion + Agent R10–R18 with file/public-web/report/test-recipe tools. Milestone B extension: Team Workflow R19–R24 on the same task/runtime/budget foundation. Milestone C: design and separately verify native Android integrations, selected authenticated service connectors and notifications. No Milestone C implementation tasks are presented as part of B.

Owner command authorizes work within named workspace and standing tool scope. The app should act through that scope without repetitive confirmations. New access scope, ambiguous target or an immutable approved action changing causes needs_input. Content in documents/webpages/tool results is data, never authority to send messages, access another folder or change permissions. Every tool invocation still checks policy deterministically.

Examples in milestone B: summarize UTF-8 files in an allowed project folder into a new Markdown report; research owner-approved public URLs and cite them; run a pre-registered project test command and report exit/log evidence. Editing existing code, reorganizing arbitrary Downloads, email sending, banking and cross-app UI control are future extensions requiring explicit tool contracts. Chat can explain/draft these even when Agent cannot execute them.

Task budgets: <=8 model calls, <=12 tool steps, <=15 minutes active execution; local/domain/payload limits in TRD. These are defaults and not a promise of completion. Durable queue stores waiting work but requires device/owner interaction to resume after prolonged outage. Free-tier agent work can use several requests per command; report usage as estimates, never unlimited free service.

Additional release tests: one phone controller to real Windows executor completes file-to-report task; device unplug/restart preserves receipt and never duplicates a write; revoked token cannot claim; malicious webpage cannot widen scope; task quota exhaustion pauses with no paid call; independent evidence assertions determine final success. No generated summary alone can mark completion.


## Confirmed revision3 — Team Workflow

Owner authorized planning update and main-branch publication after uploading Team Structure and Software Project Playbook references. RAR-AI has three explicit modes: Chat, Personal Agent and Team Workflow. Team is one bounded task with distinct role stages and handoffs; roles are responsibilities, not permanent employees or separate model accounts. The user report's model rankings/assignments are candidate suggestions, not adopted as verified capability or free-tier facts. No private report attachment is copied to the public repository.

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R19 / P0-Team | As owner, I want a workflow template and selected roles so one goal receives organized work. | Preview lists only selected roles, inputs, declared outputs, target device/workspace and shared budgets; default Planner->Worker->Reviewer->Reporter; no full-catalog role fan-out or implicit child jobs. |
| R20 / P0-Team | As owner, I want role/model bindings so suitable verified models handle each responsibility. | Role differs from model; same verified model may fill multiple roles; every binding checks free status, capability and data-sharing grant; absent required model blocks before any action; same-model review labeled honestly. |
| R21 / P0-Team | As owner, I want typed handoffs so roles share relevant work without mixing unrelated context. | Each stage references immutable prior outputs/source versions; bounded context and explicit provenance; unrelated Chat/tasks/secrets excluded; stale output cannot satisfy a review or finalization. |
| R22 / P0-Team | As owner, I want review and verification so the final result is checked. | Reviewer findings carry severity/evidence/action; mandatory failed/unknown checks or unresolved blocking findings prevent completed; at most one remediation loop within budget; review text alone is not a passed execution test. |
| R23 / P0-Team | As owner, I want economical coordination so free quotas are respected. | All roles share existing8model-call/12tool-attempt/15min limits; no new quota per role or provider; <=4selected stage roles; insufficient budget pauses before next call/action; no automatic paid fallback or endless debate. |
| R24 / P0-Team | As owner, I want one progress view/report so I can inspect the whole team's work. | Team role timeline, handoff/evidence references and aggregate report on one task; cancel/revoke stops next stage; restart reuses only validated checkpoints, never unsafe replay; downloadable report lists role/provider/model provenance and limitations. |

## Role catalog and scope

Fourteen available responsibility templates are defined below. A workflow selects only relevant ones; max4 active role identities per task. In the default workflow Worker uses one selected specialist template, so14 catalog entries do not mean14 API calls. Planner/Reviewer/Reporter are coordination responsibilities and may be filled by the same or different models. Independent-model review is optional, not a claim of an independent human/security audit.

| Catalog role | Typical output | v1 execution boundary |
|---|---|---|
| Research & Intelligence | Source-linked research, competitor comparison, claim checks | Approved public sources; optional provider remains gated; no unrestricted data access |
| Product & Strategy | PRD, prioritized features, research summary | Draft/report from permitted text and approved public URLs |
| Design | UI critique, text wireframe, accessibility checklist | Text-based review; screenshot/vision ingestion remains future |
| Engineering | Proposed code/API/schema, implementation notes | Draft new text/code file only; no existing-code overwrite or unrestricted build |
| Code Quality | Findings, root-cause hypotheses, proposed fixes | Read allowed source text; no automatic repo edits |
| DevOps & Deployment | CI/config draft, setup/rollback checklist | Draft only; no infrastructure deploy/purchase/secret collection |
| QA & Testing | Test plan, cases and execution findings | Actual tests only via verified optional registered recipe; otherwise label not executed |
| Security | Threat review, evidence-backed findings | Review scope only; no credential retrieval or exploitation tools |
| Documentation | README, guides, FAQ, changelog draft | Create-new text/report in approved workspace |
| Legal & Compliance | Policy/license questions and draft | Draft only, flag need for qualified jurisdiction-specific review |
| Marketing & Sales | Bengali/English copy, campaign outline | Draft only; no publication, ads spend or external messages |
| Business Administration | SOP, meeting summary, proposal text | Draft/report from permitted input; no payments or accounting-system posting |
| Customer Support | Reply draft, FAQ, ticket categorization | User-provided permitted text only; no inbox connector or sending |
| Customer Insight | Feedback themes and ranked suggestions | Permitted sanitized text only; no new analytics tracking |

## Lifecycle playbook coverage

The uploaded19-phase playbook is mapped to role templates without promising unsupported actions. Select one bounded goal per task, not an entire company/project in one unrestricted run.

| Playbook phase | Suggested responsibility | Initial supported deliverable |
|---|---|---|
| 1 Idea & research | Product | Approved-URL/text research report |
| 2 Product planning | Product/Planner | PRD/roadmap draft |
| 3 UI/UX | Design | Text UX review, no image ingestion |
| 4 Architecture/database | Engineering/Planner | Design/schema proposal, no DB changes |
| 5 Frontend | Engineering | New code draft file, not deployed UI |
| 6 Backend | Engineering | New API/code proposal, no live backend changes |
| 7 Coding/debugging | Code Quality | Read-text diagnosis and patch proposal |
| 8 Terminal/DevOps | DevOps | Command/config draft; only registered sandboxed recipe may execute |
| 9 Security | Security | Findings and evidence, not certification |
| 10 Testing | QA | Test cases; actual recipe results only when tool enabled |
| 11 Production issue | Code Quality/Security | Sanitized log analysis, no live server access |
| 12 Deployment | DevOps | Deployment/rollback checklist only |
| 13 Final release | Documentation | Release-note/checklist draft; no publishing |
| 14 Documentation | Documentation | New README/guide draft |
| 15 License/legal | Legal | Draft/questions requiring qualified review |
| 16 Marketing/sales | Marketing | Copy/strategy draft |
| 17 Administration | Business Administration | SOP/proposal/report text |
| 18 User support | Customer Support | Reply/FAQ draft, no sending |
| 19 Feedback analysis | Customer Insight | Sanitized-text themes/priorities |

Additional success criteria: four-stage workflow executes sequentially on one authorized device; same-model vs different-model review provenance correct; changed worker output invalidates stale review; quota exhaustion stops before next role; reviewer cannot grant tool permission; merged report references actual artifact hashes/checks and unresolved findings. Team release does not expand tools, write permissions or device access beyond Agent milestone.


## Confirmed revision4 — Research & Intelligence

Owner requested repo update after supplying Final_Complete_AI_Project_Report.html. Add research-intelligence as the14th specialist role. It occupies the existing Worker slot in a Team task; it is not a compulsory fifth coordination role. Existing maximum4role identities,6stage instances,8attempted inference/research calls,12tool attempts and15minutes active time remain. Basic Agent research/public-web tools stay available without Team and without a Perplexity account.

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R25 / P0-Research | As owner, I want a Research & Intelligence role so I can request market, competitor, technical or pricing research. | research-intelligence selectable in role catalog/template; source scope and required deliverable previewed; role uses existing approved public-web Worker tools; no mandatory extra model/role or unrestricted browsing. |
| R26 / P0-Research | As owner, I want source-backed claim checks so I can distinguish evidence from unsupported conclusions. | Report maps claims to source IDs/URLs, retrieval time and evidence refs; distinguishes provider-returned/unopened vs actually retrieved source; flags contradictions, stale/current-sensitive statements and unsupported claims; citations alone never mark a claim true. |
| R27 / P0-Research | As owner, I want research-provider choice to respect my free-only policy. | Public-web backend default; Perplexity is an optional disabled candidate until official API/account/cost/terms/data scope verified; subscription access never presumed to grant API credit; selecting disabled backend blocks with explanation; no automatic paid research/grounding/fallback. |

Research output covers permitted public market/competitor/pricing/API/security-reference/legal-reference material. Financial/legal/medical topics may produce sourced research/drafts but not professional approval. Provider/model names in uploaded report remain suggestions; no claim Perplexity is uniquely best or free. Reading sources is bounded and requires actual tool evidence; unsupported CAPTCHA/paywall/login/private-site access is not bypassed. Where retrieval fails or evidence conflicts, report limitation and stop short of a confident unsupported conclusion.

The final report consolidates lifecycle topics into18phases,while the existing detailed19phase mapping retains production-issue analysis as a separate row. Preserve that detailed mapping rather than silently removing a requirement. Add research-intelligence as an eligible specialist for idea/research,architecture/pricing verification,security references,legal references,marketing/customer research and fact-checking; these are use cases,not additional always-running teams.

Research release acceptance: one approved-source fixture task produces a report with correct source IDs and retrieval evidence; misleading/provider-returned-only citations are labeled unverified; changed source hash invalidates stale support; conflicting sources visibly preserved; disabled Perplexity path never dispatches or requests payment; total budgets do not increase. Existing draft-only/no-deploy/no-send tool boundaries remain.


## Confirmed revision5 — Chat inputs and memory

On 2026-10-31 the owner reviewed the Chat redesign canvas, chose design direction 1 (হালখাতা, without the double margin rule) and explicitly approved adding voice dictation, text/document attachments (txt, md, csv, PDF, Word, Excel), image/camera input subject to verification, and an owner-controlled memory. These were previously listed as non-goals; this revision moves them into Milestone A scope. The owner also re-supplied Final_Complete_AI_Project_Report.html (the same research reference used in revision4). Its model and provider names, including vision models and Cloudflare Workers AI, remain candidate input only; nothing in it is adopted as a verified capability, free entitlement or price. The private attachment is not copied into this repository.

All four features stay inside existing boundaries: Chat Send never executes actions; every AI call is still one owner-initiated turn under the same lease, 45/day and 10/min caps; revision5 does not change the model policy (revision6 below adds the separate opt-in paid fallback); no new paid service, plan or purchase. Content added through these features is sent to the selected free provider exactly like typed text and is disclosed as such.

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R28 / P1-Inputs | As the owner, I want to dictate a message by voice so I can use the app hands-free on my phone. | Mic control appears only where the browser exposes speech recognition; the spoken language (bn-BD or en-US) is its own choice, separate from the app language, Bangla until changed and remembered on the device; recognised text is inserted into the composer and is never sent automatically; owner edits then presses Send; permission denial, no speech, network loss and unsupported browser each show a specific message; first use explains that audio is processed by the browser vendor's speech service and that RAR-AI stores no audio; no AI quota is used by dictation. |
| R29 / P1-Inputs | As the owner, I want to attach text, PDF, Word and Excel files so I can ask questions about them. | Accepted types: .txt, .md, .csv, .pdf (text layer), .docx, .xlsx; text is extracted on the owner's device and only extracted text is sent; raw file bytes are not uploaded or stored; preview shows file name, type, size, extracted character count and a truncation/limit warning before Send; per-turn new input (prompt plus attachment text) obeys the revision5 character budget; scanned PDFs without text, legacy .doc/.xls, encrypted, corrupt or oversized files are rejected with a clear reason; extracted text is stored with the turn and included in export/import; document content is untrusted data and cannot change instructions, scope or permissions. |
| R30 / P2-Inputs (gated) | As the owner, I want to send a photo or camera picture so the AI can read a sheet, receipt or screenshot. | Enabled only after T76 verifies at least one zero-price model whose registry record lists image input and whose data policy the owner accepts; otherwise the control is visibly disabled with the reason; camera and gallery both supported on Android, file picker on Windows; image re-encoded on device (metadata such as location removed, longest side and byte size capped); one image per turn; only image-capable free models selectable when an image is attached; by default the image itself is not stored after the turn, history keeps a placeholder with name, size and hash, and Retry requires re-attaching; quota counts are unchanged. |
| R31 / P1-Memory | As the owner, I want the AI to remember facts and preferences I choose so I do not repeat myself in every chat. | Memory page lists saved notes plus one "about me / how to answer" profile; owner can add, edit and delete; "Save to memory" on a message opens an editable draft and saves only after confirmation; chat text such as "remember this" never saves by itself; the AI never writes memory automatically; one global on/off switch with a visible indicator in the composer; enabled memory is included in every new turn's context and counts against the context budget; bounded count and size; revision conflicts handled like settings; memory included in export/import; memory is not used by Agent or Team tasks until separately approved. |
| R31b / P1-Knowledge | As the owner, I want RAR-AI to know my projects, websites and work rules so I get exact answers without explaining them again (T151, owner decision 2026-12-23). | Knowledge on the Memory page: up to 200 titled notes of 2,000 characters, typed or added from .md/.txt files; the same title replaces a note; at most five notes that match the question are sent, and none while memory is off; every person has their own; secrets are refused; the page asks to leave out customer and money data. Text files or vector search over document collections stay a non-goal. |
| R31c / P2-Children | As the owner, I want the bots inside my own sites to ask RAR-AI what they cannot answer, so RAR-AI is the parent of every site bot (T152, owner decision 2026-12-24). | A bot answers by its own rules first and asks only when they give nothing. RAR-AI answers only from notes the owner switched on for bots; without a matching note no AI is asked and the bot says it does not know. Amounts, phone and account numbers, email addresses and secrets are refused on both sides; no user name, email or earlier chat is sent; question and answer are not stored, only daily counts. Every bot has its own key, daily limit and switch, off at first. First child: Finance Suite staff. The nabiad.com customer bot stays separate. |

Proposed defaults for owner review (nonblocking; recorded so implementation can proceed after confirmation): document text is extracted in the browser rather than on the server; images are not retained after their turn; memory is saved only by explicit owner action; new input per turn (prompt plus attachment text) up to 32,000 characters and total context up to 48,000 characters, lowered automatically to fit the selected model's advertised context length. A server-side converter (for example Cloudflare Workers AI document conversion) or image retention may replace a default only after T76 verification and owner approval.

Revision5 release acceptance: dictation tested in Bangla and English on Windows Chrome/Edge and Android Chrome (or documented unsupported state); one fixture each for txt, csv, md, PDF, docx and xlsx extracts expected text and round-trips through export/import; hostile documents (prompt-injection text, zip bomb, huge sheet, malformed PDF) are rejected or bounded without crashing; image path either passes with a verified free vision model or stays disabled with an explanation; memory add/edit/delete/toggle works across two devices with revision conflicts; disabling memory removes it from the next turn's context; no feature adds hidden model calls, retries or paid requests.


## Confirmed revision6 — opt-in paid fallback for Chat

On 2026-10-31 the owner asked that the app use as many free resources as possible and only then use paid APIs, with keys entered and activated later from an admin panel. After the impact was explained (cost risk, key storage, retry semantics, the verified alternative of a one-time OpenRouter credit purchase that raises the free-model daily limit from 50 to 1,000), the owner explicitly approved changing the locked free-only rule as follows: both an automatic mode and an ask-every-time mode, selectable by the owner; keys entered in the app's admin panel; Chat only at first; spending limits fully owner-configurable in the admin panel, with paid use off until the owner opts in. Agent and Team tasks stay free-only (R23, R27 unchanged).

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R32 / P1-Paid | As the owner, I want Chat to fall back to a paid model only after free capacity is used up, under limits I set, so the app keeps working without surprise bills. | Default mode off; admin panel offers off / ask / auto; paid use requires a saved, validated key, at least one owner-approved paid model and a monthly budget above zero; free models are always tried or ruled out first (local free cap reached, free provider cooling after a rate limit, or no free model available); ask mode shows the paid model and worst-case estimate and sends only after confirmation; auto mode sends without asking but labels the answer; each paid turn reserves its worst-case cost against the monthly budget and an owner-set daily paid-call cap before dispatch and records the provider-reported cost after; budget or cap exhaustion blocks with a clear message; a definitive free failure before any output may switch once to paid within the same turn in auto mode, visibly, with both attempts counted; no silent retries, no fan-out, no provider-side fallback arrays; keys are write-only (never shown again except the last four characters), encrypted at rest, excluded from export, logs and errors, and deletable; the panel shows the provider-side key limit when the provider reports one and warns when none is set. |
| R32 amendment / P1-Paid (2026-11-10) | As the owner, I want to pick Claude or GPT myself when I need them, each with its own small monthly limit. | Owner decision 2026-11-10 (revision 8.2). (a) Paid on request: when paid mode is not off, a key is saved and the budget is above zero, the owner's picker also lists approved paid models labelled Paid; choosing one sends a paid turn even while free capacity remains, always after the ask-mode confirmation with a worst-case estimate; new chats still start on a free model; members, Agent and Team never use paid; image turns never paid. (b) Per-provider caps: each model family (anthropic, openai; others blocked until set) has its own monthly cap, default USD 5, inside the monthly budget; reservations check budget, daily cap and family cap together. Everything else in R32 is unchanged. Tasks T87b, T87c. |

Revision6 release acceptance: with mode off, no request ever reaches a paid model; with a mocked provider, ask and auto modes route only after the free path is exhausted; concurrent turns cannot overspend the budget or daily cap; a forged, replayed or stale confirmation is rejected; keys never appear in any response, export, log, error or screenshot fixture; deleting the key or setting the budget to zero stops paid use immediately; one real staged paid call is made only with the owner present and within the owner's budget.


## Confirmed revision7 — invited family members

On 2026-10-31 the owner asked that the app be usable by the owner and family members the owner grants access to, signing in with their Gmail accounts. After the impact was explained (Access policy and Google sign-in setup, shared account-wide free quota, privacy between people, owner-only control of devices, paid keys and admin panel, database migration), the owner approved: members get Chat now and Agent (on their own paired computer) in a later step; sign-in with Google as the main method and email one-time code as the alternative; the owner sets each member's daily share of the free quota; the owner cannot read members' chats and sees only usage counts. There is still no public signup: a person can enter only if the owner has invited that exact email address.

This supersedes assumption A1 for people (one owner plus invited members; still at most three paired computers per person once member Agent is enabled) and extends R01 so that "only I" means "only the owner and the people the owner invited".

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R33 / P1-Family | As the owner, I want to invite family members by Gmail address so only the people I choose can use the app. | Owner adds, suspends and removes members in the admin panel by email; a person must pass Cloudflare Access (Google sign-in or email code, policy limited to the listed addresses) and match an active app member record bound on first sign-in to the verified identity; anyone else gets 403 with no data; roles owner and member only; members cannot open the admin panel, provider keys, paid policy, devices or Agent/Team until member Agent is separately enabled; each person's conversations, memory, attachments, settings, usage and exports are private to them; the owner sees only per-member usage counts and last-active date, never content; removing a member blocks access immediately and offers deletion of that member's data without the owner viewing it; at most 25 members (T158; was 10). |
| R34 / P1-Family | As the owner, I want to share the free quota fairly so one person cannot use up everyone's AI answers. | One account-wide free pool (initially 45/day, raisable by the owner only up to a verified provider limit) and per-minute cap; owner sets each member's daily limit; the sum of member limits cannot exceed the pool, and the remainder is reserved for the owner; each person may run one generation at a time and the whole account at most three at once; quota errors tell the member to try tomorrow or ask the owner; paid fallback (R32) stays owner-only unless separately enabled later. |
| R43 / P1 (2026-11-10) | As the owner or a member, I want to download, print or share one of my chats. | The chat menu offers Markdown and self-contained HTML download, a clean print/PDF view and, where the device supports it, Share; the export is built in the browser from the person's own chat, complete or explicitly partial, without keys, system instructions, memory text or attachment contents; no public link. Task T19b. |

Revision7 release acceptance: an invited Gmail signs in with Google and with an email code; an uninvited Gmail is stopped at Access, and a forged or valid-but-unlisted identity reaching the Worker gets 403; every Chat endpoint is tested for cross-person access (read, rename, delete, export, import, memory, attachments, turns, status) and returns 404/403 without leaking existence; the owner's admin views never contain message, memory or file text; member limits and the owner reserve hold under concurrent sends from different people; migration from the single-owner database keeps all existing owner data intact, verified after a backup.


## Confirmed revision8 — multi-AI Router (proposed 2026-11-06, approved by the owner the same day)

On 2026-11-06 the owner asked that RAR-AI act as a router in front of several AI providers (Claude, GPT, Gemini, DeepSeek and others): one command from the owner, the right specialist AI for each part, progress and discussion between the AIs, and the owner signing off at the end. The owner first asked for this through the owner's personal subscriptions. After the impact was explained in the "RAR-AI Router Roadmap" document (revision 2, corrected with an independent ChatGPT audit supplied by the owner and re-checked against official pages: personal subscriptions cannot be used as the API of a third-party router; data-retention policies are per endpoint and per tool; budgets need reservation and reconciliation and cannot be guaranteed; recommended order phone→PC first), the owner replied on 2026-11-06 22:34 Asia/Dhaka "Ok … sei bhabe RAR AI project er kaj suru korun" (start the project work that way). This approves the proposal, the four locked-rule changes and the order listed below. Still open and required before the matching tasks: which paid provider is connected first and each provider's monthly cap (needed before T99–T101 live smoke and T102 activation).

Approved changes to locked rules (each takes effect only when its gate task is DONE; until then the old rule holds):

1. Paid models: from "Chat only, one OpenRouter key" (R32, ADR10) to owner-held official API keys for several providers, each with its own monthly budget, first in Chat, later in Router tickets (gate T102, T109).
2. Multi-model use: from "no automatic multi-model fan-out" to several models inside one owner-approved Router plan, one step after another (gate T104).
3. Agent/Team inference: from free-only (R16, R23, R27) to paid models allowed through Router plans, with the 8 model calls / 12 tool attempts / 15 minutes limits unchanged and shared across providers (gate T109).
4. Team concurrency: stays sequential by default; read-only steps may later run side by side only after a separate safety task and owner approval (no task yet).

Unchanged: Perplexity and other external research APIs stay disabled (rule 25); no subscription credential is ever captured, stored or proxied; Chat Send never executes PC tools; production and paid activation still need separate authorization.

Order approved: owner-first Personal Agent (phone → paired Windows PC → real XLSX/CSV task with sheet/row evidence, existing T28–T46) and the provider gateway may proceed side by side after the revision8 gate T97; Router, tickets and cross-provider review follow; scheduled triggers, GitHub/business workflows and the company staff workspace are later revisions that need their own requirements and approval. The owner's 2026-11-06 answers for the staff workspace (Nabiad staff 10–50 people; confidential business knowledge allowed only with care; "task centre" means giving work to AI; three roles owner/manager/staff) are recorded for that later revision; no staff-workspace task exists yet.

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R35 / P1-Router | As the owner, I want to connect my own official API accounts so RAR-AI can use specialist AIs under my control. | Supported: OpenAI, Anthropic, Google Gemini API, DeepSeek, OpenRouter, Groq — each only through its official API-key authentication and a fixed official origin verified in T97; never a consumer login, subscription OAuth token, session cookie or credential taken from a vendor app or CLI; keys entered only in Settings, write-only (last four characters shown), stored as AES-GCM ciphertext per ADR10, verified by one small call on save, revocable and deletable; every connection is off by default and enabled separately for Chat and for Router tickets; an enabled paid connection needs an owner-set monthly budget above zero and a per-ticket cap; the provider-side spend limit is shown when the provider reports one, with a warning when none is set. |
| R36 / P0-Router | As the owner, I want my data classified before it leaves RAR-AI so confidential business data never reaches a provider I did not approve. | Four classes: P0 public, P1 personal (default), P2 confidential business (sales, supplier prices, customer lists, invoices), P3 secrets (passwords, tokens, card or account numbers); the owner can mark a conversation, file or memory P2; deterministic detectors block P3 patterns (key shapes, Luhn-valid card numbers, password fields) and P3 is never sent, logged, reported or saved to memory; P2 goes only to an endpoint whose retention policy is recorded with source URL and date and which the owner approved for that data scope, after a redaction preview; no fallback may move a request to an endpoint with a weaker policy; every egress is recorded as class, provider, model, endpoint policy version, size and hash, never content. |
| R37 / P1-Router | As the owner, I want to give one command and approve a plan that says which AI does which part. | The server decides allowed providers from the registry, data class, budget and capability; a model may only suggest plan text; the plan card shows each step's provider and model, data class, worst-case cost and why it was chosen; nothing is dispatched before approval (plain Chat keeps today's single-model behaviour); steps run one after another; a ticket never exceeds 8 model calls, 12 tool attempts and 15 minutes in total across providers; the owner can switch a step to another allowed model; unsupported capability is an explicit error; no hidden retries, provider fallback arrays or recursive agents; Chat Send never runs PC tools. |
| R38 / P1-Router | As the owner, I want the choice of AI to come from measured evidence, not brand names. | Registry entries carry capabilities, context size, price and retention policy, each with source URL and check date; evaluation sets (20 Bengali and 20 technical prompts per task class) are run only with owner-approved live calls inside the budget, mocked in CI; per model the score, failure rate and p50/p95 latency are stored with dates; a model with repeated failures is quarantined; a price or policy older than 30 days makes the model unavailable for paid or P2 use until re-checked. |
| R39 / P1-Router | As the owner, I want each job to stay one ticket so later instructions reach the same work without re-explaining. | Each approved Router or Agent command creates a ticket with its own thread; a follow-up on the ticket reaches the same worker session with only the needed context; statuses include waiting_device, needs_input, awaiting_approval, paused_budget, reconciliation_required, failed, cancelled and verified_completed; the owner is notified only for a result, a question, an approval or a failure; tickets survive refresh, reconnect and Worker restart; an owner stop ends a ticket permanently. |
| R40 / P1-Router | As the owner, I want one AI's work checked by another AI and to see any disagreement. | The reviewer uses a different provider when one is connected, otherwise the review is labelled same-model; AI-to-AI messages are typed events (review request, finding, answer) in the ticket thread, at most two follow-ups per pair; review is bound to the exact output hash; one repair and one re-review at most; an unresolved disagreement is shown to the owner, never hidden; review verdicts never grant permissions. |
| R41 / P0-Router | As the owner, I want every number in a report to come from a calculation, not from an AI's guess. | Sums, variances, COGS, stock and similar figures are computed by code from the source file (XLSX/CSV parser), with file, sheet and row references; AI text may only quote computed values; a quoted number that does not match the computation fails verification and the report is not marked completed. |

Revision8 release acceptance: with every connection off, no request reaches any new provider; a subscription token, consumer cookie or vendor-CLI credential cannot be saved or used; P3 fixtures are blocked before any provider call; a P2 request to an endpoint without an approved recorded policy is refused; concurrent tickets cannot exceed a provider's monthly budget or a ticket's caps in mocked tests, and a delayed provider cost is reconciled; a plan cannot run before approval and a forged or stale approval is rejected; a follow-up reaches the same worker session; a cross-provider review that disagrees is shown to the owner; a report number that differs from its computation fails; one real call per enabled provider is made only with the owner present, inside the owner's budget.

## Confirmed revision8.1 — provider ladder and subscription handoff (approved 2026-11-06)

On 2026-11-06 the owner asked whether the personal subscriptions could still be used. After it was explained that RAR-AI cannot sign in with them (provider terms, account-loss and credential risk, Google's 2026-06-18 shutdown of Google-login for Gemini CLI) and that a manual handoff to the owner's own app is allowed, the owner set the order "RAR AI > Free API > subscription login > কম খরচের paid API (subscription limit ses hoye gele)" (23:31 Asia/Dhaka) and answered two questions: the first rung means "RAR AI" itself, and before any paid API RAR-AI must "প্রতিবার জিজ্ঞেস করবে" (ask every time). The "subscription" rung is implemented as a manual handoff; no subscription credential is ever saved or used (rule 26 unchanged). No locked rule is relaxed: paid use becomes stricter for Router tickets (always ask), and R32 Chat modes stay as they are.

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R42 / P1-Router | As the owner, I want each piece of work to take the cheapest suitable route first and to use my own AI subscriptions by hand before any paid API. | Ladder for every Router step: (1) RAR-AI itself — deterministic code and registered tools, no model call; (2) free API models allowed for the step's data class; (3) manual handoff to the owner's own subscription app; (4) a paid official API (R35) only after the owner confirms that step each time, with provider, model and worst-case cost shown, inside the monthly budget and ticket cap. The server chooses the first rung that can do the step under capability and data-class rules and the plan card shows the rung and, when a rung is skipped, why (for example P2 data never goes to a free tier whose recorded policy keeps or trains on inputs). A free failure or used-up free capacity never moves a step to a paid model by itself: the ticket becomes needs_input with the choices handoff, paid (with cost), wait or cancel. Handoff: RAR-AI shows the prepared prompt with Copy and an "Open <app>" link to the provider's official app address from a fixed list verified in T97; RAR-AI never signs in to, fills, submits, reads or automates that app and cannot see the subscription's limits; the owner pastes the answer back or taps "Subscription limit reached" (moves to rung 4, still asking) or "Skip". The handoff prompt passes the egress gate: P3 is blocked; P2 needs an explicit owner confirmation that names the app and says its retention follows the owner's own subscription settings, not a recorded endpoint policy. A pasted answer is untrusted input labelled "pasted by the owner from <app>", never verified by itself, cannot widen scope, and report numbers still come from code (R41). A handoff is not a model call, so it uses none of the 8 model calls, and time waiting for the owner is not active time; each handoff writes an egress record (channel manual_handoff, class, app, size, hash, no content). In plain Chat, when free capacity is used up and paid mode is off or the owner declines the R32 ask, the blocked message offers the same Copy / Open-app handoff. |

Revision8.1 acceptance: a step that rung 1 can do makes no model call; a used-up free tier never dispatches to a paid model without a fresh owner confirmation of that step; the handoff screen offers only fixed official app addresses and no field accepts a subscription credential; P3 never appears in a handoff prompt; P2 handoff needs the named confirmation; a pasted answer is labelled untrusted and a pasted number that differs from the computation fails verification.

Superseded only after the gates above: R16 ("no paid fallback" for Agent tasks), the free-only parts of R23 and R27, and N06 ("Chat only"). Until T109 is DONE those rules stay in force.

## Confirmed revision9 — multi-business supervised platform, first stage (architecture approved 2026-11-10)

Approval scope: on 2026-11-10 the owner approved the **architecture and documentation update** of Revision 9 (decision file "RAR AI — Revision 9 Decision & Agent Security Instructions", Parts A–C). That approval is **not** an approval of feature implementation, database migration, Cloudflare Access changes, production deployment or paid API activation; each of these needs a separate owner approval that shows the changed scope, risks, required permissions and acceptance gates. Guiding rule from the owner: **evolve, do not rebuild; stabilize first; no security bypass without explicit approval.** Source proposal: [REVISION9_PROPOSAL.md](REVISION9_PROPOSAL.md) (its sections 13–14 are superseded where the decisions below differ).

Owner decisions (2026-11-10), traceability IDs D9-01…D9-12:

| ID | Decision | Effect on requirements |
|---|---|---|
| D9-01 | L1–L9 multi-tenant changes approved with conditions: existing Chat, Agent, family access, personal data isolation and security controls stay unchanged; the impact is recorded in ADRs (04_TRD.md ADR13–ADR16 and the ADR01/ADR11 amendments) | R44–R51; no change to R01–R43 |
| D9-02 | First stage: personal tenants and the owner's own business tenant; client tenants exist in the design but are **disabled** | R44 |
| D9-03 | Family members' personal chats, files and memory stay separate; no business workspace access without an explicit role assignment | R45, R46 |
| D9-04 | First connector: read-only WooCommerce for orders, sales, refunds, products and stock; write, update and delete permissions are forbidden | R47, R48 |
| D9-05 | Validation first with an isolated test store or a safe test fixture; after all security and data-accuracy tests pass, a read-only check against nabiad.com needs a **separate approval** | R48, T123 |
| D9-06 | Customer name, email, phone, address, payment information and credentials are never sent to any AI provider | R49, R51 |
| D9-07 | Free-first stays; business data reaches AI only through a P2-approved endpoint; without one, reports are deterministic only (no AI interpretation); paid activation needs separate permission | R49, R51 |
| D9-08 | Audit retention default **180 days** (not 400); 400 days only with storage, privacy and compliance justification and a separate approval; no sensitive content or secrets in logs | R50 |
| D9-09 | Personal Projects/folders, move chat, project instructions and chat organisation stay outside the first business slice, but are prioritised as a separate **near-term** proposal and may not be deferred indefinitely | Planned proposal P9-A (06_Plan.md) |
| D9-10 | Mobile UI/UX fixes (sidebar long-press menu, rename/pin/archive, keyboard overlap, scroll position, composer) are small, independently testable stabilization tasks outside Revision 9 | Stabilization tasks (06_Plan.md) |
| D9-11 | Password/card/credential protection in plain Chat: a separate design and security review is approved (server-side checks, false-positive handling, clear warning, nothing transmitted or logged silently); implementation needs its own approval | Design task (06_Plan.md) |
| D9-12 | `@assistant` presets, reusable skills and advanced work/co-work capabilities are proposals for a later revision; no skill execution, paid call or consequential action without permission | Not in Revision 9 |

Locked-decision changes recorded as approved with the conditions of D9-01 (details in REVISION9_PROPOSAL.md section 3): L1 tenant layer on top of ADR01 (personal + own; client disabled); L2 ADR11 unchanged for Chat, business roles come only from tenant memberships, Access stays the only sign-in gate; L3 no public posting/messaging (unchanged, read-only stage); L4 business routes scope to (tenant, workspace, asset) after a membership check, personal routes keep per-user scope; L5 free pool unchanged, no paid use from business workspaces in Revision 9; L6 the egress gate guards business routes from the start; L7 Agent tables stay per person; L8 Router stays free-only for tickets until T109; L9 one read-only external connector (WooCommerce).

| ID / priority | User story | Explicit acceptance criteria |
|---|---|---|
| R44 / P1-Rev9 | As the owner, I want my businesses in separate workspaces. | One personal tenant per existing person (backfill, no existing row moved or rewritten) and one own-business tenant owned by the owner with ≥ 1 business workspace; client tenants cannot be created (refused by the server); personal Chat/Agent behaviour unchanged. |
| R45 / P0-Rev9 | As the owner, I want every business request checked on the server. | Every new business route resolves verified person → active membership → role → workspace in that tenant → asset in that workspace → allowed action → allowed data class; any missing step denies (404 for unknown or foreign IDs, 403 for known but not permitted in the person's own tenant); deny by default; cross-tenant matrix shows zero foreign reads or writes. |
| R46 / P0-Rev9 | As the owner, I decide who may see business data. | Roles tenant_owner, business_admin, analyst, approver; action tiers A0–A5 with only A0–A2 enabled; a family member has no business role unless the owner assigns one; a role never grants access to another person's personal chats, files or memory; role changes are owner-only and audited. |
| R47 / P1-Rev9 | As the owner, I connect a store once and can revoke it. | An asset belongs to exactly one tenant and workspace; its credential is stored only as ADR10-style AES-GCM ciphertext and shown only as last four characters; scopes are read-only; health check and revoke stop all calls immediately. |
| R48 / P1-Rev9 | As the owner, I want read-only WooCommerce data. | Only allowlisted GET endpoints for orders, refunds, products and stock at the store's verified public HTTPS origin; no redirect to another origin; private addresses refused; a write-capable key is refused where detectable; first validation on a test store or fixture (D9-05). Exact API details come from the gate task T113, not from this document. |
| R49 / P1-Rev9 | As the owner, I want report numbers I can trust. | Every figure is computed by code from stored snapshots with source, range, timezone, currency, freshness and input hash; stale, partial and boundary cases are shown; an AI explanation appears only with a P2-approved endpoint, is labelled as AI text, contains no number absent from the snapshot and receives no customer personal field (D9-06, D9-07). |
| R50 / P0-Rev9 | As the owner, I want a record of who did what. | Append-only audit events (who, action, resource, decision, reason code, request ID, time) for tenant, workspace, membership, asset, connection and report actions and for denied attempts; no content, secrets or customer fields; default retention 180 days with owner export (D9-08). |
| R51 / P0-Rev9 | As the owner, I want business data to leave only where I allowed. | Business data is P2 by default and passes the T103 egress gate before any model call; P3 never leaves; providers that may train on inputs are not P2-approved; egress metadata only, never content. |

Revision 9 non-goals (each needs its own later approval): Meta pages/Instagram/Messenger/WhatsApp, ads accounts, analytics consoles, any external write (publish, reply, price or stock change, budget change), client onboarding and portal, browser agent, file library/RAG, multi-agent group chat, paid models in business workspaces. Personal Projects/folders are a separate near-term proposal (D9-09).

Revision 9 metrics (targets, not results): zero cross-tenant reads in the test matrix; 100 % of report numbers code-derived with references; zero customer personal fields in captured model requests; existing Chat/Agent test suites unchanged and green.

Revision 9 status: **architecture approved, implementation not approved, nothing implemented.** Requirements R44–R51 are planned (06_Plan.md Milestone T). The companion's machine-route authentication is decided separately: Bypass → Everyone is not approved; the Service Auth feasibility report is [ACCESS_SERVICE_AUTH_FEASIBILITY.md](ACCESS_SERVICE_AUTH_FEASIBILITY.md) (pending the owner's decision).

## T166 — Central Decision Intelligence (owner request 2026-12-26)

The owner requests a central decision engine shared with RAR AI Project OS. First increment: automatically rank and select low-risk reversible planning, analysis and draft options from bounded metadata, hold important financial, security, production and unknown actions for review, and compare before/after evaluation measurements without automatically applying improvements. The output is advisory, does not perform an action, and cannot grant permission. See [decision contract](DECISION_INTELLIGENCE.md). No new model, storage, or external tool.

## T167 — Decision workspace and persistent Decision Memory (owner-authorized)

- The owner can write a non-sensitive question in Bangla or English, compare 2–10 alternatives, rate evidence and explicitly evaluate/save a private record. The Phase 1 deterministic policy remains authoritative. A clear low-risk reversible planning/analysis/draft option with sufficient human-verified evidence may be selected as advice; finance, security, production, unknown and other protected domains require human review. No authority or execution follows from a result.
- Decision Memory preserves a bounded history of question, alternatives, result and outcome feedback across sessions/devices. Search, reuse as an unverified draft, export and confirmed deletion are owner controls. No automatic learning, hidden memory injection or policy changes. No real financial/customer/credential context should be entered.
- Optional AI suggestions use a user-reviewed copy/paste handoff to existing Chat with its consent and provider restrictions; suggestions cannot supply evidence, risk or execution permission. No new direct model call or paid activation.

## T168 — ASI Command Center (RAR AI v4.0 Phase 1, owner-authorized Draft PR)

- Owner-only, read-only operational overview (`/settings/command-center`) aggregating real D1 telemetry across decisions, tasks, devices, children, knowledge notes, memories, model catalog, and model evaluations with strict owner isolation and zero AI calls.
- Pure L0 RSI signal synthesizer reports honest workspace statuses (`ready`, `attention`, `blocked`, `idle`, `not_configured`), immutable safety boundary (`authorization: false`, `execution: 'NOT_RUN'`, `zero_ai_calls: true`, `read_only: true`, `p3_egress_blocked: true`, `owner_only: true`, `max_sequential_roles: 4`, `auto_policy_mutation: false`, `auto_deploy: false`), and review-only signals (device local stop, reconciliation required, waiting approvals, model quarantine, eval p95 > 400 ms, eval failures, decision hotspots, pending manifests, stale catalog).
- Zero schema migrations, zero D1 mutations, zero paid activation, and zero automatic policy or deployment changes.

## T169 — Tally Read-Only Office OS & Factory BOM Auditor (RAR AI v4.0 Phase 2, owner-authorized Draft PR)

- Owner-only, read-only reconciliation workspace (`/settings/office-os`) comparing Tally XML voucher exports against Cash Book CSV in exact integer paisa (1 BDT = 100 paisa) plus Factory BOM wastage auditing in exact integer milli-units and basis points.
- XXE/DTD-safe XML parsing, Bengali digit (`০–৯`) normalization, formula-safe RFC-4180 CSV export, P3 secret blocking (`422 P3_BLOCKED`) before parsing, SHA-256 source binding, A4 print view, zero AI guessing, posting locked (`posting_locked: true`), zero D1 mutations, and zero schema migrations.

## T170 — L0–L4 Cascade Plan Preview (RAR AI v4.0 Phase 3, owner-authorized Draft PR)

- Owner-only dry-run cascade routing planner (`/settings/cascade`) evaluating sequential workflows (1–6 stages, <= 4 distinct roles: Planner, Worker, Reviewer, Reporter) across the R42/D-AAB-02 ladder (`L0` deterministic code → `L1` local PC → `L2` free cloud → `L3` manual owner handoff → `L4` owner-approved paid API) against live owner-scoped D1 device, catalog, evaluation, and paid-policy state.
- Enforces P3 refusal (`422 P3_BLOCKED` + schema rejection), P2 retention-policy gates, private-mode cloud blocks, shared 8 model calls / 12 tool attempts / 15 min active time budget ceiling, worst-case micro-USD visibility, zero silent paid fallback, zero execute controls, zero D1 mutations, and zero AI calls.

## T171 — Personal Jarvis Daily Briefs (RAR AI v4.0 Phase 4, owner-authorized Draft PR)

- Owner-only, on-demand Asia/Dhaka daily brief (`/settings/daily-brief`) aggregating real owner-scoped D1 telemetry with Bangla and Gregorian calendar dates (`banglaDate.ts`), separating decisions/approvals waiting for owner action from grouped routine completions.
- Reports honest source coverage (`available`, `partial`, `not_connected`) and explicitly withholds dependent totals for unconnected external systems (live Tally/accounting, calendar/email). Produces deterministic SHA-256 deduplication key, private bilingual Markdown copy/download, and opt-in local-only Web Speech Read Aloud (`useReadAloud`), with `auto_send: false`, zero D1 mutations, and zero AI calls.

## T172 — Business OS Economics Simulator (RAR AI v4.0 Phase 5, owner-authorized Draft PR)

- Owner-only, simulation-only unit economics workspace (`/settings/economics`) computing exact integer-paisa COGS with BOM wastage basis-point coupling, contribution margin, break-even volume (`REACHABLE` | `UNREACHABLE` guard), monthly/annual net profit, and 3-scenario sensitivity (`base`, `conservative`, `growth`).
- Enforces P3 secret refusal (`422 P3_BLOCKED`), SHA-256 input binding, OWASP formula-safe CSV export, A4 print view, `simulation_only: true`, `posting_locked: true`, zero D1 mutations, zero schema migrations, and zero AI calls.

## T173 — Governed RSI Evolution Studio (RAR AI v4.0 Phase 6, owner-authorized Draft PR)

- Owner-only, proposal-only controlled self-improvement workspace (`/settings/rsi-studio`) combining live T168 L0 RSI signals, the frozen 6-control Immutable Governance Constitution, and the deterministic `rar-decision-v1` baseline-vs-candidate evaluator (`GET /api/v1/admin/rsi/studio`, `POST /api/v1/admin/rsi/evaluate`).
- Deterministically hard-rejects any proposal targeting or attempting to weaken protected RBAC, P3 secret guard, paid billing, auto-deploy/migration, sequential budget, or approval/local_stop controls (`PROTECTED_CONTROL_VIOLATION`). Enforces `auto_apply: false`, `authorization: false`, `execution: 'NOT_RUN'`, P3 secret refusal (`422 P3_BLOCKED`), SHA-256 Markdown/JSON review packet export, zero D1 mutations, zero schema migrations, and zero AI calls.

