# Revision 9 proposal — Multi-Business & Multi-Client Supervised AI Platform (first stage)

Status: **ARCHITECTURE APPROVED 2026-11-10 with changes (see 01_PRD.md "Confirmed revision9", decisions D9-01…D9-12: audit retention 180 days, test store first, numbers-only without a P2 endpoint, Projects as a near-term proposal); implementation not approved, nothing implemented.** Originally: Prepared 2026-11-10 (Asia/Dhaka) on the owner's order of 2026-11-09 (Priority 3). It changes no code, migration or deployment, and it does not yet edit the six architecture documents: section 12 lists the exact edits that would be made to them **after** the owner approves. Implementation needs a separate approval (Priority 4).

Inputs used as candidate material, not as facts: the 2026-11-09 audit ("RAR AI Master Plan", audited SHA a59ce61b), the 2026-11-09 Implementation & Engineering Guide, the 2026-11-10 Technical Implementation Proposal (Projects, chat actions, export, work dashboard), and ideas from Hermes Agent and Teamily discussed on 2026-11-09/10. Where they conflict with locked decisions, section 3 says so and asks the owner.

---

## বাংলায় সারসংক্ষেপ

- **লক্ষ্য:** RAR-AI-কে নতুন করে না বানিয়ে ধাপে ধাপে বাড়ানো, যাতে আপনার নিজের ব্যবসাগুলো (এবং পরে client-দের ব্যবসা) আলাদা আলাদা "workspace"-এ থাকে, প্রত্যেকটার data, অনুমতি, খরচ আর রিপোর্ট আলাদা থাকে।
- **Revision 9-এর প্রথম ধাপে শুধু এটুকু:** (১) tenant/workspace ভিত্তি, (২) আপনার নিজের একটি ব্যবসার workspace, (৩) WooCommerce থেকে **শুধু পড়া** (order, sales, product), (৪) code দিয়ে হিসাব করা, উৎসসহ যাচাই করা business report, (৫) security ও acceptance test। কোনো post, reply, ad বদল, website বদল বা client account এই ধাপে নেই।
- **যা অক্ষত থাকবে:** এখনকার Chat, স্মৃতি, ফাইল, পরিবারের সদস্য, Agent, PC companion, paid নিয়ম — সবকিছু। পরিবারের প্রত্যেকের chat তাঁর নিজের "personal" জায়গায় থাকবে; কোনো ব্যবসার workspace কখনো নিজে থেকে কারো ব্যক্তিগত chat দেখবে না।
- **Database:** শুধু নতুন table যোগ হবে; এখনকার কোনো table নতুন করে বানানো বা মোছা হবে না। আগে backup, তারপর migration, তারপর row count মিলানো।
- **আপনার সিদ্ধান্ত লাগবে:** অংশ ৩-এ ৯টি locked নিয়ম বদলের প্রস্তাব, আর অংশ ১৪-এ ১২টি প্রশ্ন (প্রতিটিতে আমার সুপারিশ আছে)। "অনুমোদন দিলাম" বললে প্রথমে ছয়টি document হালনাগাদ হবে, তারপর task-গুলো একে একে।

---

## 1. Scope of Revision 9 (first stage only)

The owner's vertical slice (2026-11-09): **Multi-Tenant Foundation → One Owned Business Workspace → Read-Only WooCommerce → Verified Business Report → Security & Acceptance Tests.**

In scope (proposed requirements R44–R51, section 12):

| ID | Capability | Boundary |
|---|---|---|
| R44 | Tenants and business workspaces | Personal tenant per person (existing data), one "own business" tenant for the owner with ≥ 1 business workspace; client tenants are modelled but **disabled** |
| R45 | Server-side tenant context on every new route | Membership + role + workspace + asset checks; deny by default; 404 for foreign IDs |
| R46 | Roles and conditions (RBAC + ABAC) | Initial roles: tenant owner, business admin, analyst, approver; action tiers A0–A5; only A0–A2 enabled in this stage |
| R47 | Asset registry and connections | Assets (a WooCommerce store first) bound to one tenant/workspace; encrypted credential reference; scope set; health; revoke |
| R48 | Read-only WooCommerce connector | Orders, refunds, products, stock; read permission only; no write key accepted |
| R49 | Verified business report | Every number computed by code from stored snapshots with source, time range, timezone, currency and freshness; model text only explains |
| R50 | Audit events | Append-only metadata (who, what, which resource, decision, time); never secrets or content |
| R51 | Unified egress for business data | Business data is P2 by default; reaches only an approved endpoint (T103 gate), P3 never |

Explicitly **not** in Revision 9 (later revisions, each needing its own approval): Meta (Facebook Pages, Instagram, Messenger, WhatsApp), Ads Manager and Google Ads, GA4/Search Console, any external write (publish, reply, price/stock edit, budget change), client onboarding and client portal, Chrome/Edge browser agent, file library/RAG, personal Projects/folders, multi-agent group chat.

## 2. What exists today (verified on `main`, 2026-11-10)

- Identity: Cloudflare Access + server-verified JWT; `owners` = users table (one owner + up to 10 members, ADR11); `owner_id` columns mean "the signed-in person", not "tenant owner".
- Data: D1, migrations 0001–0022; per-person rows (conversations, turns, attachments, memories, settings, usage, paid tables); Agent tables 0012–0015 (devices, pairing, tasks, steps, approvals, events, reports); router tables model_catalog (0018), egress_records (0019), model_evaluations (0020); paid caps (0021); Workers AI provider (0022).
- Security primitives to reuse: approvals bound to action hashes (ADR06, T31), fenced task leases, journal/reconciliation (T38/T39), data classes P0–P3 + egress gate (T103, not yet wired into plain Chat), key vault AES-256-GCM (ADR10), revision/CAS everywhere, owner-only admin routes.
- Compatibility traps (from the audit, confirmed): Agent `workspace_id` is a **folder on a PC**, not a business workspace — the new concept is named `business_workspace` and never reuses that column; `owner_id` must not silently become "tenant owner" in joins.

## 3. Impact on locked decisions (each needs explicit owner approval)

| # | Locked today | Proposed change | Why | Risk / mitigation |
|---|---|---|---|---|
| L1 | ADR01: app "for one owner"; PRD non-goals list "teams" and "billing" | Add a tenant layer: personal tenants + one own-business tenant now; client tenants modelled but disabled | Owner direction 2026-11-09 | Complexity → additive tables, new routes only, old routes unchanged |
| L2 | ADR11: one owner + ≤ 10 invited members; "no organisation/team product" | Keep ADR11 for Chat; business roles come from tenant memberships, not from Access groups; Access stays the only sign-in gate | Same | Role confusion → a member's family role never grants a business role |
| L3 | PRD non-goal: "public posting/messaging" | Unchanged in Revision 9 (read-only); recorded as future A3 actions that require approval | — | None now |
| L4 | CLAUDE.md rule 7: "scope every query to the signed-in user" | Business routes scope to (tenant, workspace, asset) after membership check; personal routes keep per-user scope | Business data is shared by role, not by person | Leakage → composite keys, shadow authorization, cross-tenant test matrix |
| L5 | ADR11 quota: one account-wide free pool | Free pool stays account-wide (unchanged). Paid budgets/caps (ADR10 + T87b) get an optional tenant dimension later (audit D14) | Clients must never spend the owner's paid budget | Proposal: no paid use from business workspaces in Revision 9 |
| L6 | T103: P3 blocking not wired into plain Chat | Wire the egress gate into business routes from the start; plain Chat P3 blocking stays a separate owner decision (Q11) | Business data is P2 | Silent egress → gate before any business prompt |
| L7 | Agent tables are per person | Unchanged; a later revision may link tasks to a workspace (`project_task_links`-style) without widening device permissions | — | None now |
| L8 | ADR12 Router is free-only for tickets until T109 | Unchanged; business reports use free models only unless the owner approves a P2-capable paid endpoint | Cost and data class | — |
| L9 | No external business connectors (PRD scope) | Add one read-only connector (WooCommerce) with an encrypted credential and read scope only | Vertical slice | Credential leak → ADR10 vault, write keys refused, revoke path |

## 4. Target model (first stage)

```
Platform (operator)
└── Tenant  (type: personal | own | client[disabled])
    ├── Membership (principal = existing owners.id, role, status)
    └── Business workspace (own tenant only in Revision 9)
        ├── Asset (woocommerce_store; later pages, ad accounts …)
        │   └── Connection (provider, credential_ref → encrypted vault row, scopes, health, revoked_at)
        ├── Metric snapshots (code-computed, source + freshness)
        └── Reports (deterministic numbers + model narrative)
Audit events (every tenant/workspace/asset/connection action, metadata only)
```

- **Personal tenants:** one per existing person, created by backfill; existing Chat/Agent rows are **not** moved or rewritten — personal routes keep reading by `owner_id` exactly as now. The personal tenant exists so later features can attach to it without touching Chat.
- **Own-business tenant:** one, owned by the owner; business workspaces (e.g. Nabiad, SUNMARK) are created by the owner in the UI.
- **Request context** for every new `/api/v1/t/:tenant/...` route: verified principal → active membership in that tenant → role → workspace in that tenant → asset in that workspace → action allowed for role + conditions → data class allowed. Missing any step: 404 (unknown/foreign) or 403 (known but not permitted, own tenant only).

## 5. Permissions (RBAC + ABAC)

Roles in Revision 9: **tenant_owner** (everything in the tenant, manage members/connections), **business_admin** (assigned workspaces: assets, reports, connections request), **analyst** (read reports and snapshots), **approver** (approve A3+ actions in assigned workspaces — unused until writes exist). Family members get no business role unless the owner adds one.

Action tiers (from the audit, adopted): A0 public research, A1 authorized read, A2 draft/report — automatic within quota; A3 publish/reply/write — action-bound approval; A4 spend/credential/scope change — step-up + approval + cap; A5 irreversible delete/admin elevation — unavailable by default. **Revision 9 enables A0–A2 only**; connecting or revoking a store is an owner-only admin action with a confirmation, audited.

Conditions checked on every action: tenant active, membership active, workspace in tenant, asset in workspace, connection valid and not revoked, capability in the connection's scope set, data class allowed for the destination, budget/quota.

## 6. Data classes and egress

Business data (orders, customers, revenue) is **P2** by default; customer personal fields (name, phone, address, email) are **never sent to a model** — the report pipeline sends only aggregated numbers and product names unless the owner marks a field otherwise. P2 reaches a model only through the T103 gate with an approved endpoint whose retention policy is recorded and dated. Free providers that may use inputs for training (e.g. Gemini free tier) are not P2-approved. If no P2-approved endpoint is configured, the report shows the deterministic numbers without an AI narrative.

## 7. WooCommerce read-only connector (gate first)

To be verified on official WooCommerce documentation in the gate task (not assumed here): REST API base path and version, authentication with consumer key/secret over HTTPS, key permission levels (Read / Write / Read-Write), the endpoints for orders, refunds, products and reports, pagination and rate behaviour, and timezone/currency fields. Design intent: the owner creates a **Read** key in WooCommerce; RAR-AI stores it only through the ADR10 vault (AES-256-GCM, never shown again except the last four characters), refuses a key that the store reports as write-capable if that can be detected, calls only allowlisted GET endpoints at the store's verified HTTPS origin, never follows redirects to another origin, pages within fixed limits, and records a connection health check. The store origin must be HTTPS and public (same private-address checks as T36).

## 8. Verified business report

- Snapshots: `metric_snapshots` store, per asset and date range, the computed figures (orders, gross sales, refunds, net sales, average order value, top products, low stock) with timezone, currency, source endpoint list, retrieval time, record counts and a SHA-256 of the canonical input set.
- Report: numbers come only from code with references (snapshot ID, metric, range); the model may write an explanation that cites those references and is labelled as AI text; a check rejects any number in the narrative that does not appear in the snapshot (reuses CLAUDE.md rule 28 and ADR08 provenance).
- Freshness and gaps: stale data, partial pages, refunds after the range and timezone boundaries are shown, never hidden.

## 9. Research verification, Router, cost

- Research: unchanged ADR08 (source hashes, retrieval time, claim-to-source refs); business reports may cite public sources only through it.
- Router (ADR12): unchanged; business tasks are tickets with data class P2.
- Cost: Revision 9 uses free models only for business reports; a later decision may add per-tenant paid budgets (audit D14) on top of ADR10/T87b.

## 10. Audit log

`audit_events` (append-only): id, tenant_id, principal_id, action (enum), resource_type, resource_id, decision (allowed/denied), reason code, correlation (request ID), created_at. No content, no secrets, no customer fields. Retention proposal: 400 days; export by the tenant owner. Denied cross-tenant attempts are recorded.

## 11. Schema and migration impact

Additive tables only (numbers from 0024, since 0023 is used by T128a; exact DDL is written in the implementation tasks):

| Table | Key columns | Notes |
|---|---|---|
| tenants | id, type CHECK(personal, own, client), name, status, created_by, created_at, revision | client rows refused by the application until enabled |
| tenant_memberships | tenant_id FK, principal_id FK owners, role CHECK, status, revision; UNIQUE(tenant_id, principal_id) | |
| business_workspaces | id, tenant_id FK, name, timezone, currency, status, revision; UNIQUE(tenant_id, id) | composite key for child FKs |
| assets | id, tenant_id, workspace_id, asset_type CHECK('woocommerce_store'), external_id, display_name, status; FK (tenant_id, workspace_id) | UNIQUE(asset_type, external_id) across tenants (one store, one tenant) |
| connections | id, tenant_id, asset_id, provider CHECK('woocommerce'), key_record_id → vault table, scopes_json, health, checked_at, revoked_at, revision | credential never in this row |
| connector_keys | same shape as provider_keys (ciphertext, iv, last4), bound to connection | additional data = tenant|connection|record |
| metric_snapshots | id, tenant_id, asset_id, range_start, range_end, timezone, currency, metrics_json, sources_json, input_sha256, retrieved_at | |
| audit_events | as section 10 | append-only (no UPDATE/DELETE route) |

Backfill (one migration, after the tables): one personal tenant + owner membership per existing person; one own-business tenant with the owner as tenant_owner. **No existing table is rebuilt, no existing row changes.** Rollback: the new tables can be ignored by older code; Time Travel bookmark + encrypted backup before applying (RUNBOOK process). Backup/export: the personal JSON export is unchanged; the operator backup includes the new tables; a schema version is added to the operator backup report.

Migration steps: backup drill → row counts → apply 0024+ on local, then staging → row counts equal for all existing tables, new table counts as expected → `PRAGMA foreign_key_check` empty → shadow authorization (new policy decisions logged, not enforced) on the new routes → enforce.

## 12. Proposed edits to the six documents (made only after approval)

1. **01_PRD.md** — new section "Revision 9 — Multi-business supervised platform (first stage)": vision paragraph, personas (owner as business operator, analyst, future client approver), R44–R51 with acceptance criteria, non-goals for Revision 9 (section 1), metrics (zero cross-tenant reads in the test matrix; report numbers 100 % code-derived), risks (audit RK-01…RK-12 subset), and the L1–L9 decisions recorded as approved.
2. **02_AppFlow.md** — routes `/w` (workspace list), `/w/:workspace` (overview, reports, assets), `/w/:workspace/assets/:asset` (connection health), owner admin `/settings/tenants`; flows: create workspace, connect WooCommerce store (read key), run report, revoke connection, denied access; states for stale/partial data.
3. **03_UI_Spec.md** — sidebar "Business" group under Chat/Agent (owner and assigned roles only), workspace switcher, report view (number cards with source/freshness chips, AI narrative block labelled), connection status badges, revoke confirmation; existing tokens only.
4. **04_TRD.md** — ADR13 "Tenants and business workspaces": request context, route prefix, role/condition evaluation, error mapping, shadow mode; ADR14 "Connections and connector vault" (reuses ADR10 crypto); ADR15 "WooCommerce read-only connector" (after the gate); ADR16 "Deterministic business reports"; changes to ADR01/ADR11 per L1/L2; egress rules per section 6.
5. **05_Schema.md** — tables of section 11 with full constraints, authorization matrix rows, retention, backfill and rollback.
6. **06_Plan.md** — Milestone T (tasks of section 13), traceability matrix R44–R51, gates G00–G12 mapping.

## 13. Proposed task breakdown (IDs provisional)

Each task: own branch and PR, acceptance criteria, unit/integration/e2e evidence, rollback note.

| ID | Task | Depends on | Acceptance / evidence | Rollback |
|---|---|---|---|---|
| T112 | Baseline lock (G00): SHA, CI, test counts, staging migration level, backup drill result recorded | owner deploy of 0021–0022 | Plan entry with evidence | — |
| T113 | WooCommerce gate: official docs read and dated; decision record | T112 | TRD gate register | — |
| T114 | Schema: tenants, memberships, workspaces + backfill (0024–0025) | T112 | Row parity, FK check, populated-DB migration test | ignore tables; Time Travel |
| T115 | Tenant request context + authorization helper (shadow then enforce) | T114 | Cross-tenant matrix: every new route × foreign IDs → 404, no writes | feature flag off |
| T116 | Audit events | T114 | Append-only; denied attempts logged; no content | ignore table |
| T117 | Workspace UI + admin (create/rename/archive workspace; memberships owner-only) | T115 | e2e desktop/mobile, axe | hide behind flag |
| T118 | Assets, connections, connector vault (encrypted read key, last4, revoke) | T115, T113 | Key never returned/logged; write key refused; revoke stops calls | revoke + flag |
| T119 | WooCommerce read-only client (mocked upstream in CI) | T118 | Pagination, timezone, refunds, private-address and redirect refusal | flag |
| T120 | Metric snapshots (deterministic computations) | T119 | Fixture stores → exact figures; input hash stable | ignore table |
| T121 | Verified report (numbers + optional AI narrative through the egress gate) | T120 | Narrative number check; P3/customer fields never sent | narrative off |
| T122 | Security & acceptance suite (G01–G05, G07, G10) | T121 | Isolation, auth, egress, injection, recovery, metric accuracy | — |
| T123 | Live staging with the owner's own store and a Read key (G11) | T122 + owner | Owner-attended report; evidence kept | revoke key |

## 14. Decisions requested from the owner (recommendation first)

1. Approve L1–L9 (section 3)? — *Recommend yes.*
2. Business workspaces only inside one own-business tenant for now; client tenants disabled? — *Recommend yes.*
3. Family members get no business access unless you add them by role? — *Recommend yes (audit D09).*
4. First connector WooCommerce read-only, nothing else in Revision 9? — *Recommend yes (your order).*
5. Which store first (e.g. sunmark.com.bd or nabiad.com)? — *Your choice; a test/staging store is safest.*
6. Customer personal fields never sent to any AI model? — *Recommend yes.*
7. Business reports: free models only, and AI narrative only with a P2-approved endpoint (otherwise numbers only)? — *Recommend yes.*
8. Audit retention 400 days? — *Recommend yes.*
9. Personal "Projects/folders" (2026-11-10 proposal) deferred to a later revision? — *Recommend yes; business workspaces come first.*
10. Chat long-press/⋯ menu and keyboard/scroll fixes from the 2026-11-10 screenshots handled as small Priority 1 UX tasks outside Revision 9? — *Recommend yes.*
11. Block P3 (passwords, card numbers) in plain Chat too, with a clear message? — *Recommend yes, as its own small task.*
12. "@assistant" presets (Teamily idea) and learned skills with approval (Hermes idea) as candidates for a later revision? — *Recommend yes, not now.*

## 15. Status at a glance

| Item | Status |
|---|---|
| Chat, memory, files, export, members, paid with caps, four free providers | Implemented (T01–T96b; staging migration 0021–0022 pending the owner's deploy) |
| Agent and Windows companion | Implemented in code; T44 Part B blocked on Agent deployment gates (RUNBOOK §6, needs Access bypass approval) |
| Router (Milestone R) | Partly implemented (T97, T98, T103); T105 blocked on a live run; rest TODO |
| Revision 9 (this document) | **Proposed**, awaiting approval |
| WooCommerce API details, Meta/Ads permissions, client legal terms | **Unverified**; checked in gate tasks before any code |
