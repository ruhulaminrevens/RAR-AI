# RAR-AI

Personal AI chat for desktop, laptop and Android, designed around OpenRouter free models and an installable web app.

**Status: architecture and documentation only. Application implementation has not started. This project is not yet approved for production.**

## Product direction

- One private owner; no public signup or shared API key in client code.
- Bengali and English text chat, streaming replies and selectable free models.
- Installable PWA on Windows Chrome/Edge and Android Chrome.
- Proposed MVP: synchronized chat history, conversation management and JSON backup/restore.
- Free-only inference enforced on the server; no automatic paid fallback.
- Free service quotas and model availability apply. This is not unlimited or guaranteed permanently free.

## Architecture documents

Read these in order before implementation:

1. [Product requirements](docs/01_PRD.md)
2. [Application flows](docs/02_AppFlow.md)
3. [UI specification](docs/03_UI_Spec.md)
4. [Technical architecture](docs/04_TRD.md)
5. [Schema and authorization](docs/05_Schema.md)
6. [Implementation roadmap](docs/06_Plan.md)

Agent instructions: [Claude Code](CLAUDE.md) and [Cursor](.cursorrules).

## Architecture decision summary

Proposed stack: React + TypeScript + Vite PWA, one Cloudflare Worker with static assets, Cloudflare D1, Cloudflare Access and OpenRouter. Native fetch and prepared SQL avoid unnecessary middleware and ORM dependencies. Cloud history is an explicit assumption, not a previously confirmed requirement. Access hostname support, zero-cost eligibility and exact compatible package versions must be verified before implementation is locked; see the TRD decision register.

## Planning file tree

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

## Next step

Review the proposed assumptions and authorize implementation separately. No packages, application source, migrations, production credentials or deployment are included in this planning commit. Begin future work with task T00: verify environment compatibility, costs and the identity/hostname setup. Do not claim production readiness until all release gates pass.

Planning baseline: 30 October 2026, Asia/Dhaka. Documentation language: English for coding agents; product supports Bengali and English.
