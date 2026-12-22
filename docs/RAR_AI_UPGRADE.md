# RAR-AI upgrade plan | 21 December 2026

**Proposed delivery sequence, starting from ac89774.** [Task status and dependencies](06_Plan.md) and the [approval register](APPROVAL_REGISTER.md) govern implementation. This document orders work for review. It grants no new permissions. Follow the project-specific rules and the [Project OS reference](https://github.com/ruhulaminrevens/RAR-AI-Project-OS/tree/5edeb7f03c13b749da3ca65b846a42f94eb623db). One independently testable change per PR.

**First user outcome** — ask in Bangla how much Niramoy collected from customers today excluding Cash & Bank transfers. Show a verified amount, date, exclusions and source. Read it aloud only on request. Until the source is connected, say “ডেটা সংযুক্ত নেই”. Never fill a missing total from memory.

## Using the web changes · 22 December 2026

These features require a build containing T137, T140 and T141. Staging deployment and signed-in checks remain outstanding.

- **Save and check a note.** Use Save to memory on a chat turn. Review the draft, then save. Review memory opens your Memory settings. Undo asks before deleting a newly created note. Undo is unavailable on a replay and cannot delete a newer revision. The original chat remains.
- **Find a note from another session.** Open Settings → Memory on the same account. Search the notes, or refresh when idle. Returning focus and reconnecting also reload the list and settings. Finish any active edit first. There is no continuous push or offline write queue. Enable Memory to allow saved context in future chats.
- **Listen.** Choose Read answer aloud on a completed answer. Stop, start dictation or leave the tab to end playback. A matching local Bengali or English voice is required. Text stays visible when the device lacks a voice.
- **Keep a passage.** Under Settings → Memory, choose a personal PDF with a text layer, DOCX, XLSX, TXT, MD or CSV file. Search within the extracted sections and review the draft. Its source label includes a filename and extracted section number. Page and sheet citations are unavailable. Close file releases the preview but keeps your draft. Check and edit the text before saving. Clear the draft to discard it. Retry an unchanged draft after a lost response without creating a second note in that view.

Only the saved note enters the existing personal memory store. It is a snapshot and does not follow later edits or access changes to the source. Keep private business files and untrusted instructions out of personal notes. The business launchers do not grant data access.

## Original baseline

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

## Jarvis reference review · 21 December 2026

These are design proposals for the tracks above. No external runtime, plugin, account or code is required. Review pinned source and license terms again before any reuse. Evidence below comes from reading source and documentation, not running those products.

| Reference | What to use in RAR-AI | What to leave out |
|---|---|---|
| OpenJarvis · [morning digest](https://github.com/open-jarvis/OpenJarvis/blob/6b870bf26089bb4d10f1151cd9c0a593bf2550ca/src/openjarvis/agents/morning_digest.py) and [test](https://github.com/open-jarvis/OpenJarvis/blob/6b870bf26089bb4d10f1151cd9c0a593bf2550ca/tests/agents/test_morning_digest.py) · [Apache-2.0](https://github.com/open-jarvis/OpenJarvis/blob/6b870bf26089bb4d10f1151cd9c0a593bf2550ca/LICENSE) | Give each brief a configured set of sources. Build a dated text report first and offer speech separately. | Never silently omit an unavailable finance source. Mark the section incomplete and suppress dependent totals. |
| GauravSingh9356 · [voice commands](https://github.com/GauravSingh9356/J.A.R.V.I.S/blob/a1227a79bc8d27bf9a8369830c977f493418b9b5/jarvis.py) · [MIT](https://github.com/GauravSingh9356/J.A.R.V.I.S/blob/a1227a79bc8d27bf9a8369830c977f493418b9b5/LICENSE) | Short Bangla and English shortcuts for Help, Read aloud and Stop. Show the recognized text and allow correction. | A phrase match must never authorize email, shutdown or desktop control. |
| PersonalJarvis · [memory layers](https://github.com/martiroca06/PersonalJarvis/blob/34dc91e699ee80ce6bf3b59ceff309ca5c97098f/docs/product/knowledge-and-sharing/wiki-and-memory.md) and [runtime tests](https://github.com/martiroca06/PersonalJarvis/blob/34dc91e699ee80ce6bf3b59ceff309ca5c97098f/tests/unit/agent_runtimes/test_runtime_gateway.py) · [Apache-2.0 at reviewed revision](https://github.com/martiroca06/PersonalJarvis/blob/34dc91e699ee80ce6bf3b59ceff309ca5c97098f/LICENSE) | Keep temporary conversation, user-approved preferences and source-backed knowledge distinct. Show why a note was retrieved and let its owner correct or forget it. | No passive screen history, automatic wiki writes, shared agent secrets or mixing company data with personal notes. |
| RustamovAkrom · [voice interruption](https://github.com/RustamovAkrom/JARVIS/blob/539fd36b373c12da3dfe6ca63daf4600788f45ed/main.py) and [background tool policy](https://github.com/RustamovAkrom/JARVIS/blob/539fd36b373c12da3dfe6ca63daf4600788f45ed/core/tasks/security.py) · [MIT](https://github.com/RustamovAkrom/JARVIS/blob/539fd36b373c12da3dfe6ca63daf4600788f45ed/LICENSE) | Stop playback immediately and discard queued audio. Recheck the permitted operation on every scheduled run. | Do not inherit external tool lists. Background tasks cannot write files, drive the desktop or grant themselves access. |
| [The Blockchain Coders project](https://www.theblockchaincoders.com/sourceCode/build-your-own-jarvis-ai-connect-150+-apps-voice-control-and-automate-everything) and [video](https://www.youtube.com/watch?v=YCkVtEoWYU8) | Use a searchable Connections screen with purpose, permission, last successful refresh, test and disconnect. | The advertised 150+ integrations are not a verified inventory. Source, terms, operating cost and Bengali support are unverified. No dependency or purchase. |
| OpenUltron · [router](https://github.com/codeWithNitish01/OpenUltron/blob/86bf7b6afbaef9d72c3f4f386b1641b72f919f28/src/ultron/server/cloud_router.py) and [model selection tests](https://github.com/codeWithNitish01/OpenUltron/blob/86bf7b6afbaef9d72c3f4f386b1641b72f919f28/tests/server/test_cloud_router.py) · [Apache-2.0](https://github.com/codeWithNitish01/OpenUltron/blob/86bf7b6afbaef9d72c3f4f386b1641b72f919f28/LICENSE) | Show how speech, model inference and speech output are handled separately. Test local and cloud model names that look alike. | A local microphone pipeline does not guarantee local inference. No silent cloud fallback, screen observation, voiceprint or replacement runtime. |
| Javis OS · [memory receipts](https://github.com/blogminhquy/javis-os/blob/3abeadd2ff2982d228cda7b5735c298a9e0c9ca5/server/memory_receipt.py) and [memory controls](https://github.com/blogminhquy/javis-os/blob/3abeadd2ff2982d228cda7b5735c298a9e0c9ca5/server/memory_control.py) · [MIT](https://github.com/blogminhquy/javis-os/blob/3abeadd2ff2982d228cda7b5735c298a9e0c9ca5/LICENSE) | Show a small confirmation beside the originating message after a verified save. Offer review and undo for a newly created note. | Never parse a model message as proof of a database write. Do not store hidden copies of note text or retain deletion fingerprints by default. |
| Ethan Rogers' JARVIS · [notification scenarios](https://github.com/ethanplusai/jarvis/blob/16e37bd801eb797798e02540665f8b3804b0fe14/tests/test_announcements.py) and [unavailable voice scenarios](https://github.com/ethanplusai/jarvis/blob/16e37bd801eb797798e02540665f8b3804b0fe14/tests/test_needs_you_notification.py) · [custom license](https://github.com/ethanplusai/jarvis/blob/16e37bd801eb797798e02540665f8b3804b0fe14/LICENSE) | Independently design an inbox that separates decisions waiting for a human from routine completions. Group nonurgent results. | Personal/non-commercial license with separate commercial terms. No code, media, persona or runtime reuse. No paid Claude Code or voice subscription required by this plan. |

### First proposed UI slice — verifiable saves

The current [chat page](../web/src/features/chat/ChatPage.tsx) already acknowledges a save. [Memory settings](../web/src/features/memory/MemoryPage.tsx) handle conflicts. Extend the [existing synthetic tests](../tests/e2e/memory.spec.ts) before changing this flow. This is a proposal, not a claim of live support.

1. Keep the editable confirmation dialog and both sensitive-data guards. Show “সেভ হচ্ছে…” while awaiting the server. On a confirmed new note show “স্মৃতিতে রাখা হয়েছে” with Review and Undo. Do not show “সিঙ্ক হয়েছে” merely because one device saved it.
2. Use the returned note ID and revision, scoped to the signed-in user and current view. Offer Undo only for a confirmed fresh creation. A replay, uncertain response or missing revision offers Review instead. Never match notes by their text.
3. For Undo, explain that the saved note will be removed, not the original chat. Use the existing revision-checked delete after confirmation. On conflict reload and preserve the newer edit. Clear transient controls on sign-out, account switch or navigation. No persistent transcript metadata or schema change in this slice.

| Synthetic test | Required outcome |
|---|---|
| Model says “মনে রেখেছি” without an explicit save | No write and no success indicator |
| Lost response, retry with the original request ID | One note at most. Reconcile before showing success. No destructive undo on ambiguous creation. |
| Device B edits before A confirms Undo | Conflict, B's revision survives and A can review it |
| Account changes while save is in flight | No previous user’s note or receipt appears in the next session |
| Local-only request with no available local model | No cloud provider call. Show unavailable and allow the user to keep a text draft. |
| Two jobs finish while one decision is pending | One grouped completion summary and one decision card. No spoken details without opt-in, no automatic approval or duplicate alert on reconnect. |

The last two cases belong to the later Router and Routines tracks. Keep the first implementation limited to the memory flow.

### First demonstration after the baseline checks

1. **Remember a preference.** In a synthetic account say “আমার রিপোর্ট বাংলায় চাই”. Preview the preference and wait for Save. On a second device refresh and verify recall. Keep the existing manual save available if suggestions are off.
2. **Ask a scoped question.** “আজ নিরাময়ের কাস্টমার কালেকশন কত? ক্যাশ অ্যান্ড ব্যাংক ট্রান্সফার বাদ দিন।” Show the transcript. A request can propose only the approved read operation. The server checks current membership, company and action before calling the source. Never use a launcher fragment or voice as identity.
3. **Show the answer before speaking.** For the fixture above, render “গ্রাহক আদায় ২,০০০ টাকা। ২টি রসিদ। অভ্যন্তরীণ ট্রান্সফার বাদ দেওয়া হয়েছে।” Add the selected date, refresh time and **Demo** label. Speak only on request. Stop, change account or start recording and verify that old audio cannot resume.
4. **Prove the failure path.** Revoke access between preview and execution. No downstream call, cached answer or spoken amount may follow. A source outage after authorization must show “হিসাব অসম্পূর্ণ” and a retry option. An aggregate can be zero only when the source confirms complete coverage.
5. **Repeat safely.** An optional 09:00 Asia/Dhaka brief covers the previous completed business day. On retry reuse the workspace, recipient, schedule and business date as the deduplication key. A private in-app draft is the only output. Test a duplicate trigger and a disabled schedule.

### Connection order and release boundaries

| Pilot | Minimum data returned to the assistant | Check before enablement |
|---|---|---|
| Niramoy | Approved aggregate, currency, count, coverage, exclusions, date and refresh time | Match the daily ledger in minor units. Test a cash-paying customer, reversal, duplicate receipt, internal transfer and day boundary. |
| SmartDocs | Count of accessible expiring documents and date window | Exclude restricted documents even from counts. Recheck permission after a workspace switch. |
| WooCommerce | Pending order count and low-stock count with store threshold and timestamp | Reconcile on a test store. Redact names, order contents and contact details. Never update stock. |

Start with fixtures. A connection stays disabled until the relevant owner approves its read scope and the host enforces it. Show connection state independently of whether its launcher is installed. No generic connector marketplace, MCP server or new paid provider is needed for these three pilots.
