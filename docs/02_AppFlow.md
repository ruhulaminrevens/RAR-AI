# 02 — Application flow and state machines

Depends on [PRD](01_PRD.md). Owner means the one subject verified by the backend, not a role chosen in UI. Assumptions A1–A4 apply.

## Routes and access

| Route / flow | Access and entry | Components and actions | Validation/API | Success / failure / next |
|---|---|---|---|---|
| / — F01 (R01) | Static entry or Access redirect | Brand, Continue, privacy note | Access handles identity; GET /api/v1/me | Owner -> /chat; expired -> login; unauthorized -> /access-denied |
| /chat — F02 (R02,R03,R07,R08) | Owner; empty conversation | ChatLayout, ModelPicker, Composer, New chat, history drawer | GET /models; Send validates text and POST /conversations then /turns | Stream on /chat/:id; registry failure disables Send; no models -> Retry models |
| /chat/:id — F03 (R02,R04,R05,R08) | Owner; fetch latest thread | MessageList, Composer, Stop, Copy, Retry, Rename, Delete | GET /conversations/:id and /turns; POST /turns; PATCH/DELETE conversation | Final reply stays here; 404 -> /chat with notice; conflict -> refresh prompt; stream failure -> interrupted turn |
| /history — F04 (R04,R05) | Owner; initial page loading | TitleSearch, Load more, Rename, Delete, Open | GET /conversations?query=&cursor=&limit=30; PATCH/DELETE | Open -> /chat/:id; empty -> New chat; failed page retains existing list |
| /settings — F05 (R06,R09) | Owner; current settings | Theme, language, Export, Import, Logout | GET/PATCH /settings; GET /export; POST /import | Updated controls persist; errors keep previous setting; logout -> Access logout then / |
| /help — F06 (R07,R08) | Public shell, no personal data | Install steps, quota explanation, connection status | No personal API required | Return to /chat; offline displays this shell only |
| /access-denied — F07 (R01) | Non-owner or denied Access policy | Generic denial, Sign in again | No data API calls | Login at same origin; no automatic loop |
| Unknown paths | Any | Not-found page, Home | Never route /api errors into HTML fallback | Home -> / |

Access may protect all pages at the gateway. The Worker still verifies every API request. Public shell never implies public API. Deep links use the SPA shell only for navigation paths.

## F01 authentication and lifecycle

Continue initiates Access login using a fixed same-origin return route, not a user-supplied arbitrary redirect. Verify signature/JWKS, issuer, audience, expiry and subject on every API call. Bootstrap GET /me returns only owner display and flags. No app signup, password reset or identity edit. Access manages OTP/identity-provider flows and session expiry; configure session duration in deployment. On 401 clear in-memory messages and pending network streams, preserve an unsent draft only in current memory until explicit sign-in, and show Sign in. On 403 discard private memory and show denied. Logout clears memory/private caches and navigates to the fixed Access logout path; explain that history remains in the cloud. Test logout/reentry on Android installed app.

## F02/F03 generation behavior

Send enabled only with loaded allowed model, nonblank prompt, online connection and no owner-wide active generation known. Server remains authoritative if another device sends concurrently. Enter sends outside IME composition; Shift+Enter inserts newline. Mobile has visible Send and Stop controls. First-send provider-data notice is mandatory per session; acknowledge only in memory.

Create conversation with browser-generated UUID as idempotent ID; if the response is lost, reload that ID before creating another. First title is first 60 Unicode characters of first prompt, never an extra AI request. New empty conversation expires only by owner deletion; it is not hidden silently.

```mermaid
stateDiagram-v2
    [*] --> Ready
    Ready --> Submitting: Send valid prompt
    Submitting --> Ready: validation or revision rejection
    Submitting --> Streaming: accepted turn
    Submitting --> Reconcile: connection lost
    Streaming --> Complete: persisted completion event
    Streaming --> Interrupted: Stop, expiry, or network failure
    Interrupted --> Reconcile: refresh status
    Reconcile --> Complete: server completed
    Reconcile --> Interrupted: stale lease recovered
    Complete --> Ready: next message
    Interrupted --> Submitting: explicit retry with new request ID
```

Before submission the UI generates request_id and remembers it in memory. Duplicate submission of that ID never calls the provider twice. If accepted response is lost, query the turn before retrying. No background replay, no service-worker queue, no implicit automatic retry. Retry creates a new turn referencing retry_of and reuses the original user text; prior failed turn remains labeled. Context assembly excludes failed/interrupted attempts. Successful previous turns plus new input only, within TRD budgets.

Stream events are accepted, delta, completed or error (TRD). Delta updates are in-memory; assistant text is persisted once at finalization or best-effort interruption. Completed event fires only after D1 commit succeeds. If persistence fails, show that visible response is not saved and permit plain-text copy; do not show success. Connection loss triggers one status reconciliation, never a new AI call. If still active, show Refresh status; no resumed streaming claim. Any partial output left only in memory is labeled unsaved.

Stop aborts browser stream and best-effort POST /turns/:id/cancel. Backend races cancel/complete with conditional state transitions. Winning terminal state is returned; terminal state never regresses. If network prevents cancel, explain that provider work may continue until deadline and quota cannot be refunded. After lease expiry backend recovery marks stale turns interrupted on next generation/status request.

## F04 conversation CRUD and sync

History newest updated first with ID tie-break. Debounce title search 250 ms; query max 120 Unicode characters. Search does not inspect message bodies. Cursor is opaque, bound to query/sort; invalid cursor -> clear pagination and reload first page. Rename opens dialog with current title/revision; Enter Save, Escape Cancel; empty title errors inline. PATCH sends expected revision, 409 preserves typed title and offers Reload. Delete confirms exact title and permanent effect; cancel is default focus. Active generation blocks deletion (409). Success removes conversation and returns /chat if viewing it. No trash/undo promise.

Other devices see changes on focus, navigation or Refresh; no realtime sockets. Focus refresh does not erase unsent draft; if remote revision changes, preserve draft and require confirmation to submit against latest thread. Missing/deleted thread -> offer copy draft and new chat. Offline cannot open cached private history or send. Already visible content stays in memory until logout/session loss/page close; offline shell contains none.

## F05 settings and backup

Theme applies optimistic visual preview, rollback on failed PATCH. Language changes labels only, not stored messages or chosen model. Export has idle/loading/download/error states. It downloads versioned JSON for all owned data excluding identity/security/usage metadata. Backup warning: file contains readable chats. Import file picker accepts JSON <=5 MiB; validate structure locally for preview and again server-side. Preview conversation/message counts and warn duplicates become new copies. Confirm Import sends bounded payload; Cancel discards preview. Server rejects whole file on any invalid record; atomic success returns counts. No partial or destructive replace. Successful import refreshes history.

## Controls and accessibility

Primary: Send, Continue, Save, Confirm import. Secondary: New chat, Copy, Refresh, Load more, Cancel, theme/language controls. Destructive: Stop, Delete, Logout; Stop requires no modal, Delete does. Copy reports success/failure via polite status. Tab order is history -> model -> messages -> composer -> Send. Drawer traps focus while open and returns it to trigger on close; Escape closes modal/drawer. Streaming never steals focus or scrolls user away from older messages; show Jump to latest. Failed API calls have stable error banners with safe request ID and relevant explicit action. Loading skeletons must not resemble completed messages.

## Coverage

R01 F01/F07; R02 F02/F03; R03 F02/F03; R04 F03/F04; R05 F03/F04; R06 F05; R07 F02/F06; R08 F02/F03/F06; R09 F03/F05. Every route maps to UI components and contracts in [TRD](04_TRD.md). Test IDs and atomic tasks are in [Plan](06_Plan.md).
