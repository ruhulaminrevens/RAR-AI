# RAR-AI — Chat + Personal Agent

One personal workspace for Bengali/English AI chat and supported computer tasks, controlled from phone, laptop or PC.

**Status: architecture and documentation only. Implementation has not started. This project is not yet approved for production.**

## What is planned

| Mode | Intended behavior |
|---|---|
| Chat | Free-model conversation, streamed replies, synchronized history, settings and JSON backup. Chat messages never silently operate devices. |
| Personal Agent | Give a command, select a paired device/workspace, perform supported actions, verify results and receive a durable progress timeline plus final report. |

Initial Agent tools: approved text-file listing/reading, create-new Markdown/text reports and research on approved public web domains. An optional project test-recipe tool requires independently verified execution isolation; otherwise it stays disabled. No promise to perform every command or control every app.

Routine work within standing permissions proceeds without repeated prompts. New ambiguous access/action needs concrete owner input. Unrestricted shell, existing-file overwrite/deletion, payments, external posting/messaging, credentials, personal browser profiles and unreviewed tools are outside initial execution scope.

## Devices and delivery milestones

| Milestone | Scope |
|---|---|
| A — Chat | Installable PWA on Windows Chrome/Edge and Android Chrome; one private owner. |
| B — Personal Agent | Windows companion on each executor; phone/laptop/PC PWA can create/monitor tasks, cancel, provide input and view reports. |
| C — Future gated expansion | Native Android execution, selected authenticated connectors and notifications; requires a separate capability/permission design and authorization. |

Phone can command a paired computer only when the companion is running and connected. Offline devices show waiting status. Closing the phone browser does not cancel work already running on the companion; reopen to see updates. No remote wake/unlock, guaranteed background notification or unrestricted Android control is promised.

## Architecture decisions

- React + TypeScript + Vite PWA controller; Cloudflare Worker/D1/Access for coordination, storage and human identity.
- Revocable paired Windows companion, outbound HTTPS, typed local tools, local permission ceiling and crash-recovery journal.
- Separate Chat model-call state and task execution state; bounded model/tool attempts, fenced leases and idempotent receipts.
- Server-side provider keys. OpenRouter baseline; optional direct Gemini/Groq only after official free-account/model/capability verification.
- Free-only policy with no automatic paid fallback. Quotas and account/hosting eligibility apply; an Agent task can consume multiple calls.
- Completion reports derive from recorded checks/evidence; unknown/failed actions cannot be relabeled successful by generated prose.

Exact dependency versions, no-cost hosting/auth eligibility, provider account configuration, Windows filesystem safety, secret storage, browser egress and optional recipe sandbox are explicit verification gates. The uploaded AI API reports inform candidate selection; their exact prices/trials/rankings are not adopted as verified facts or published attachments.

## Architecture documents

1. [Product requirements and milestones](docs/01_PRD.md)
2. [Chat, Agent, device and approval flows](docs/02_AppFlow.md)
3. [UI and design system](docs/03_UI_Spec.md)
4. [Technical architecture, provider policy and API contracts](docs/04_TRD.md)
5. [Relational schema, local journal and authorization](docs/05_Schema.md)
6. [53-task implementation roadmap and traceability](docs/06_Plan.md)

Coding-agent instructions: [CLAUDE.md](CLAUDE.md), [.cursorrules](.cursorrules).

```text
RAR-AI/
├── README.md
├── CLAUDE.md
├── .cursorrules
└── docs/
    ├── 01_PRD.md
    ├── 02_AppFlow.md
    ├── 03_UI_Spec.md
    ├── 04_TRD.md
    ├── 05_Schema.md
    └── 06_Plan.md
```

## Next step and verification status

Planning revision2 dated30 October2026 (Asia/Dhaka), authorized to update this repository. All53 implementation tasks remain TODO. No packages, application source, database migrations, deployment, paired-device installation or real model calls are included.

Structural documentation checks cover files, links, requirement coverage and task dependency order. Runtime/security/device/provider tests are planned, not passed. Review platform assumptions and authorize implementation separately; T00/T28 establish exact versions and environment feasibility before locked implementation. A production deployment requires its own authorization and release evidence.
