# Design and security review — password, card and credential protection in plain Chat (task T128)

Status: **DESIGN APPROVED 2026-11-11 (all 7 recommendations, no off switch for anyone; docs/APPROVAL_REGISTER.md); implementation tasks T128a–T128c each need their own approval; nothing implemented.** Originally: design for review. Written 2026-11-11 (Asia/Dhaka) as task T128 under the owner's decision D9-11 of 2026-11-10: "A separate design and security review for password/card/credential protection in plain Chat is approved. Server-side checks, false-positive handling and a clear user warning are required. No secret may be transmitted or logged silently. Implementation needs a separate approval." This document changes no code, configuration or deployment.

Status keys: **Verified** (seen in code or tests on `main` today), **Assumption**, **Pending approval**.

---

## বাংলায় সারসংক্ষেপ

- **এখনকার অবস্থা:** সাধারণ Chat-এ কেউ ভুল করে password, card number বা API key লিখে ফেললে বা paste করলে সেটা AI provider-এর কাছে চলে যায়, database-এও জমা থাকে। Router-এর জন্য detector (T103) আগেই তৈরি আছে, কিন্তু সাধারণ Chat-এ এখনো যুক্ত করা হয়নি।
- **প্রস্তাব:** Send চাপার আগে browser-এ আর server-এ দুই জায়গাতেই পরীক্ষা হবে। আসল সিদ্ধান্ত server নেবে।
  - **নিশ্চিত গোপন জিনিস** (API key, private key, login token) পাওয়া গেলে পাঠানো যাবে না। "মুছে দিন" বোতাম চাপলে ওই অংশটা `[সরানো হয়েছে]` হয়ে যাবে, তারপর পাঠানো যাবে।
  - **সম্ভাব্য গোপন জিনিস** (card number, "password: …", "account no: …") পাওয়া গেলে সতর্কবার্তা আসবে। তিনটা পথ থাকবে: মুছে দেওয়া, নিজে সম্পাদনা করা, অথবা "এটা গোপন কিছু না — পাঠান"। শেষেরটা ভুল ধরা পড়ার (false positive) জন্য।
- **কখনো হবে না:**
  - Block হওয়া লেখা database-এ জমা হবে না, log-এ যাবে না, error-এ ফেরত আসবে না।
  - লেখাটা মুছেও যাবে না; আপনার draft composer-এ যেমন ছিল তেমনই থাকবে।
  - Log-এ থাকবে শুধু ধরন আর সংখ্যা, যেমন "card_number × 1"।
- **আরও যেখানে পরীক্ষা হবে:** attach করা ফাইলের লেখা, পুরনো উত্তর আবার চাওয়া (Retry), স্মৃতিতে সংরক্ষণ, project নির্দেশনা। আগের পুরনো chat-এ কোনো গোপন জিনিস থাকলে সেটা AI-কে history হিসেবে পাঠানো হবে না, আর সেটা জানিয়ে দেওয়া হবে।
- **আপনার সিদ্ধান্ত লাগবে:** অংশ ১০-এ ৭টা প্রশ্ন আছে। অনুমোদন দিলে কাজ হবে ৩টা ছোট task-এ (T128a–T128c)।

---

## 1. Today (verified on `main`)

- `shared/router/dataClass.ts` (T103) runs on NFKC text and returns kinds and counts only, never the matched text:
  - Kinds: `api_key`, `private_key`, `bearer_token`, `card_number`, `password`, `account_number`.
  - Detectors: provider key prefixes (Anthropic, OpenRouter, OpenAI/DeepSeek, Groq, Google, GitHub, AWS, Slack, RAR-AI tokens); PEM private-key headers; Bearer values and JWTs; Luhn-valid 13–19 digit card numbers (spaces, dashes and Bangla digits; repeated digits refused); and a password/PIN or account-number label followed by a value, with English and Bangla labels.
  - **Verified.**
- `worker/src/services/egressGate.ts` refuses P3 for Router calls (`P3_BLOCKED`). It is **not wired into plain Chat or the Agent broker** (TRD "T103 implementation", Plan T103 open item). **Verified.**
- Plain Chat (`worker/src/api/turns.ts`) accepts the turn and stores `input_text` and attachment text in D1 in the same batch as the lease, then sends the assembled context to the provider. A pasted password is therefore stored and sent today. **Verified.**
- Attachments are extracted in the browser; the server receives their text (R29). Images (R30) cannot be scanned for text. **Verified.**
- Logs record codes and counts, never prompts (ADR02, rule 8). **Verified.**

## 2. Goals and non-goals

Goals:
1. A secret typed or pasted into Chat is caught before it leaves the device and again on the server, before anything is stored or sent.
2. The person always sees why and can fix it in one step (mask), edit by hand, or, for uncertain detections only, confirm that it is not a secret.
3. Nothing about the secret is stored, logged, echoed in an error body or kept in exports. Only kind and count metadata are recorded.
4. The draft is never discarded silently (CLAUDE.md rule 10).
5. Owner and members get the same protection.

Non-goals (stated so nobody assumes them):
- Not a guarantee. Detection is pattern-based, so an unusual secret format or a password written in plain words ("my password is the name of my cat plus 1990") will not be caught.
- Images are not scanned (no OCR in scope).
- Existing stored chats are not rewritten (no migration). Section 6 covers how they are kept out of future model calls.
- No off switch for members. Whether the owner may turn it off is decision 10.4.

## 3. Detection tiers

| Tier | Kinds (T103 detector) | Why | What the person can do |
|---|---|---|---|
| **Block** | `api_key`, `private_key`, `bearer_token` | Specific shapes with very low false-positive rates; a leaked key is directly usable | Mask, or edit. **No "send anyway".** |
| **Confirm** | `card_number` (Luhn), `password` / PIN label + value, `account_number` label + value | Real risk, but long order or invoice numbers can pass Luhn, and "password" can appear in ordinary questions | Mask, edit, or "This is not a secret — send" |

- A message with both tiers is treated as Block.
- Phone numbers, e-mail addresses and short numbers are **not** P3; they stay P1 as today (`redactionPreview` masks them only on the P2 consent screen).
- Tier membership is a constant in the shared module, covered by tests. Changing it is a code change with review, never a runtime setting.

## 4. Flow (client and server)

1. **Client check (advisory, instant):** on Send, and on paste into the composer, the browser runs the same shared `detectSecrets` on the message text and on every extracted attachment text.
   - Hit → an inline warning panel above the composer (not a toast) names what was found, e.g. "A possible card number (1) and an API key (1)". The panel offers **Mask**, **Edit**, and, in Confirm tier only, **Not a secret — send**.
   - Mask replaces each matched span with `[removed]` / `[সরানো হয়েছে]` in the draft and leaves everything else. To do this, the browser needs the spans, so the shared module gets a client-only `maskSecrets(text)` that returns the masked text. It never returns or logs the secret.
2. **Server check (authoritative):** `turns.ts` runs `detectSecrets` on the text and on all attachment texts **before** the acceptance batch, so nothing is inserted:
   - Block hit → `422 SECRET_BLOCKED` with `{kinds: [...], counts: [...]}`. There is no echo, no stored turn, no lease and no quota attempt.
   - Confirm hit without a valid confirmation → `422 SECRET_CONFIRM_REQUIRED` with the same metadata.
   - Confirm hit with a confirmation → accepted. The turn row stores `secret_override: [kinds]` as metadata, so the person can see later that they chose to send it.
3. **Confirmation binding:** "Not a secret — send" adds `secret_override: {kinds, text_sha256}` to the request. The server accepts it only if the SHA-256 of the exact submitted text and attachment texts matches and the kinds are a subset of what it detects itself. Any edit after confirming needs a new confirmation; Block kinds can never be overridden. The confirmation only proves the person saw the warning for this exact text. It is not stored as text.
4. **Retry:** a retry re-runs the server check on the original input. A turn accepted with an override keeps its override, because the hash still matches.
5. **Errors keep the draft:** the composer keeps the text and attachments after `SECRET_BLOCKED` / `SECRET_CONFIRM_REQUIRED` (same rule as `STORAGE_LIMIT` today), so nothing is lost.

## 5. Other entry points

| Entry point | Rule |
|---|---|
| Save to memory (profile, notes) | Block and Confirm kinds are refused, with the same panel; memory is sent with every answer, so no override |
| Project instructions (if Projects P9-A is approved) | Same as memory |
| Conversation title (first prompt) | Derived only from an accepted turn; if the turn was accepted with an override, the title is built from the masked text |
| Import (JSON v2/v3) | Imported text is not sent anywhere at import time; section 6 protects later model calls |
| Single-chat export (T19b) | Exports what the person stored (their own data); turns accepted with an override are marked "sent after a secret warning" |
| Agent and Router | Router already blocks P3 through the gate. The Agent broker is a separate decision, not part of this design |

## 6. History sent as context

Old turns written before this feature, or accepted with an override, may contain secrets. When assembling context, each history turn is checked:
- A turn with a Block kind is never included.
- A turn accepted with an override is included only within its own conversation (it was confirmed for that).

When a turn is left out, the answer's meta line says "An earlier message with a possible secret was not sent to the AI". The check runs per turn, with no extra storage. CPU cost is bounded by the existing 48,000-character context cap (Assumption: well within the Worker CPU limit, to be measured in T128a).

## 7. Logging, metrics and data handling

- Log fields: request ID, route, code (`SECRET_BLOCKED` / `SECRET_CONFIRM_REQUIRED` / `SECRET_OVERRIDE_ACCEPTED`), kinds and counts. Never the text, never a hash of the secret alone, never the masked text.
- The `text_sha256` in a confirmation covers the whole message, not the secret. It is compared in memory and not stored.
- Daily counters per kind (no person, no content) can be shown to the owner on the usage page (decision 10.6).
- Error bodies contain only the code, kinds and counts.

## 8. False positives and accessibility

- Test corpus (synthetic only), at least 200 messages:
  - Bangla and English questions that use the word "password".
  - Order, invoice and bKash-style transaction numbers.
  - Bangladeshi phone numbers, NID-like 10/13/17-digit numbers (not P3 by themselves), and dates.
  - Code samples with placeholder keys (`sk-...`, `YOUR_API_KEY`).
  - Real-format synthetic keys and Luhn-valid test card numbers.
- Targets (not results):
  - Block tier: 0 misses on the synthetic real-format set, ≤ 1 % false positives on ordinary messages.
  - Confirm tier: all synthetic card/password/account samples caught; false positives reported per category so the owner can judge.
- Placeholders like `sk-...` or `sk-xxxx` stay below the 20-character minimum of the existing key pattern and are not flagged (Verified by pattern; to be tested in the corpus).
- The warning panel:
  - announced with `role="alert"`;
  - buttons reachable by keyboard, with focus on Mask;
  - Bangla and English text;
  - fits at 360 px without covering the composer.

## 9. Threats and residual risks

| Threat | Mitigation | Residual |
|---|---|---|
| Person pastes a key by mistake | Client panel and server block before storage | None for supported shapes |
| Attacker-controlled document contains a key-like string to make Chat refuse | Only that turn is refused, with a clear reason; Mask fixes it | Minor annoyance |
| Client check bypassed (scripted request) | Server check is authoritative and runs before insert | None |
| Override misused to send a real card number | Explicit choice, bound to the exact text hash, recorded as metadata; Block kinds cannot be overridden | The person's own choice; provider receives it |
| Secret inside an image | Not detected | Accepted risk, stated in the UI help text |
| Detector regex slow on huge input (ReDoS) | Inputs are already capped (turn and attachment limits); patterns are linear; a fuzz test is added | Low |
| Old stored secrets | Excluded from context (section 6); export marks overrides | Still stored in D1 until the person deletes that chat |

## 10. Decisions requested from the owner (recommendation first)

1. Two tiers as in section 3 (Block for keys/tokens/private keys, Confirm for card/password/account)? — *Recommend yes.*
2. Server check before storing anything, with errors that keep the draft? — *Recommend yes.*
3. "Not a secret — send" allowed only in the Confirm tier, bound to the exact text hash? — *Recommend yes.*
4. No off switch for members; for the owner, also no off switch (consistent with "P3 never leaves")? — *Recommend no off switch for anyone.*
5. Exclude Block-tier history turns from future context, with a visible note? — *Recommend yes.*
6. Show daily counts per kind (no content, no person) on the owner's usage page? — *Recommend yes, small.*
7. Order of implementation after approval: T128a (shared tiers, mask function, server enforcement in turns, retry and history), T128b (composer panel, mask, confirm, e2e and axe), T128c (memory and, if approved, project instructions)? — *Recommend this order.*

## 11. Planned tests (for T128a–T128c)

- **Unit:** tier mapping, mask function (Bangla digits, emoji neighbours, overlapping hits), corpus targets, fuzz for regex time.
- **Integration (workerd + D1):**
  - Block → 422 with zero rows written and no quota attempt.
  - Confirm without, with a wrong and with a correct hash.
  - Hit inside an attachment.
  - Retry.
  - History exclusion, and that the captured provider request contains no matched text.
  - Logs and error bodies contain no matched text.
  - Member and owner identical.
- **e2e (Playwright + axe, desktop and 360 px):** paste a key → panel → Mask → send succeeds; card number → Not a secret → send; draft kept after an error; memory save refused.

## 12. Status at a glance

| Item | Status |
|---|---|
| Detector (T103) | Implemented and tested for the Router; reused here |
| This design | Written; **pending the owner's decisions** (section 10) |
| Implementation T128a–T128c | Not started; needs separate approval |
| Effect on locked decisions | Plain Chat gains the P3 rule already stated in CLAUDE.md rule 27 and ADR12; new error codes in the shared catalog; one metadata field on turns (`secret_override`, additive column, no rebuild) — schema change confirmed in T128a's approval |
