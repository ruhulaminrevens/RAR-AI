# RAR-AI — Chat + Personal Agent + Team Workflow

One personal workspace for Bengali/English AI chat, supported computer tasks and role-based team workflows, controlled from phone, laptop or PC.

**Status: implementation in progress (foundation tasks T00–T04 done on 2026-10-30). Not deployed and not production-ready.**

## What is planned

| Mode | Intended behavior |
|---|---|
| Chat | Free-model conversation, streamed replies, synchronized history, settings and JSON backup. Chat messages never silently operate devices. |
| Personal Agent | Give a command, select a paired device/workspace, perform supported actions, verify results and receive a durable progress timeline plus final report. |
| Team Workflow | Select a goal/template; Planner, specialist Worker, Reviewer and Reporter hand off bounded work and return one evidence-backed report. Roles and models are configurable separately. |

Initial Agent tools: approved text-file listing/reading, create-new Markdown/text reports and research on approved public web domains. An optional project test-recipe tool requires independently verified execution isolation; otherwise it stays disabled. No promise to perform every command or control every app.

Routine work within standing permissions proceeds without repeated prompts. New ambiguous access/action needs concrete owner input. Unrestricted shell, existing-file overwrite/deletion, payments, external posting/messaging, credentials, personal browser profiles and unreviewed tools are outside initial execution scope.

## Devices and delivery milestones

| Milestone | Scope |
|---|---|
| A — Chat | Installable PWA on Windows Chrome/Edge and Android Chrome; one private owner. |
| B — Personal Agent | Windows companion on each executor; phone/laptop/PC PWA can create/monitor tasks, cancel, provide input and view reports. |
| B extension — Team Workflow | Sequential role stages on the same companion/task; shared free-model/tool/time budget, typed handoffs and review gate. |
| C — Future gated expansion | Native Android execution, selected authenticated connectors and notifications; requires a separate capability/permission design and authorization. |

Phone can command a paired computer only when the companion is running and connected. Offline devices show waiting status. Closing the phone browser does not cancel work already running on the companion; reopen to see updates. No remote wake/unlock, guaranteed background notification or unrestricted Android control is promised.

## Architecture decisions

- React + TypeScript + Vite PWA controller; Cloudflare Worker/D1/Access for coordination, storage and human identity.
- Revocable paired Windows companion, outbound HTTPS, typed local tools, local permission ceiling and crash-recovery journal.
- Separate Chat model-call state and task execution state; bounded model/tool attempts, fenced leases and idempotent receipts.
- Server-side provider keys. OpenRouter baseline; optional direct Gemini/Groq only after official free-account/model/capability verification.
- Free-only policy with no automatic paid fallback. Quotas and account/hosting eligibility apply; an Agent task can consume multiple calls.
- Completion reports derive from recorded checks/evidence; unknown/failed actions cannot be relabeled successful by generated prose.
- Team has14responsibility templates mapped to19project-lifecycle phases,selecting<=4roles per task. It does not run every model/team at once or expand Agent tool permissions.
- Default Team sequence is Planner -> Worker -> Reviewer -> Reporter,with at most one repair/rereview. Same-model review is labeled; no independent professional audit claim. All roles share8combined inference/research-call attempts,12tool attempts and15minutes active time.

Exact dependency versions, no-cost hosting/auth eligibility, provider account configuration, Windows filesystem safety, secret storage, browser egress and optional recipe sandbox are explicit verification gates. The uploaded AI API reports inform candidate selection; their exact prices/trials/rankings are not adopted as verified facts or published attachments.

## Architecture documents

1. [Product requirements and milestones](docs/01_PRD.md)
2. [Chat, Agent, device and approval flows](docs/02_AppFlow.md)
3. [UI and design system](docs/03_UI_Spec.md)
4. [Technical architecture, provider policy and API contracts](docs/04_TRD.md)
5. [Relational schema, local journal and authorization](docs/05_Schema.md)
6. [75-task implementation roadmap and traceability](docs/06_Plan.md)

Coding-agent instructions: [CLAUDE.md](CLAUDE.md), [.cursorrules](.cursorrules).

```text
RAR-AI/
├── README.md, CLAUDE.md, .cursorrules
├── package.json, wrangler.jsonc, vite.config.ts, tsconfig.*.json
├── web/            # React PWA controller (shell placeholder until T15/T16)
├── worker/src/     # Cloudflare Worker: auth, errors, repositories
├── shared/         # contracts and limits used by web + worker
├── migrations/     # D1 SQL 0001–0005
├── tests/          # unit (Node) and integration (workerd + local D1)
├── scripts/        # secret scan, owner provisioning
└── docs/
    ├── 01_PRD.md
    ├── 02_AppFlow.md
    ├── 03_UI_Spec.md
    ├── 04_TRD.md
    ├── 05_Schema.md
    └── 06_Plan.md
```

## Current status and next step

Done (with executed evidence in [06_Plan.md](docs/06_Plan.md)):

- **T00** verification gate — exact versions, D1/OpenRouter/Access facts recorded in [04_TRD.md](docs/04_TRD.md#t00-verification-gate-register-2026-10-30-asiadhaka).
- **T01** foundation — React 19 + Vite 8 PWA shell placeholder, one same-origin Cloudflare Worker (Node 26.13.0 pinned).
- **T02** tooling — ESLint, Prettier, Vitest unit + workerd integration tests, secret scan, mock-only GitHub Actions CI.
- **T03** D1 schema — migrations 0001–0005 with transactional lease/batch primitives.
- **T04** identity — Cloudflare Access JWT verification and operator-only owner provisioning.

Blocked on the owner: **T00b/T05** need a Cloudflare account with Zero Trust Free (documented as $0 for up to 50 users), an Access application on the workers.dev hostname, its AUD tag, the owner's Access `sub` and a D1 database. These values stay private and are never committed. Everything after T05 waits on it.

```bash
npm ci
npm run lint && npm run typecheck
npm run test:unit && npm run test:integration
npm run build
```

## Team Workflow scope

Uploaded team/playbook reports inform the14role catalogue and19phase lifecycle mapping. Concrete model assignments remain capability/free-account verification decisions,not permanent “best model” claims. Simple goals can use Agent mode; Team adds structured planning/review and consumes shared quota. Default template uses3minimum model calls plus optional Reporter polish; it never promises unlimited free collaboration.

Engineering/DevOps/marketing/support/legal templates initially produce permitted drafts/reviews. Existing-code modification,live deployment,email sending,ad spending and screenshot/vision ingestion remain outside initial tools. Selecting a role does not enable those actions. Team preview and final report distinguish Executed,Draft only and Not verified.


## Research & Intelligence (revision4)

The14thspecialist role adds source-backed public research and claim checking within Agent or Team;no fourth top-level mode or extra role budget. Reports include source URLs,retrieval/publication dates when known,claim mappings,conflicting evidence,unverified conclusions and as-of timestamps. Provider-returned links are not marked opened without actual retrieval evidence;citations alone do not prove truth.

Public-web research is default within existing approved-domain/tool limits. Perplexity is an optional disabled candidate:its current official API/account/free-only conditions could not be verified in this update. No paid fallback,consumer-subscription/API-credit assumption,API calls or activation are included. Core research does not require a Perplexity account.

Planning now contains27requirements and75implementation tasks. Latest reference consolidates lifecycle to18phases;the existing detailed19phase mapping keeps production-issue analysis separate. All9planning files updated;implementation remains unstarted.
