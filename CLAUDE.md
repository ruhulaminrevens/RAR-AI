# RAR-AI — agent execution instructions

This repository currently contains architecture and documentation only. The current user request does not authorize application implementation. Obtain explicit implementation authorization before scaffolding, package installation, application code, SQL migrations or deployment. Planning publication is already authorized; do not ask again to upload these documents.

1. Read docs/01_PRD.md through docs/06_Plan.md in full before any development task. These are the architectural source of truth. Read current code and applicable repository instructions before editing.
2. Review docs/06_Plan.md and select the next eligible atomic task with all prerequisite tasks DONE. T00 verifies assumptions, exact versions, account/hostname and cost gates; unverified versions are not locked.
3. Implement one atomic task at a time; use existing code and folder boundaries. Do not invent libraries, routes, tables, fields, tools, product permissions or visual tokens. Plain text model output must never become executable actions.
4. Require explicit owner approval before changing a locked architectural decision; first explain impact. Nonblocking proposed assumptions can be reviewed together. Synchronize all affected documents after an approved change.
5. Run relevant lint, type, unit, integration, e2e and task-specific checks. Never state a command passed without executing it. Tracker commands are planned contracts until foundation creates them. Mock provider in CI and avoid consuming free quota unexpectedly.
6. After successful verification, immediately update docs/06_Plan.md status to DONE with actual command/date/result/evidence. On failure record BLOCKED and the exact safe summary; do not skip tests or start dependent tasks. Generated code alone is not completion.
7. Enforce verified owner identity and server-side ownership on every API route. Reject missing/forged JWT and direct-origin bypasses; no public signup or frontend-only authorization. Reject cross-origin mutations.
8. Keep OPENROUTER_API_KEY only in Worker secrets; never commit credentials or real private chats. Do not expose keys through VITE_ variables, browser settings, exports, logs, error bodies, screenshots or CI artifacts. Keep fixture content synthetic.
9. Enforce server free-only model policy, no paid fallback/plugins/tools, no hidden retry and no automatic multi-model fan-out. Free-tier availability is not guaranteed. Never purchase infrastructure or upgrade plans without explicit authorization.
10. Preserve D1 transaction invariants, idempotency, revision conflict behavior and one owner-wide generation lease. No promise of exactly-once external execution. Do not silently discard unsent drafts or claim unsaved responses are persisted.
11. Follow exact design tokens, component states, localization and accessibility behavior in UI specification. No arbitrary styles without synchronized specification update.
12. Report completed task IDs, changed files, executed checks/results, approved decisions, blockers and next eligible task concisely. Distinguish documentation verification from app testing.
13. Before deployment, complete acceptance/backup/rollback/auth gates and obtain the separately required deployment authorization. Do not label this planning baseline production-ready.
