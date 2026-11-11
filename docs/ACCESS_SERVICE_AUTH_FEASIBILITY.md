# Access Service Auth feasibility for the companion's machine routes (Security Decision Report)

Status: **Option B ADOPTED 2026-11-11; T44a code and automated tests approved; dashboard, live configuration, migration and deployment not approved (docs/APPROVAL_REGISTER.md).** Originally: report only. Nothing in Cloudflare, staging, production or code changed. Prepared 2026-11-11 (Asia/Dhaka) on the owner's decision of 2026-11-10 (Revision 9 decision file, Part B): "`Bypass → Everyone` is not approved; first test Cloudflare Service Auth / Service Token or an equivalent secure machine authentication." T44 Part B stays **BLOCKED** until the owner approves a design below and its gate tests pass.

Status keys used below: **Verified** (read on an official page today, or seen in this repository's code and tests), **Assumption** (believed true, not yet proven for this account), **Blocked**, **Pending approval**.

---

## বাংলায় সারসংক্ষেপ

- **সমস্যা:** পুরো app-টা Cloudflare Access-এর পেছনে আছে। PC companion কোনো browser না, তাই Access login করতে পারে না। আগের পরিকল্পনা ছিল তিনটা machine path-এ "Bypass → Everyone" দেওয়া। আপনি সেটা অনুমোদন করেননি।
- **প্রস্তাব (সুপারিশ):** Cloudflare **Service Token** + **Service Auth** policy। প্রতিটা PC-র জন্য আলাদা একটা service token থাকবে (Client ID + Secret)। Companion এটা Windows Credential Manager-এ রাখবে এবং প্রতিটা request-এ পাঠাবে। ফলে token ছাড়া কোনো anonymous request Worker পর্যন্ত পৌঁছাবেই না।
- **দুই স্তরে পাহারা:** (১) Cloudflare Access token যাচাই করবে। (২) Worker নিজেও Access-এর পাঠানো JWT যাচাই করবে, আর দেখবে token-এর Client ID অনুমোদিত তালিকায় আছে কি না। কেউ ভুল করে dashboard-এ Bypass দিয়ে দিলেও Worker তখন request ফিরিয়ে দেবে। এর উপরে আগের সব নিয়ম থাকছে: device token, pairing secret, আপনার নিশ্চিতকরণ আর revoke।
- **খরচ:** Cloudflare-এর official page অনুযায়ী service token কোনো seat খরচ করে না। তবে আপনার account-এ এটা সত্যিই বিনা খরচে চলে কি না, সেটা dashboard-এ দেখে নিশ্চিত করতে হবে।
- **এখনো যা যাচাই বাকি (live gate):** নির্দিষ্ট path-এর Access application পুরো app-এর application-এর চেয়ে আগে প্রয়োগ হয় কি না; মাঝখানে `*` থাকা path চলে কি না; workers.dev-এ Service Auth-এর JWT Worker-এ পৌঁছায় কি না। এগুলো আপনার Zero Trust dashboard-এ পরীক্ষা করতে হবে।
- **আপনার সিদ্ধান্ত লাগবে:** অংশ ৮-এ। Code-এর কাজ (task T44a) আর dashboard-এর পরিবর্তন, দুটোই আলাদা অনুমোদন ছাড়া শুরু হবে না।

---

## 1. Today (verified in code, `main` 84b358f)

- Human routes: the Worker verifies the Access JWT itself (`worker/src/auth/access.ts`): RS256 only, `iss` = team domain, `aud` = `ACCESS_AUD`, `exp`/`iat`/`sub` required, a non-empty `sub` that must resolve to the owner or an invited member. **Verified.**
- Machine routes (`worker/src/api/machine.ts`) are matched before human routing and never accept an Access JWT as identity:
  - `POST /api/v1/pairing/start`: anonymous; at most 3 pending requests overall; returns a 256-bit pairing secret.
  - `POST /api/v1/pairing/:id/exchange`: pairing secret required (hash-compared); a device token is minted only after the owner confirms the request in the app.
  - `POST /api/v1/device/*`: device bearer token required (hash stored, revocable).
  - Any request with an `Origin` or `Sec-Fetch-Site` header is refused. **Verified.**
- Companion: keeps the device token in Windows Credential Manager through `@napi-rs/keyring` 2.1.2, and deletes it on revoke or unpair. Drill Part A passed on the owner's PC on 2026-11-08. **Verified.**
- Gap: the whole hostname sits behind Access, so the companion cannot reach these routes at all. The earlier plan (RUNBOOK §6 step 4, TRD "Deployment gates") was a Bypass/Everyone application on the three paths. **Rejected by the owner on 2026-11-10.**
- Weakness of plain Bypass: anyone on the internet could fill the 3-request pairing cap (denial of pairing) and probe the routes. No per-IP rate limit exists: the "5 starts per IP per hour" rule was planned but never configured. **Verified.**

## 2. Cloudflare facts used (official pages, read 2026-11-11)

| Fact | Source | Status |
|---|---|---|
| A service token has a Client ID and a Client Secret. The secret is displayed only once at creation. | developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/ | Verified |
| Requests send `CF-Access-Client-Id` and `CF-Access-Client-Secret` headers. A self-hosted app can instead accept the token in one header such as `Authorization`. | same | Verified |
| The policy action must be **Service Auth**; otherwise Access prompts for an identity-provider login. | same | Verified |
| Duration is set at creation; **Refresh** extends the token by one year; an alert can fire a week before expiry. | same | Verified |
| Rotation keeps the Client ID and issues a new secret. A grace period lets both secrets work; the API's `previous_client_secret_expires_at` defaults to "now" (immediate revoke). | same; API "Rotate a service token" | Verified |
| Revocation = delete the token; a deleted token cannot be recovered. | service-tokens page | Verified |
| Service tokens give access "without consuming seats". | developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/ | Verified (wording); whether this account's plan includes them at no cost: **Assumption**, to be checked in the dashboard |
| The JWT Access issues for a service token has `common_name` = the token's Client ID and `sub` = empty string. It has no `email`. | developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/application-token/ | Verified |
| In strict mode Access does not return a `CF_Authorization` cookie to the client after service-token authentication. | service-tokens page | Verified |
| A path-specific Access application on the same hostname takes precedence over the host-wide application. | not read today | **Assumption** — gate test G-A2 |
| A wildcard in the middle of a path (`api/v1/pairing/*/exchange`) is accepted. | not read today | **Assumption** — gate test G-A3 |
| For a Service Auth request, Access forwards `Cf-Access-Jwt-Assertion` to the Worker on `*.workers.dev`, signed with the same team keys, with the machine application's own AUD. | not proven on this account | **Assumption** — gate test G-A4 |
| WAF rate-limiting rules can be attached to the app's `workers.dev` hostname. | not read today; workers.dev is not the owner's zone | **Assumption, likely false** — the design does not depend on it |

## 3. Options compared

| Option | Who can reach the machine routes | Cost | Work | Residual risk | Verdict |
|---|---|---|---|---|---|
| A. Bypass → Everyone (old plan) | Anyone on the internet | None | Dashboard only | Pairing-cap denial, probing, no edge identity; relies only on app checks | **Rejected by the owner** |
| **B. Service Token + Service Auth, one token per PC, plus Worker re-verification** | Only requests that carry a valid, non-expired, allowlisted service token | None expected (no seats; assumption to confirm) | Dashboard setup, companion command to store the token, Worker check on machine routes, tests (task T44a) | Token theft from the PC (same trust level as the device token already stored there); dashboard misconfiguration (caught by the Worker check); owner must refresh tokens yearly | **Recommended** |
| C. Mutual TLS (client certificate per PC) | Holders of a certificate from an uploaded CA | Unknown; Access mTLS availability by plan not read today | CA management, certificate install on Windows, Node TLS client changes | Heavier to operate; certificate private key on the PC | Not recommended now |
| D. WARP client + device posture | PCs enrolled in the owner's Zero Trust organisation | Free plan limits not read today | WARP install on each PC, device enrollment rules | Adds a VPN-like client the family must keep running | Not recommended now |
| E. A second hostname without Access | Anyone (same as A) | May need a domain | Route plus config | Same as A, and a second origin to defend | Rejected (same as A) |

## 4. Recommended design (Option B)

Dashboard (owner, only after approval):
1. Zero Trust → Access → Service credentials → Service Tokens: create one token per PC (e.g. `rar-ai-pc-home`), duration 1 year, expiry alert on. Copy the Client ID and Secret **only into the companion's prompt** (step 3), never into chat.
2. Access → Applications → Self-hosted `rar-ai machine paths`, hostname `rar-ai.sunmark.workers.dev`, paths `api/v1/pairing/start`, `api/v1/pairing/*/exchange` and `api/v1/device/*` only. Exactly one policy: action **Service Auth**, include **Service Token** = the listed tokens. No Everyone, no Bypass, no email rule. Record the application's AUD tag.
3. On each PC: a new companion command (`access-token set`) stores the Client ID and Secret in Credential Manager next to the device token (separate entry, same `@napi-rs/keyring` binding), and `doctor` reports only "service token: present (ID …last4)".

Worker (task T44a, after approval):
- New operator settings (not secrets): `ACCESS_MACHINE_AUD` (the machine application's AUD) and `MACHINE_SERVICE_TOKEN_IDS` (comma list of allowed Client IDs). If either is missing, every machine route answers 401 (fail closed).
- Before the existing pairing/device logic, every machine route verifies `Cf-Access-Jwt-Assertion`:
  - same JWKS, RS256 and issuer as human routes; `aud` must equal `ACCESS_MACHINE_AUD`;
  - `sub` must be the empty string; `common_name` must be in the allowlist.
  - Otherwise 401, with no detail and no body echo.
- Human routes additionally refuse any token whose `sub` is empty or whose `aud` is the machine AUD. A service token can then never act as a person, even if both applications share keys. Today a token with an empty `sub` is already refused (FORBIDDEN); the new check makes that explicit and tested.
- Existing checks stay unchanged and still required: Origin refusal, pairing secret, the 3-pending cap, owner confirmation in the app, device token hash, revocation, fenced task leases, audit of device events.
- Pairing abuse: anonymous requests are stopped at Access before they reach the Worker. An additional per-token limit in D1 (e.g. 5 pairing starts per Client ID per hour) replaces the edge rule that workers.dev cannot provide. Pairing is the only place a replay could matter, and it stays single-use (state machine, `NOT_FOUND` on replay).
- Logs record the Client ID's last four characters and the decision only, never the secret or the JWT.

Companion (task T44a):
- `access-token set | show | clear`; requests add the two headers.
- `unpair` and `uninstall --yes` delete the service-token entry too.
- Messages in English and Bangla; no secret is printed; the existing tests for "no token in output" are extended to the new entry.

Rotation and revocation (procedure in RUNBOOK after approval):
- Yearly: Refresh in the dashboard, so the Client ID and secret stay the same.
- Rotation: Rotate with a short grace period, then run `access-token set` on that PC.
- Lost or stolen PC: delete that PC's service token (immediate, Access stops it at the edge) and remove the device in the app (the device token is revoked). Either alone is enough to cut the PC off; doing both is the rule.

## 5. Gate tests before T44 Part B can be called DONE

Automated (CI, mocked Access keys; part of T44a):

| ID | Test |
|---|---|
| G-M1 | Machine route without a JWT → 401; with a JWT that has a human `sub` → 401; with the wrong `aud`, a `common_name` not in the allowlist, or an expired or forged token → 401 |
| G-M2 | A service-token JWT on every human route (`/api/v1/me`, conversations, settings, admin, tasks) → 401/403, and no data is returned |
| G-M3 | A valid service-token JWT but no device token on `/device/*` → 401; a revoked device → `DEVICE_REVOKED` |
| G-M4 | Exact path matching: `/api/v1/pairing/start/x`, `/api/v1/pairingX/start`, `/api/v1/device` and `/api/v1/devicex/heartbeat` are not treated as machine routes |
| G-M5 | Pairing replay and secret reuse → `NOT_FOUND`; per-token start limit → `BUSY`/429; the 3-pending cap still holds |
| G-M6 | Missing `ACCESS_MACHINE_AUD` or allowlist → every machine route 401 (fail closed) |
| G-M7 | Logs and error bodies never contain the secret, the JWT or a device token |
| G-M8 | Companion: the token is stored only in Credential Manager; `doctor` shows only last4; unpair/uninstall delete it; no secret in any output |

Live, on the owner's account (owner-attended; each step needs the owner's approval of the dashboard change):

| ID | Check | Expected |
|---|---|---|
| G-A1 | Dashboard shows Service Tokens on this plan; creating one shows no charge | Free |
| G-A2 | `curl` POST to `/api/v1/pairing/start` without token | Blocked by Access (403/redirect); Worker log shows nothing |
| G-A3 | Same with a valid token, including `/api/v1/pairing/<id>/exchange` (middle wildcard) | Reaches the Worker |
| G-A4 | Worker log shows the request passed the new JWT check (machine AUD, empty `sub`, allowlisted ID) | Verified |
| G-A5 | Owner pages still require the owner's Access login, and `/api/v1/me` with only a service token → refused | Verified |
| G-A6 | Delete the token → the companion is blocked at the edge within minutes; Refresh/Rotate procedure works | Verified |
| G-A7 | Then T44 Part B drill (pair, run, local stop, crash recovery, removal, administrator refusal) | Per docs/COMPANION.md |

## 6. Costs

- Service tokens: no seats consumed (Verified wording). Whether this account's plan includes them at no charge is an Assumption, checked at G-A1. No purchase is made; if the dashboard asks for payment, stop and report.
- Workers, D1: unchanged; a few extra D1 reads for the per-token limit.
- Owner time: about 15 minutes per PC once, plus a yearly Refresh (alert a week before expiry).

## 7. Residual risks (after Option B)

1. **Token on the PC:** whoever controls the owner's Windows account can read both the service token and the device token. This is the same trust boundary as today's device token. Mitigation: per-PC tokens, delete on loss, no administrator runs.
2. **Dashboard misconfiguration** (Bypass added by mistake, a policy that is too wide): caught by the Worker's own JWT check (G-M1, G-M6). Shown in `doctor` and in the Plan evidence.
3. **Expiry outage:** a forgotten Refresh stops the companion, but safely: tasks pause, nothing runs unattended. The expiry alert gives a week's notice.
4. **Unverified Cloudflare behaviour** (precedence, middle wildcard, JWT forwarding on workers.dev): if G-A2–G-A4 fail, Option B as written does not work. A fallback then needs a new decision (e.g. a single path prefix `/api/v1/machine/*` for all three routes, which is a route change). That path is not taken without approval.
5. **No edge rate limit on workers.dev:** replaced by Access blocking anonymous traffic plus the per-token limit in D1.

## 8. Decisions requested from the owner

1. Choose Option B (Service Token + Service Auth, one token per PC, with Worker re-verification) as the replacement for Bypass? — *Recommend yes.*
2. Approve task **T44a** (code and tests only: Worker machine JWT check, per-token pairing limit, companion `access-token` command, docs). No dashboard change and no deployment in T44a. — *Recommend yes.*
3. After T44a is merged, approve the dashboard steps of section 4 and the live checks G-A1–G-A6 as a separate, owner-attended step, together with the Agent staging deployment (RUNBOOK §6 without the Bypass step). — *Separate approval later.*
4. CLAUDE.md rule 7 calls pairing start/exchange "the only bounded unauthenticated exceptions". With Option B they become machine-authenticated (service token) and are no longer anonymous. Record this as a tightening of the rule when Option B is approved? — *Recommend yes.*

Sources (read 2026-11-11): [Service tokens](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/), [Rotate a service token (API)](https://developers.cloudflare.com/api/resources/zero_trust/subresources/access/subresources/service_tokens/methods/rotate), [Application token](https://developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/application-token/), [Seat management](https://developers.cloudflare.com/cloudflare-one/team-and-resources/users/seat-management/).
