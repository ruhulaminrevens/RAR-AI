# RAR-AI upgrade plan | 21 December 2026

**Proposed delivery sequence, starting from ac89774.** [Task status and dependencies](06_Plan.md) and the [approval register](APPROVAL_REGISTER.md) govern implementation. This document orders work for review. It grants no new permissions. Follow the project-specific rules and the [Project OS reference](https://github.com/ruhulaminrevens/RAR-AI-Project-OS/tree/5edeb7f03c13b749da3ca65b846a42f94eb623db). One independently testable change per PR.

**First user outcome** — ask in Bangla how much Niramoy collected from customers today excluding Cash & Bank transfers. Show a verified amount, date, exclusions and source. Read it aloud only on request. Until the source is connected, say “ডেটা সংযুক্ত নেই”. Never fill a missing total from memory.

## What is already available

- T77–78 cover personal profile, notes and opt-in use via settings. Check actual settings on the signed-in account. The [technical specification](04_TRD.md) allows a 1,500-character profile, up to 100 notes of 500 characters each and 8,000 characters combined. Do not use notes as a document index or ledger.
- T128a–c and T133 protect sensitive text. Preserve these checks on writes, legacy context and provider calls. Keep Access and app authentication independent from the host.
- Finance [#274](https://github.com/ruhulaminrevens/nabiad/pull/274), SmartDocs [#18](https://github.com/ruhulaminrevens/RAR-SmartDocs/pull/18) and WordPress [#2](https://github.com/ruhulaminrevens/nabiad.com/pull/2) open separate tabs. [Core #65](https://github.com/ruhulaminrevens/RAR-AI/pull/65) adds editable starters. A fragment carries no authorization. No live business data sync follows from these links.
- Main passed [CI](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/50852096891) and [Security](https://github.com/ruhulaminrevens/RAR-AI/actions/runs/50852096886). Staging build, D1 state and signed-in acceptance remain unverified.

## First work queue

| Order | Work and dependency | Evidence required to close |
|---|---|---|
| 1 | QA on synthetic accounts. Run the memory scenarios below against the existing API and a stub provider before changing sync behavior. | Redacted test results with context assertions and no live data |
| 2 | Operator follows [runbook §9](RUNBOOK.md#9-staging-migration-0023). Verify clean main, exact CI, dry run and pending list. Stop on drift. Confirm encrypted backup and restore drill, pre-counts and recovery bookmark before migration. | Worker version, migration record, zero FK violations, one override column, matching counts, Access redirect and signed-in Chat and Memory smoke. Reconcile T112 with actual state, never downgrade to 0022. |
| 3 | Repeat account checks on phone and PC. Complete Android T125–127 and live T44a Service Auth separately. | Record keyboard, scroll, reconnect, denied unpaired client and one approved harmless task with report. Never enable a bypass. |
| 4 | Review gaps and open the smallest eligible implementation PR. Keep existing React PWA, Worker/D1 and Windows Companion. | Link failures to fixes. Separate schema, external access and rollout decisions. |

### Memory acceptance script

Use two independent browser sessions A and B for a test account and isolated account C. Use a fresh conversation for each recall check. Inspect captured model context **only in a local stub**. On staging record pass/fail without raw prompts.

| Case | Action | Expected result |
|---|---|---|
| Save and recall | A explicitly saves a synthetic note “Demo project colour is lilac”. Refresh B and ask about the colour. | B displays one note. Enabled context contains it once. A live model answer alone is insufficient proof. |
| Conflicting edits | Both read revision n. A changes lilac to amber. B submits revision n. | Revision conflict, no silent overwrite. Reload B and confirm amber. |
| Disable | Disable memory and start a new chat. | No note in outgoing context. Re-enabling retains stored notes. |
| Isolation | C opens Memory and requests A's synthetic note using a test fixture ID. Switch B to C. | No A data, stale UI or provider context. |
| Secret guard | Attempt to save a synthetic blocked fixture. | Refused, no write or override. No raw fixture in logs. |
| Delete and recover | Delete the test note. Reconnect B and start a fresh chat. Restore original settings. | No resurrection or new context use. Existing chat transcripts are a separate retention surface. |

## Delivery after baseline

| Track | Smallest useful changes in order | Acceptance and rollback |
|---|---|---|
| Memory and sync | Refresh after focus, account change and reconnect where missing. Show saving, saved, conflict and retry. Suggest a memory only after opt-in, preview and explicit save. | Test two devices, duplicate submissions and offline edits. Disable suggestions and preserve manual notes. |
| Bangla and English voice | Reuse dictation, add push-to-talk, visible listening state, editable transcript, read-aloud and Stop. Prefer local voices. Disclose remote processing before use. | Verify bn-BD availability, denied mic, no voice, interruption and background stop. Fall back to text. No always-on recording. |
| Projects and knowledge | Follow T124a–d after T125 and approvals. Then pilot explicitly selected synthetic PDF, Word and Excel sources. Preview extracted content, reference page or sheet, version and access. | Test revoked access, replaced documents, conflicting sources and malicious text. Exclude stale results immediately. Disable retrieval and purge derived copies under approved retention rules. |
| Business permissions | Follow T112–118 for baseline, tenant membership, authorization, audit and connector storage. Register typed read-only operations. Derive user and workspace server-side on every request. | Deny unknown operations, wrong tenant, revoked membership and expired access before upstream calls. Revoke individual connections independently. |
| Niramoy pilot | Agree receipt status, reversal, return and transfer mapping with Finance. Start with a synthetic service. Require separate approval before a live read. | Reconcile with Finance for the same Dhaka business day. Disable connector on mismatch. No transaction writes. |
| SmartDocs and WooCommerce | Start with count of permitted documents expiring in 30 days, then pending orders and stock using T119–123 and a test store. Scope each connection separately. | Verify date boundaries, restricted categories, pagination, cancellation and revoked access. No original files, addresses or payment details sent to the model. |
| Embedded experience | After authorization, add an accessible side panel on desktop and full-screen mobile view. Show workspace, source, freshness, connection state and privacy controls. | Verify keyboard, Bangla layout, dark mode, logout and screen reader. Keep the current launcher as fallback. Never weaken Access or framing controls. |
| Routines and actions | Opt-in Daily Brief, reminder and task inbox. Start with in-app drafts. Preview recipient, content and impact before any approved action. | Duplicate schedule, retry and expired approval tests. Bind approval to immutable payload. Pause jobs and revoke pending work. Sending and Tally posting remain disabled. |
| Router and devices | Continue T97–111 only at their recorded gates. Evaluate optional local models separately. Keep pairing, revocation, bounded tools and device permissions. | Compare Bangla quality, latency, cost and blocked egress with synthetic inputs. Disable new routes independently. No new paid provider by default. |

### Niramoy acceptance fixture

Use Asia/Dhaka midnight inclusive to next midnight exclusive. Synthetic test only. Two eligible receipts of BDT 1,200 and 800, one BDT 5,000 internal Cash & Bank transfer and a repeated copy of the first receipt must yield **BDT 2,000** across two unique eligible receipts. Exclude by approved transfer classification, not by payment method. A cash-paying customer can still be eligible. Use stable receipt identifiers and integer minor units. If classification or source coverage is uncertain, show an incomplete result and withhold the total. Test a genuine zero separately from outage, stale data and access denial.

The source API calculates the aggregate. Display its value directly with business date, source and last refresh. The explanation must not alter the amount. No automatic movement of company facts into personal memory.

## Release evidence

For each slice record owner, task reference, base and head SHA, changed paths, checks, blocked tests, approval scope, rollback path and result in the PR. Require lint, type checks, affected unit and integration suites, security checks, bundle budget and mobile and desktop flows for UI. Track latency and bundle change against baseline without storing content. Verify staging with a signed-in test account before production. Roll back code using a schema-compatible build per runbook. Never automatically undo a database migration or replay an external action.
