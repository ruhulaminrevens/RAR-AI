# AAB-002 — Blueprint to task mapping and decision list

Date: 2026-12-14 (Asia/Dhaka) · Status: **proposal, not approved** · Inputs: owner-supplied AAB Master Development Blueprint (2026-12-14), [AAB_BASELINE_AUDIT.md](AAB_BASELINE_AUDIT.md).

Rule for this track: existing task IDs (Txxx) stay the source of truth for anything already planned. AAB IDs are an umbrella over them. A new Txxx task is created in [06_Plan.md](../06_Plan.md), and the six documents are updated, only after the owner approves the matching decision below (CLAUDE.md rule 4).

## 1. Blueprint phases → existing work

| Blueprint phase | Existing tasks | Gap that needs new scope |
|---|---|---|
| 01 Foundation completion | RAR-AI: T128a–c, T133, T130–T132, T131, T136, T44a live G-A1–G-A6, T44 Part B, T45–T52, T125–T127 acceptance. Inbox: G0, T4.05, T4.07–T4.09, T5.01–T5.07 | none |
| 02 Offline local runtime | — | D-AAB-02 |
| 03 Hybrid router | T98, T103 done; T99–T102, T104–T111 | local engine as a provider class and availability-based routing (part of D-AAB-02) |
| 04 Unified memory and knowledge | T77, T78 done (personal memory) | local RAG and sync: D-AAB-03 |
| 05 Universal agent runtime | T28–T43 done; T44–T52 | none for the first stage; extra Companion actions go through ADR06 tool registration |
| 06 Connector framework | T118, T113, T119 | connectors beyond WooCommerce read-only: D-AAB-05 |
| 07 Autonomous Inbox AI | Inbox 06_Plan.md G0–G3 | RAR-AI ↔ Inbox gateway: D-AAB-06 |
| 08 NABIAD read-only BI | T120, T121, T123 (nabiad.com check after separate approval) | nabiad repo access, Tally Bridge: D-AAB-07 |
| 09 Ambient AI engine | — | D-AAB-04 |
| 10 Multi-agent workflows | T53–T66, T67–T74 | department role templates within existing limits: D-AAB-08 |
| 11 AAB Command Center | T41–T43, T117 | D-AAB-09 |
| 12 Production hardening | T27, T52, T66, T74, T110, T122; Project OS governance | none |

## 2. AAB task register → Txxx

| AAB ID | Scope | Maps to | Next action | Approval needed |
|---|---|---|---|---|
| AAB-001 | Baseline and open-task audit | this PR | owner review | — |
| AAB-002 | Blueprint/task mapping | this PR | owner review | D-AAB-01 |
| AAB-003 | Existing P0 closure | T128a–c, T130–T133 | Code and automated checks in #59, #61 and #62. Verify live schema and deployment separately. | T128a staging migration and deployment |
| AAB-004 | Windows Companion live acceptance | T44a G-A1–G-A6, T44 Part B, T45–T47 | owner dashboard step (RUNBOOK §6) | owner-attended live configuration |
| AAB-005 | Offline AI proof of concept | new (after D-AAB-02); spec: [AAB-005_OFFLINE_AI_POC_SPEC.md](AAB-005_OFFLINE_AI_POC_SPEC.md) | harness code written 2026-12-24 (owner's "Build here"); run on the owner's PC after Release A P0s or the owner's earlier OK | the owner's own Ollama install and the run |
| AAB-006 | Local runtime integration | new | — | D-AAB-02 |
| AAB-007 | Hybrid router | T99–T111 + local engine extension | continue Milestone R after Release A | D-AAB-02 for the local part |
| AAB-008 | Local memory and secure sync | new | — | D-AAB-03 |
| AAB-009 | Agent runtime enhancement | T48–T52 | after AAB-004 | — |
| AAB-010 | Connector SDK | T118 + new | — | D-AAB-05 |
| AAB-011 | Inbox AI integration | new | — | D-AAB-06, Inbox G2 |
| AAB-012 | NABIAD read-only pilot | T112–T123 + new | connect nabiad repo | Revision 9 implementation approval, D-AAB-07 |
| AAB-013 | Ambient scheduler | new | — | D-AAB-04 |
| AAB-014 | Multi-agent workflows | T53–T66, T67–T74 | — | D-AAB-08 |
| AAB-015 | AAB Command Center | T117 + new | — | D-AAB-09 |
| AAB-016 | Full-system acceptance | T27, T52, T66, T110, T122 | — | deployment authorizations |

## 3. Decisions for the owner

| ID | Decision | Why it needs approval | Recommendation |
|---|---|---|---|
| D-AAB-01 | Adopt the blueprint as an umbrella track in `docs/aab/` over existing tasks | changes planning order | Approve; no new repository (blueprint §02) |
| D-AAB-02 | Add an offline local AI runtime (Ollama on the owner's PC) and local engines in the Router | changes ADR01/ADR02/ADR04 and PRD N05 ("app is not offline") | Approve a proof of concept only (AAB-005) after Release A P0s; integration after its results. 2026-12-14: ADR, design and PoC spec approved and written ([D-AAB-02_LOCAL_AI_RUNTIME_ADR.md](D-AAB-02_LOCAL_AI_RUNTIME_ADR.md)); runtime not approved |
| D-AAB-03 | Local document knowledge (RAG) and local/cloud sync | PRD non-goal "RAG/vector search over document collections" | Cloud notes with word matching approved by the owner 2026-12-23 and built as T151 (no customer or money data); notes the owner shares answer the site bots' open questions (T152). Local RAG and sync: defer until AAB-005 shows usable local quality |
| D-AAB-04 | Always-on scheduler for Ambient AI | TRD assumes no always-on cloud process; needs a host that stays on | Defer to after the first business pilot |
| D-AAB-05 | Connectors beyond WooCommerce read-only (Excel, Tally, GitHub, Gmail) | Revision 9 non-goals; PRD non-goal "unreviewed MCP servers" | One connector at a time, read-only first |
| D-AAB-06 | RAR-AI ↔ Inbox AI Assist gateway | crosses two products' auth and privacy models | Defer until Inbox G2 pilot passes |
| D-AAB-07 | nabiad repository access and Tally Bridge | repository not connected; financial data | Connect the repo read-only first; no posting ever in the pilot |
| D-AAB-08 | Department agents as Team role templates and specialties | must respect ≤ 4 roles, shared budgets, sequential runs | Approve as templates, not as separate agents |
| D-AAB-09 | Command Center inside RAR-AI web app | new UI area; UI spec tokens must be extended | Decide after AAB-012 |

## 4. Recommended order

1. AAB-003: use the [0023 runbook](../RUNBOOK.md#9-staging-migration-0023) after explicit authorization. Keep the live status unverified until evidence is recorded.
2. AAB-004: owner-attended Service Auth and Windows ↔ Android acceptance.
3. AAB-005: offline proof of concept on the owner's PC, if D-AAB-02 is approved.
4. First business pilot: Revision 9 (AAB-012, WooCommerce test store) or Inbox integration (AAB-011), chosen after steps 1–3.

No runtime code, migration, dashboard change or deployment is part of this document.

## 5. Candidate ideas from outside reviews

Ideas the owner sent for review. Each is input only: none is approved, none changes a locked decision, and each needs its own owner decision before any task is created.

| Idea | Source | Fits | Limits that stay |
|---|---|---|---|
| Learned skills: the agent drafts a reusable step list after a task; the owner approves it before it is used again | Hermes Agent (reviewed 2026-11-09 and 2026-12-24, [PAID_API_FEASIBILITY.md §6](../PAID_API_FEASIBILITY.md#6-hermes-asked-on-2026-11-09)) | AAB-009 / AAB-014, REVISION9_PROPOSAL question 12 | ADR06 typed tools only; a skill never adds a tool, scope or permission |
| Notify-only Telegram channel for task results | Hermes Agent video, 2026-12-24 | AAB-015 or a later notification task | No commands from Telegram, no external-message tool (CLAUDE.md rule 16); P2/P3 content never sent |
| Scheduled jobs in plain words | Hermes Agent video, 2026-12-24 | AAB-013 | D-AAB-04 stays deferred until after the first business pilot |
