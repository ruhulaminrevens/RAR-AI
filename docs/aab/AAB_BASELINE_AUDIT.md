# AAB-001 — Baseline and open-task audit

Date: 2026-12-14 (Asia/Dhaka) · Status: **documentation only, proposal track** · Scope: owner-supplied "RAR AAB System — Master Development Blueprint" (planning baseline 2026-12-14) checked against the current repositories.

This file is not an app test, a code review or a release record. It records what the repositories and their trackers say today so that the blueprint can be mapped onto existing work instead of duplicating it. Nothing in [01_PRD.md](../01_PRD.md) to [06_Plan.md](../06_Plan.md) is changed by it; see [AAB_ROADMAP_MAPPING.md](AAB_ROADMAP_MAPPING.md) for the decisions that would change them.

## 1. Locked baselines

| Repository | `main` SHA | Last CI on `main` | Open PRs |
|---|---|---|---|
| RAR-AI | `ba017819bede` (2026-11-13) | CI success on `ba01781` | #58 "Fix flaky T17 E2E test and raise pinned dev tools to clear npm audit" (opened from another work thread, 2026-12-14) |
| RAR-Inbox-AI-Assist | `04ac3082088f` (2026-10-27) | CI and Documentation integrity success on `04ac308` | none |
| RAR-AI-Project-OS | `2e9ae1a8afbd` (2026-12-14, v3.1.0) | RAR OS validation success on `2e9ae1a` | #37 Dependabot `actions/upload-artifact` 4.6.2 → 7.0.2 |
| nabiad (named in the blueprint) | not inspected | not inspected | **not connected to this project**; access must be added before any NABIAD work |

Source: GitHub REST API (`/commits/main`, `/actions/runs?branch=main`, `/pulls?state=open`) read on 2026-12-14.

## 2. RAR-AI task tracker summary (docs/06_Plan.md)

154 task headings parsed; 80 are DONE. Non-DONE work, grouped:

| Group | Tasks | State |
|---|---|---|
| Chat release | T27 | TODO — needs explicit production authorization |
| Agent acceptance and release | T44 (Part B), T45–T52, T94 | T44 BLOCKED on live Service Auth and Agent staging deploy; rest TODO |
| Team Workflow | T53–T66 | all TODO |
| Research specialty | T67–T74 | all TODO |
| Multi-AI Router | T99–T102, T104, T106–T111 | TODO; T105 BLOCKED (live-run trigger); T97, T98, T103 DONE |
| Revision 9 business platform | T112–T123, T44a2 | all TODO; architecture approved 2026-11-10, implementation needs separate approval |
| Mobile UI | T125–T127 | BLOCKED on the owner's Android acceptance |
| Secret protection | T128a–T128c | TODO — pending per-task approval (T128a needs a migration approval) |
| Projects/folders | T124a–T124d | TODO — pending per-task approval |
| Audit Release A | T130–T132, T136 (T133 needs a scoped design approval) | TODO; T130–T132 already approved in the 2026-11-13 register row |
| Post-Release A | T134, T135 | TODO |

Open audit P0 findings (docs/AUDIT_2026-11-13.md): RAR-P0-01 Chat secret egress (T128a–c), RAR-P0-02 Agent/Router dispatch without the P3 gate (T133), RAR-P0-03 Service Auth live validation (owner dashboard step), RAR-P0-04 Windows ↔ Android acceptance (blocked on P0-03).

## 3. RAR-Inbox-AI-Assist summary

PROJECT_STATUS.md (2026-10-28): 1.0.0 release candidate; plugin and extension built and tested; live Groq/Gemini calls verified by the owner. Open in docs/06_Plan.md: G0 live-insert evidence (T0.02, T0.03, T3.04, T3.08), independent security review T4.05, load test T4.07, real-provider quality T4.08, live adapter check T4.09, release and pilot T5.01–T5.07. Gates: AUTH passed, G0 open, G2/G3 pending owner sign-off.

## 4. RAR-AI-Project-OS summary

v3.1.0 "Intelligent Engineering Studio" released 2026-12-14; validation workflow green. The blueprint uses it as governance (testing, QA, security, release evidence). No AAB change is proposed inside this repository.

## 5. Capability matrix against the blueprint

Status keys: **Implemented** (DONE with recorded evidence), **Planned** (tasks exist, not done), **Blocked**, **New** (no existing task; needs an approved scope change).

| Blueprint capability | RAR-AI today | Status |
|---|---|---|
| Cloud chat, free-first providers, paid opt-in with budgets | T09–T12, T83–T87c, T95–T96b | Implemented (staging) |
| Personal memory | T77, T78 (D1, per user) | Implemented |
| Document/image inputs | T80, T81 (browser extraction, no OCR) | Implemented |
| Family members, per-user isolation | T88–T92 | Implemented |
| Windows Companion, pairing, scoped tools, journal, unknown-outcome reconciliation | T28–T43, T44a | Implemented in code; live acceptance Blocked (T44, T45–T47) |
| Data classes and egress gate | T103 | Implemented for Router; Chat/Agent dispatch gap = audit P0-01/P0-02 |
| Capability-aware multi-provider router | T98 done; T99–T111 | Planned |
| Team Workflow (Planner → Worker → Reviewer → Reporter) | T53–T66 | Planned |
| Research with source provenance | T67–T74 | Planned |
| Business workspaces, connector vault, WooCommerce read-only, deterministic metrics, verified report | T112–T123 (Revision 9) | Planned (architecture approved, implementation not) |
| Offline local AI runtime (Ollama, local UI/gateway, SQLite chat) | none; PRD N05 says the app is not offline; ADR01/ADR02 are cloud-only | New |
| Local RAG over document collections | none; PRD non-goals exclude RAG/vector search | New |
| Local/cloud sync with consent and outbox | none | New |
| Durable scheduler and event-driven Ambient AI | none; TRD states no always-on cloud process is assumed | New |
| Generic connector contract (Excel, Tally, GitHub, Gmail, Meta) | T118 covers connections/vault for WooCommerce only; Revision 9 non-goals exclude Meta and external writes | New beyond WooCommerce |
| Inbox AI ↔ RAR-AI gateway | none in either tracker | New |
| NABIAD / Tally read-only pilot | Revision 9 D9-05 allows a nabiad.com WooCommerce read-only check after separate approval; Tally Bridge not designed | New beyond WooCommerce |
| AAB Command Center | Agent task UI (T41–T43) and planned workspace UI (T117) only | New |

## 6. Findings

1. About half of the blueprint is already planned under existing IDs: Router (Phase 03), Agent runtime (Phase 05), connector vault and WooCommerce (Phase 06 start), deterministic business reports (Phase 08), Team Workflow (Phase 10). These must be continued, not re-specified.
2. Four blueprint areas change locked decisions and need owner approval before any design goes into the six documents: offline local runtime, local RAG, Ambient scheduler, and connectors beyond the Revision 9 scope.
3. The blueprint's "department agents" (Finance, Inventory, Sales, …) must map to Team role templates and catalog specialties inside the existing limits (≤ 4 active roles, shared budgets, sequential execution; CLAUDE.md rules 18–23), not to separate always-running agents with their own permissions.
4. The blueprint's lifecycle names (QUEUED, PLANNING, WAITING_FOR_DEVICE, UNKNOWN_OUTCOME, …) overlap existing task states (`waiting_device`, `needs_input`, `reconciliation_required`). Existing names stay; any mapping is documentation only.
5. Phase 01 of the blueprint equals the existing Release A and Agent acceptance work. T130–T132 are already approved; T133 and T128a still need the owner's scoped approvals; RAR-P0-03/04 need the owner at the Cloudflare dashboard and the phone/PC.
6. nabiad is not reachable from this project; it must be connected before AAB-012.
