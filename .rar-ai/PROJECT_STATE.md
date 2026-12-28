# Project checkpoint

- **Read root `CLAUDE.md` first. It holds this project's binding rules for every AI agent.**
- Status: active. Current task status, evidence and blockers are in `docs/06_Plan.md`.
- Owner approvals and limits: `docs/APPROVAL_REGISTER.md`.
- Updated: 2026-12-28
- Repository / default branch: `ruhulaminrevens/RAR-AI` / `main`
- Observed base: `ai/t171-jarvis-daily-briefs` (`c50894a`, PR #107 CI green).
- Task / scope: T172 on `ai/t172-business-economics-simulator`, owner-only Business OS Economics Simulator (`POST /api/v1/admin/business/economics-simulate`, `shared/business/economicsSimulator.ts`, lazy bilingual `/settings/economics`); Draft PR only.

## Tests and evidence

See T172 in `docs/06_Plan.md`. Local checks pass: `secret-scan`, `lint`, `typecheck`, `test:unit` (637/637), `test:integration` (`economics-simulate` + `members`: 34/34), `build`, `check:bundle` (202.1/205.0 KiB), desktop+mobile Playwright E2E + axe (`economics`, `members`, `attachments`: 32/32).

## Production / rollback

No schema migration, remote migration, or deployment authorized/run. Rollback is a pure code revert of the Draft PR branch.

## Next safe action

Verify GitHub CI green on T172 Draft PR, then stack T173 (`ai/t173-governed-rsi-evolution-studio`) on T172.

## Handoff

`docs/06_Plan.md` T172 is the authoritative task record. Read exact remote branch/head before continuing.
