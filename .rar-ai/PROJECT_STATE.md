# Project checkpoint

- **Read root `CLAUDE.md` first. It holds this project's binding rules for every AI agent.**
- Status: active. Current task status, evidence and blockers are in `docs/06_Plan.md`.
- Owner approvals and limits: `docs/APPROVAL_REGISTER.md`.
- Updated: 2026-12-28
- Repository / default branch: `ruhulaminrevens/RAR-AI` / `main`
- Observed base: `ai/t169-tally-readonly-office-os` (`b985576`, PR #105 CI green).
- Task / scope: T170 on `ai/t170-l0-l4-cascade-preview`, owner-only L0–L4 Cascade Plan Preview (`POST /api/v1/admin/cascade-preview`, `shared/cascade/planner.ts`, lazy bilingual `/settings/cascade`); Draft PR only.

## Tests and evidence

See T170 in `docs/06_Plan.md`. Local checks pass: `secret-scan`, `lint`, `typecheck`, `test:unit` (630/630), `test:integration` (`cascade-preview` + `members`: 33/33), `build`, `check:bundle` (202.0/205.0 KiB), desktop+mobile Playwright E2E + axe (`cascade`, `members`, `attachments`: 32/32).

## Production / rollback

No schema migration, remote migration, or deployment authorized/run. Rollback is a pure code revert of the Draft PR branch.

## Next safe action

Verify GitHub CI green on T170 Draft PR, then stack T171 (`ai/t171-jarvis-daily-briefs`) on T170.

## Handoff

`docs/06_Plan.md` T170 is the authoritative task record. Read exact remote branch/head before continuing.
