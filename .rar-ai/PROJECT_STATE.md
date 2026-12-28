# Project checkpoint

- **Read root `CLAUDE.md` first. It holds this project's binding rules for every AI agent.**
- Status: active. Current task status, evidence and blockers are in `docs/06_Plan.md`.
- Owner approvals and limits: `docs/APPROVAL_REGISTER.md`.
- Updated: 2026-12-28
- Repository / default branch: `ruhulaminrevens/RAR-AI` / `main`
- Observed base: `ai/t168-asi-command-center` (`34ba5aa`, PR #104 CI green).
- Task / scope: T169 on `ai/t169-tally-readonly-office-os`, owner-only read-only Tally XML + Cash Book CSV reconciler & Factory BOM wastage auditor (`POST /api/v1/admin/office/tally-reconcile`, `shared/office/tallyBridge.ts`, lazy bilingual `/settings/office-os`); Draft PR only.

## Tests and evidence

See T169 in `docs/06_Plan.md`. Local checks pass: `secret-scan`, `lint`, `typecheck`, `test:unit` (624/624), `test:integration` (`office-tally` + `members`: 33/33), `build`, `check:bundle` (201.9/205.0 KiB), desktop+mobile Playwright E2E + axe (`office-os`, `members`: 30/30).

## Production / rollback

No schema migration, remote migration, or deployment authorized/run. Rollback is a pure code revert of the Draft PR branch.

## Next safe action

Verify GitHub CI green on T169 Draft PR, then stack T170 (`ai/t170-l0-l4-cascade-preview`) on T169.

## Handoff

`docs/06_Plan.md` T169 is the authoritative task record. Read exact remote branch/head before continuing.
