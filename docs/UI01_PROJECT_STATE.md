# UI01 · Workspace checkpoint

| Field | Value |
|---|---|
| Task | UI01, Codex, 2026-12-14 17:50 UTC |
| Repository | ruhulaminrevens/RAR-AI, branch `ai/UI01-workspace` targeting `main` |
| Observed base | `7e25e94f79227d7590b72e4ab37cbe384663c1cd` (#62) |
| UI code | [bce43fb](https://github.com/ruhulaminrevens/RAR-AI/commit/bce43fb91ef9db77d594fe44f4180ba2cbd4381f), tree `d5695e70cb8e0671f4f418a4817a5e2e646113bc` |
| State at checkpoint | UI code pushed. Documentation and previews pending commit. Consult the branch PR for full-suite results and final merge status. No remote migration or deployment. |

## Scope and decisions

The owner requested a modern, easier bilingual workspace with useful shortcuts. Keep the existing personal chat workflow, member boundaries and app routes. No new dependencies, storage, permissions, provider calls, schema or version change.

Used [RAR AI Project OS v3.1.0](https://github.com/ruhulaminrevens/RAR-AI-Project-OS/tree/2e9ae1a8afbdbd95c481f1be81bca6bbd83ad508) externally for task routing, design, test planning, performance audit and handover. The Node high-risk adoption preview found an existing CLAUDE.md conflict. Preserved local instructions and skipped template installation.

- Shell and navigation in `web/src/app` share the latest 12 sidebar titles with Quick find. Ctrl/Cmd+K or the drawer button opens it. Type to filter, use arrows and Enter to navigate, or Escape to return to the draft. Use History for older chats. Public help has no private search. Agent and Devices stay owner-only.
- In `web/src/features/chat` prompt starters fill an empty composer. Users can edit, clear or send. A file, dictation or existing text hides them. Existing warning checks still run on send.
- Light, dark and system colors in `web/src/styles`, navigation, composer, History, Settings, icons and bilingual copy follow [UI spec](03_UI_Spec.md). Settings, members, provider management, memory and Quick find load on demand.

## Evidence at the UI code revision

- Local Node 26.13 and Chromium with mocked API data. Lint and type checks passed. Unit tests passed 448/448 with offline simulation for two example CLI hosts due to the local network proxy. Integration tests passed 596/596. Worker dry-run and web production build passed.
- Playwright workspace, mobile keyboard, sidebar, accessibility and authentication suites passed 91 checks with 5 platform-specific skips. Includes all 8 new cases in [workspace.spec.ts](../tests/e2e/workspace.spec.ts). Reviewed desktop, mobile, light, dark and Bengali layouts. Physical keyboards and devices still need hands-on acceptance.
- Initial JS gzip from `npm run check:bundle` decreased from 197.2 to 190.1 KiB under the 200 KiB limit. The bundler still flags a large raw chunk. The external Project OS static performance audit remained REVIEW on both runs (22 applicable, 4 pending, 18 unmeasured, 9 inapplicable, no configured receipts). No production timing or load claims.

## Verification and recovery

Recheck the PR head, CI and Security workflows before merge. A clean local run uses the repository commands in [.github/workflows/ci.yml](../.github/workflows/ci.yml). To undo the UI independently, revert the UI code commit above and align the previews. The existing security changes stay on the base. For staging, complete [the separate 0023 procedure](RUNBOOK.md#9-staging-migration-0023) before deploying the Worker.

## Synthetic Playwright previews

![Bengali chat on desktop](ui01/chat-bn.png)

![English dark mode](ui01/chat-dark.png)

![Bengali chat on mobile](ui01/phone-bn.png)
