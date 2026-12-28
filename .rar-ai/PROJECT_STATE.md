# Project checkpoint

- **Read root `CLAUDE.md` first. It holds this project's binding rules for every AI agent.**
- Status: active. Current task status, evidence and blockers are in `docs/06_Plan.md`.
- Owner approvals and limits: `docs/APPROVAL_REGISTER.md`.
- Updated: 2026-12-28
- Repository / default branch: `ruhulaminrevens/RAR-AI` / `main`
- Observed base: `ai/t170-l0-l4-cascade-preview` (`7a4d02a`, PR #106 CI green).
- Task / scope: T171 on `ai/t171-jarvis-daily-briefs`, owner-only Asia/Dhaka Personal Jarvis Daily Briefs (`GET /api/v1/admin/jarvis/daily-brief`, `shared/jarvis/dailyBrief.ts`, lazy bilingual `/settings/daily-brief`); Draft PR only.

## Tests and evidence

See T171 in `docs/06_Plan.md`. Local checks pass: `secret-scan`, `lint`, `typecheck`, `test:unit` (633/633), `test:integration` (`jarvis-daily-brief` + `members`: 33/33), `build`, `check:bundle` (202.0/205.0 KiB), desktop+mobile Playwright E2E + axe (`daily-brief`, `members`, `attachments`: 32/32).

## Production / rollback

No schema migration, remote migration, or deployment authorized/run. Rollback is a pure code revert of the Draft PR branch.

## Next safe action

Verify GitHub CI green on T171 Draft PR, then stack T172 (`ai/t172-business-economics-simulator`) on T171.

## Handoff

`docs/06_Plan.md` T171 is the authoritative task record. Read exact remote branch/head before continuing.
