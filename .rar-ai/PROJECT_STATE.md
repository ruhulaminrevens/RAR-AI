# Project checkpoint

- **Read root `CLAUDE.md` first. It holds this project's binding rules for every AI agent.**
- Status: active. Current task status, evidence and blockers are in `docs/06_Plan.md`.
- Owner approvals and limits: `docs/APPROVAL_REGISTER.md`.
- Updated: 2026-12-28
- Repository / default branch: `ruhulaminrevens/RAR-AI` / `main`
- Observed base: `ai/t172-business-economics-simulator` (`22066a0`, PR #108 CI green).
- Task / scope: T173 on `ai/t173-governed-rsi-evolution-studio`, owner-only proposal-only Governed RSI Evolution Studio (`GET /api/v1/admin/rsi/studio`, `POST /api/v1/admin/rsi/evaluate`, `shared/rsi/evolutionStudio.ts`, lazy bilingual `/settings/rsi-studio`); Draft PR only.

## Tests and evidence

See T173 in `docs/06_Plan.md`. Local checks pass: `secret-scan`, `lint`, `typecheck`, `test:unit` (654/654), `test:integration` (`rsi-studio` + `members`: 37/37), `build`, `check:bundle` (202.2/205.0 KiB), desktop+mobile Playwright E2E + axe (`rsi-studio`, `members`, `attachments`: 32/32).

## Production / rollback

No schema migration, remote migration, or deployment authorized/run. Rollback is a pure code revert of the Draft PR branch.

## Next safe action

Verify GitHub CI green on T173 Draft PR and await separate owner review/approval across the stacked RAR AI v4.0 Draft PRs (T168–T173).

## Handoff

`docs/06_Plan.md` T173 is the authoritative task record. Read exact remote branch/head before continuing.
