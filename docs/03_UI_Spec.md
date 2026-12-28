# 03 — Design system and UI specification

Reference [PRD](01_PRD.md) and [Flows](02_AppFlow.md). Direction: quiet personal workspace, readable Bengali, compact navigation and one primary action per state. Product text explains user choices, not internal stack details.

## Theme tokens

| Token | Light | Dark |
|---|---|---|
| color.bg | #F9FAFF | #0C1020 |
| color.surface | #FFFFFF | #161D32 |
| color.surfaceMuted | #EEF2FB | #11182C |
| color.text | #16203D | #F0F3FF |
| color.textMuted | #525E79 | #B4C0DC |
| color.border | #808BA7 | #8493B7 |
| color.borderSubtle | #D9E0F0 | #2B3654 |
| color.primary | #4146D8 | #ADBBFF |
| color.onPrimary | #FFFFFF | #0C1020 |
| color.secondary | #33415C | #D3DAE5 |
| color.success | #2D6A4F | #74C69D |
| color.warning | #8A4B08 | #F2C14E |
| color.danger | #B42318 | #F4A3A3 |
| color.focus | #4146D8 | #F2C14E |
| color.overlay | #16203DCC | #05080FCC |
| color.userBubble | #E5EAFF | #232E53 |
| color.assistantBubble | #ECEEF2 | #20263A |
| color.brand | #8651ED | #D19CFF |

UI01 (2026-12-14) updates the earlier visual decisions below. Use ink text, cool neutral surfaces and indigo actions. The violet brand accent is decorative. Keep 3:1 control boundaries, 4.5:1 normal text and visible keyboard focus. Use semantic status icons with text. The new chat greeting scales from 24 to 36px with the RAR-AI robot above it (T143; before that, an orbit emblem): the original drawing shared with the assistant in the owner's other apps, 64 to 84px wide, decorative, fixed illustration colours, one short wave on opening and still under reduced motion. Use a 24px composer radius and a soft primary-tinted shadow. The sidebar has a filled New chat button, Quick find and highlighted current routes. Settings groups related cards responsively. Retain the mobile drawer, safe areas and keyboard-aware composer.

- Quick find uses the signed-in sidebar's recent titles and permitted pages. Ctrl/Cmd+K opens it, arrows move, Enter follows a result and Escape returns focus. Search stays in memory and clears on close.
- On an empty new chat, four localized shortcuts insert an editable starter. Hide them for drafts, files, active conversations or a small keyboard viewport. Only the user sends a message.

## Typography and geometry

Font stacks: font.sans "Noto Sans Bengali", system-ui, sans-serif for all text; font.heading uses the same sans stack at weight 600 (owner-approved chat-style refresh, 2026-10-31; Tiro Bangla removed). Self-hosted from the exact-pinned @fontsource/noto-sans-bengali package (OFL-1.1) with unicode-range subsets and font-display swap; no remote font request. Weights 400/500/600. Code: ui-monospace, SFMono-Regular, Consolas, monospace. Weights 400 body, 500 labels, 600 heading; no artificial extra-bold Bengali.

| Token | Value |
|---|---|
| type.xs | 12px / 18px |
| type.sm | 13px / 20px |
| type.message | 15px / 23px |
| type.base | 15px / 23px |
| type.input | 16px |
| type.lg | 16px / 24px |
| type.xl | 20px / 28px |
| space.0 / 1 / 2 / 3 / 4 / 6 / 8 / 12 | 0 / 4 / 8 / 10 / 14 / 20 / 28 / 40px |
| radius.control / card / dialog | 8 / 10 / 12px |
| radius.composer / pill | 20 / 999px |
| shadow.overlay | 0 12px 32px #00000033 |
| border.width | 1px |
| focus.ring / offset | 2px / 2px |
| layout.sidebar / contentMax / threadMax | 264 / 880 / 760px |
| layout.header / touchMin | 48 / 36px |
| layout.composerMin | 36px |
| breakpoint.md / lg | 768 / 1200px |
| z.header / drawer / modal / toast | 10 / 20 / 30 / 40 |
| motion.fast / normal | 120 / 180ms ease-out |
| motion.emphasized | 280ms cubic-bezier(0.22, 1, 0.36, 1) (UI02) |
| motion.ease | cubic-bezier(0.22, 1, 0.36, 1) (UI02) |
| shadow.raised | 0 6px 18px #16203d1f (UI02) |

Compact density (T147, owner request 2026-12-23): with a mouse or trackpad (`(hover: hover) and (pointer: fine)`) these tokens change. Touch screens keep the table above, including 36px targets (T148, owner request 2026-12-23; 44px before) and 16px text boxes (smaller ones make iPhones zoom in). 36px stays above the WCAG 2.2 AA minimum of 24px.

| Token | Compact value |
|---|---|
| type.xs | 11px / 16px |
| type.sm | 12px / 18px |
| type.message | 14px / 21px |
| type.base / input | 13px / 20px |
| type.lg / xl | 15px / 23px and 18px / 26px |
| space.4 / 6 / 8 / 12 | 12 / 18 / 24 / 36px |
| radius.card / dialog / composer | 8 / 10 / 18px |
| layout.sidebar / contentMax / threadMax / taskMax | 228 / 700 / 700 / 1000px |
| layout.touchMin | 28px (T148; 32px in T147) |
| layout.composerMin | 40px (T149, owner comment 2026-12-23: 28px was too small) |

Every "44px" below means layout.touchMin. Buttons and field labels use type.sm; fields use type.input, radius.control and 4px vertical padding (8px in a text area); a text area starts two lines high and grows with its text to 240px; a number box is 8rem wide; the control of a settings row is 120 to 160px wide; the paid-model modes are one-line radio pills with only the chosen mode's description under them (T148). Pixel sizes elsewhere in this document that repeat an older token value (for example a 56px header or 16px padding) follow the token. The greeting scales from type.xl to 26px.

360–767px: full-width single column, 16px gutter, drawer history, sticky composer respecting safe-area and visual viewport keyboard. >=768px: sidebar 264px, chat max 880px with 24px gutter. >=1200px remains constrained; do not stretch text lines. No horizontal page overflow; code blocks scroll internally. Composer (revision5 layout): a surface card with radius.dialog and color.border boundary; the text area starts at one line (44px) and grows with content to 240px before internal scroll; the bottom row holds the model chip (max 200px, 140px below 768px, ellipsised, full name in its title), a status/hint line and the 44×44 Send/Stop icon button. The chat thread is centred at layout.threadMax; owner messages align right on color.userBubble with radius 16/16/4/16, assistant answers have no box and end with a small meta line (model, Copy, Retry when allowed). Opening a conversation or starting a new turn scrolls the latest turn into view above the docked composer (scroll margin 3 × space.12). Desktop: sidebar with brand, New chat, recent conversations (first page, up to 12) and links to History/Settings/Help; no global header row. Mobile: a 56px header with menu toggle, brand and the same sidebar content in the drawer. Application uses dynamic viewport height with fallback.

## Components and states

Names: AppShell, ChatLayout, HistoryDrawer, ConversationList, TitleSearch, ModelPicker, MessageList, MessageBubble, Composer, GenerationStatus, InlineAlert, ConfirmDialog, ImportPreview, SettingsForm, InstallHelp, StatusToast.

- Button primary: primary/onPrimary, 44px height, 16px horizontal padding, radius.pill; small icon buttons still 44x44 (round). Secondary uses surface/text/border; danger uses danger-colored text on surface. Icon-only secondary buttons (menu toggle, overflow ⋯, answer actions) are transparent with no border; hover gives a surfaceMuted fill. Send/Stop icon buttons keep their primary/danger fill. Secondary/danger hover fills surfaceMuted; primary hover adds a 2px inset onPrimary ring; active uses a 1px inset border ring. Loading retains label and adds spinner; disabled uses opacity 0.55 and native disabled, with adjacent reason.
- Input/select/textarea: surface/text/border, 44px minimum height, 12px padding, visible label. Focus uses focus ring; errors add danger border and inline message linked by aria-describedby. Placeholder never replaces label. Success is explicit status text, not a persistent green border on every field.
- ModelPicker: one model selected, searchable list, visible provider and Free badge; unavailable model disabled with reason. No paid upsell or multiple-model compare in MVP. Agent mode additionally requires a verified planning-capable model.
- MessageBubble: owner message on userBubble aligned right; assistant unboxed on bg; role announced to screen readers and actual model displayed in the meta line. Preserve Unicode, paragraphs, fenced code; no raw HTML. No inline execution of model text in Chat. Agent tools run only through the validated task flow. Copy copies plain text/code only.
- Composer: text counter near limit; Send on right, Stop replaces send during live generation; no disabled control without reason. IME-aware key handling.
- ConversationList: title, last-updated time, selected state (surface background with a 3px primary inset bar); overflow menu exposes Rename/Delete with keyboard support. The chat title row uses the same overflow (⋯) disclosure for Rename/Delete instead of two always-visible buttons. Empty state has New chat. Search results empty differs from no conversations.
- Cards: surface with border/radius.card, 16px padding. Tables limited to settings/import preview; on narrow screens use labeled rows or contained scroll, never hide information.
- Dialog: max-width 480px, 24px padding, heading/description/actions, focus trap and return. Destructive confirmation defaults to Cancel; cannot dismiss via accidental background tap while import is submitting.
- InlineAlert: icon, heading, recovery action and safe request ID. Errors persist until resolved/dismissed; critical auth errors cannot be dismissed to continue sending.
- Toast: success notices 4 seconds with polite live region; actionable failures stay inline. Never use toast as sole validation feedback.
- Skeleton: simple muted rectangles only during fetching, no animated shimmer when reduced-motion. Empty states give a concrete next action.
- Navigation: active route label and aria-current; mobile drawer toggle has accessible name and expanded state. Dropdowns use native select where feasible; custom listbox must implement full keyboard pattern.

## Accessibility and content

WCAG 2.2 AA target. H1 per screen, landmarks, skip-to-content link, logical heading order, no keyboard traps beyond intentional modal focus management. Install instructions available without relying on browser prompt. Screen reader gets response-start and response-complete announcements, not every token. Generation area aria-busy; final text accessible by normal navigation. Support 200% zoom, 320px reflow testing and OS text scaling. All icon-only controls have visible tooltip and accessible name; use text or a small local SVG icon set, no external icon font.

Locale strings live in bn/en dictionaries with identical keys. Dates display locale-aware Asia/Dhaka formatting by default; persisted timestamps are UTC milliseconds. Don't translate model identifiers or code. Bengali text has no fixed-height clipping. Errors should say what happened and next action; never expose JWT, SQL, key, stack trace or internal prompt.

Reduced-motion disables smooth scrolling, the wheel glide, screen and dialog entrances, spinner rotation and nonessential transition. Default transitions only opacity/color; UI02 adds small transform-only movement (rise, scale, lift) and never layout bounce or animated width/height. System theme applies on initial load; explicit saved preference wins after authenticated fetch.

## Implementation policy

One tokens.css maps these tokens to CSS custom properties; components consume variables. No arbitrary palette/spacing additions without updating this document. Plain CSS modules, no second component framework. Markdown renderer/sanitizer choice is version-gated in TRD. UI checks: light/dark screenshots at 360, 768 and 1440px; keyboard, Bengali wrapping, error and pending states in T20–T23.


## Chat + Agent design extension

Existing theme/type/spacing tokens apply unchanged. No second dashboard design system. New components: ModeSwitch, TaskComposer, DevicePicker, WorkspacePicker, BudgetSummary, TaskCard, TaskPlan, StepTimeline, ApprovalCard, EvidenceList, TaskReport, DeviceCard, PairDeviceDialog, WorkspaceGrant, DomainGrant, RecipeList, ConnectivityBadge, ProviderStatusPanel. Agent UI uses product labels, not raw JSON/token/SQL details.

Desktop sidebar: Chat, Agent, Team, Devices, Settings, Help. ModeSwitch remains visible in header on mobile; task list uses cards rather than wide tables. Task details at>=1200px split plan/timeline and report/evidence into two columns within a1120px task content width token (layout.taskMax=1120px). Below1200px single column, primary task status and Stop reachable before long logs. Chat contentMax remains880px. No nested scrolling trap around composer.

Status mapping: queued/waiting_device neutral text, running primary, needs_input/paused_budget warning, completed success, failed danger, cancelled muted. Every badge includes icon + text, never color alone. Unknown step is warning with “Outcome needs checking”, not a red retry button. StepTimeline shows ordinal, tool label, state, timestamp and expandable safe evidence. Tool logs max300 lines in UI with a visible truncation label; no raw secret output.

TaskComposer: command textarea, target device selector, allowed workspace selector, enabled capability chips and task budget estimate. “Create task” is explicit; the ordinary Chat Send never operates devices. Offline device remains selectable for queued work with visible “Wait for device” notice; revoked device cannot be selected. No capabilities -> pairing/permission guidance.

ApprovalCard: persistent inline block, exact action/target/scope and data-sharing notice, expiry countdown, Approve once and Reject. No broad “trust AI” grant. Conflicting/mutated plan disables Approve and asks refresh. Accessible screen-reader announcement once when owner input needed. While waiting, no repeated toast prompts. Permission editor shows server grant and local ceiling; app cannot expand the ceiling remotely.

PairDeviceDialog: device label, safe handle and fingerprint, expiry and comparison instruction, Confirm / Cancel; never displays device bearer token, provider key or absolute home directory. Companion profile paths can remain private locally; cloud displays friendly workspace name/id. ProviderStatusPanel shows configured/unavailable/quota-limited, verification date and data-policy notice; provider keys cannot be entered into browser. Operator setup instructions explain secret binding.

TaskReport: outcome first, completed checks, changed files with relative path/hash, source links, failures/unknowns, usage estimates and next action. “Completed” only when deterministic acceptance checks and persisted receipts agree. Distinguish downloadable cloud report from artifacts available only on named computer. Copy/Download report accessible by keyboard. Task delete modal explicitly says local files remain.

Responsiveness and accessibility tests extend to pairing expiry, waiting_device, unknown action, cancellation pending, long Bengali command, device name collisions, empty permission lists and provider quota pause. Live status announcements coalesce to one per state change; polling does not reset focus/scroll. Local emergency-stop control must be keyboard accessible in companion interface/CLI documentation.


Implementation notes (T41, 2026-11-07): ModeSwitch is a pill pair of links (Chat | Agent) in the mobile header for the owner only; on wider screens the sidebar gains an Agent link (computer icon) above History — Team and Devices arrive with their tasks. Members see neither, and /agent routes show the owner-only notice. /agent: TaskComposer card (command textarea with a localized character counter and the note that Chat Send never runs tasks; Computer, Folder (workspace) and AI model selects; capability chips from the computer's offer ∩ the server grant, recipes never listed; info alert for an offline computer, warning for its emergency stop, info alert with the disabled reason for no computer / no Agent-verified model / no permission; BudgetSummary line) and a TaskList of cards (title link, computer · updated time, status badge). /agent/tasks/:id: a status card first (title, badge, computer · connectivity, stale-refresh warning, reconciliation warning with the acknowledgement checkbox, budget-used line, Stop task / Continue task / Start again as a new task / Delete task / Refresh, the command), then within layout.taskMax two columns at ≥ 1200px — plan (ordered steps: ordinal · tool label, state badge, target in mono, checks, reason, time, and an inline ApprovalCard with warning border: target, exact write text in a scrollable mono block, data-sharing notice, the 10-minute validity, Approve once / Reject; a stale plan or missing text disables Approve with the reason) and report (TaskReport, or its pending line) above a collapsed Activity log (latest 300 entries, truncation line). /agent/tasks/:id/report shows the report alone. Status and step badges use icon + text; unknown is a warning “Outcome needs checking”. Polling every 5 s while not final, only when the tab is visible, keeps focus and scroll; one polite live announcement per status change and one when an approval appears. No approval countdown is shown (the server starts the 10-minute window at the decision); the card states the validity instead. Owner input (Respond) is not built: see TRD “T41 implementation”. No new tokens (one icon path).

Implementation notes (T42, 2026-11-07): the sidebar gains Computers (computer icon) after Agent (send icon), owner only. /devices: a Pair card (pairing code field — spaces/dashes/lowercase accepted and normalized, invalid codes refused before any request; Find shows a warning-bordered comparison block with the computer name and the check code in large mono as XXXX-XXXX, the formatted code and expiry; Confirm this computer / Not my computer; not-found reads as expired, DEVICE_LIMIT names the limit) and a list of paired computers (name, connectivity badge, offered folder labels, last seen, emergency-stop warning, Permissions link styled as a button, Remove with a destructive ConfirmDialog whose Cancel is focused; removed computers listed muted). /devices/:id/permissions: the computer's offer (folders, tools; a changed offer waits behind a warning with Accept, which only narrows) and the grant form — per offered folder a read field and a create-new-files field (one subfolder per line, . = whole folder; a field only when the computer offers that tool), websites (exact origins, only when offered), data sent to the AI provider (checkboxes), AI providers (checkboxes), recipes disabled; lines the shared validator refuses are named before sending; Save sends the loaded revision; a conflict reloads and says so; Refresh keeps focus and unsaved edits. Nothing shows a token, pairing secret, key or path on the computer. Rename is not built (no route yet). No new tokens.

Implementation notes (T43, 2026-11-07): the task page, the report page and the task list ask for the latest snapshot at once when the tab becomes visible, gets focus or the network returns (never while hidden; the 5-second visible-only poll is unchanged). A paused task with budget left shows a warning "কাজটি থেমে আছে" that says nothing runs until the owner continues. TaskReport adds a note that listed files exist only on the named computer and that the download is the report, an "Opened as <final URL>" line for redirected sources, and a pending report keeps asking and has Retry. Settings gains ProviderStatusPanel (all signed-in people): per provider a state (ready / daily local limit reached / not available) with icon and text, the count of free chat models (the Agent-checked count for the owner only), today's local attempts labeled as an estimate, the model-list check time and the data-sharing note; Gemini and Groq appear only when configured; it contains no input or button. No new tokens.

Implementation notes (T17b, 2026-11-08): ModelPicker has a loading state. While GET /models has not answered yet (first load or Retry models), the chip shows "Free model খোঁজা হচ্ছে…" as plain text with no selector, and the composer's polite status line gives the same text as the Send reason (announced once). Empty or failed lists keep the unavailable text with Retry models. No new tokens.

## Team Workflow design extension

ModeSwitch labels Chat | Agent | Team, retaining existing tokens and keyboard/tab behavior. Mobile mode switch may be a native select with selected text visible; no crowded three-column dashboard. Existing TaskCard shows Team badge and current role rather than separate parallel employees.

New components: WorkflowTemplatePicker,RoleBindingPanel,WorkflowPreview,RoleTimeline,HandoffPanel,ReviewFindings,AggregateReport,ProvenanceTable. Text labels explain responsibilities and model/provider separately. Role avatars are decorative; never imply human staff. No fabricated live “typing” for an inactive/pending role. Only the running stage has active indicator.

Template picker gives a concise goal-oriented label and draft/execution limits. Binding rows show role, verified model, provider, Free status, capability availability and data-sharing scope. Selected roles<=4. Same-model review badge and shared task budget remain visible; unavailable required model disables Create with explanation. No advertised model “best” ranking without evidence.

RoleTimeline is vertical on all sizes: responsibility, pending/running/completed/failed/unknown state, output version, actual model, elapsed/attempt count and expandable handoff/evidence. On narrow screens provenance becomes labeled cards; no horizontally overflowing13-role board. Respect existing coalesced announcements and no focus reset on poll.

HandoffPanel shows source stage/output hash/version, bounded summary and referenced evidence, not hidden chain-of-thought. ReviewFindings groups blocking/warning/info with target/evidence and resolved/unresolved state. A missing/unknown check is warning/error text plus icon; “Approve anyway” cannot bypass verification. Remediation displays pass1 only, never unbounded review cycles. Existing explicit permission ApprovalCard remains a different control from a model's review verdict.

AggregateReport leads with verified outcome, then actual outputs, stage provenance, findings/remediation and limitations. Each described action marked Executed, Draft only or Not verified. Copy/export preserves those labels. Same-model/different-model distinction is present in UI and downloaded report; neither labeled independent professional audit.

Test keyboard role-binding selection, unavailable-provider state, long Bengali goal, budget pause between roles, stale handoff, unresolved review, cancel during review and mobile reopening. New components use existing theme/spacing/layout.taskMax tokens; no new palette or visual system.


## Research UI extension

Add research-intelligence Worker specialty to same role selector. Components:ResearchScopePanel,ResearchBackendPicker,ResearchEvidencePanel,SourceCard,ClaimCheckList. Use existing tokens/task layout;no fourth top-level mode or new charting framework. Backend labels distinguish Default public web and Optional Perplexity—verification required;never label an unverified API free.

SourceCard displays safe original/final URL,title,publication date if known,retrieval timestamp,status and evidence reference. Status labels:Discovered,Provider link—not opened,Retrieved,Retrieval failed. Unknown dates explicitly Unknown. External source link is separate from task action;click never changes support status automatically. Citation-copy reports success without implying claim verification.

ClaimCheckList labels Supported by retrieved evidence,Conflicting evidence,Unverified or Stale. Color accompanied by text/icon and concise rationale;no fabricated numerical confidence percentage. Inferences visibly labeled. Primary/official source preference indicated where assessed,not assumed from a provider's citation ranking. Contradiction expands both sources/evidence. Screen reader receives one snapshot-update status,not per-source polling noise.

AggregateReport includes as-of date,claim->source mapping,methods/limits,unopened sources and failed retrievals. Download/copy preserves uncertainty and execution labels. Test Bengali long URLs/claim wrapping,mobile20source list,missing publication date,conflicting source,stale page hash,disabled backend and out-of-budget retrieval. Evidence panel uses bounded cards/pagination,not an overflowing source table.


## Revision5 — approved redesign direction, inputs and memory

Design decision 2026-10-31: the owner reviewed three directions on the design canvas and chose direction 1 "হালখাতা" (paper ground, ink-navy text, ink-blue primary, khata-red reserved for the brand mark only, ledger-green for success; Tiro Bangla for headings and self-hosted Noto Sans Bengali for text), without the double red margin rule. The exact light/dark token values, font loading and the new chat layout (sidebar with recent conversations, 760px thread, right-aligned tinted user messages, unboxed assistant answers with a small model/Copy/Retry line, Rename/Delete in an overflow menu, compact docked composer) replace the Theme tokens and affected component rules in T22, in the same change as tokens.css and its test. T22 applied these values to the tables above on 2026-10-31.

New components (names reserved; states follow the shared Button/Input/Dialog rules above):

- Composer layout (revision5): text area on top; bottom row holds AttachButton (+, icon-only, accessible name "ছবি বা file যোগ করুন", aria-expanded), ModelPicker chip, flexible space, MicButton, then Send/Stop. On a 360px screen the row keeps all 44×44 targets; the model chip may shorten to "free" but keeps the full name as its accessible name. Controls for features that are not yet available are omitted, not shown disabled without reason; a gated feature (image) is shown disabled with its reason only after its gate task has run.
- AttachMenu: popover above the composer with Camera, Gallery and File items (48px rows, icon plus label); Escape and outside tap close it and return focus to AttachButton; Camera/Gallery hidden on devices without them.
- AttachmentChip: file icon, name (ellipsised, full name in title and accessible name), type, size and extracted character count, remove button; states extracting (progress text), ready, warning (near or over budget, truncated) and error (reason plus remove). ImageChip adds a 48px thumbnail; the stored-history placeholder reads "ছবি — সংরক্ষিত নয়" with name and size.
- Composer action button (T143, owner request 2026-12-23; replaces the separate MicButton): one round primary button on the right. Nothing to send = mic; text or a ready file = Send; answering = Stop. A tap on the mic starts and stops listening. Press and hold (350 ms, pointer or Space) listens until release, also over Send to add words at the caret. Neither releasing nor stopping ever sends; the next tap does. After a touch, focus stays off the text box so the keyboard does not open.
- DictationStatus: while listening, one line inside the composer row takes the place of attach, model and memory: a primary dot with "শুনছি…" and the spoken-language choice "বাংলা | English" (44px targets, `aria-pressed`, selected one on color.userBubble). The composer does not grow. The full instruction is announced in the polite live region. Errors appear as InlineAlert under the composer; after a language-not-supported error the language choice appears below it.
- MemoryIndicator: small text chip near the model chip, "স্মৃতি চালু" / "স্মৃতি বন্ধ", linking to the memory page; hidden when memory is empty and off.
- Memory page (Settings → স্মৃতি): profile text area ("আমার সম্পর্কে ও কীভাবে উত্তর দেবে"), list of notes with edit/delete, add field, count and size usage, on/off switch, explanation that memory is sent to the selected free provider with every turn. "Save to memory" opens a dialog prefilled with the selected message text, editable before saving.

Implementation notes (T78–T79, 2026-10-31): MemoryIndicator sits after the Free badge in the composer row and is a link (44px target, text only); "Save to memory" appears on each completed turn's meta line and prefills the owner's prompt (clipped to 500 characters). (Superseded by T143 above:) MicButton is a quiet round icon button (aria-pressed) that turns primary-filled with a stop icon while listening; during listening the text area is read-only (interim text shows there), Send is disabled with the reason "পাঠানোর আগে শোনা বন্ধ করুন" announced, and on stop only final words stay at the caret and focus returns to the text area. Dictation errors show as a danger-coloured line with icon under the composer (role alert) linked to the text area by aria-describedby. On narrow screens the model select shrinks with an ellipsis (full name stays in its accessible name and title) so nothing overlaps. T80: the composer row is [+][model chip][Free][memory chip] · [mic][Send]; the AttachMenu currently lists only "File — txt, csv, PDF, Word, Excel" (Camera and Gallery arrive with T81, not shown disabled before then). AttachmentChips sit above the text area as a labelled list with name, type, size and either "extracting", the character count, "large file: the first N characters will be sent" (warning border), or the reject reason (danger border); each has a 44px remove button named "<name> সরান"; a one-line notice under the chips says only extracted text leaves the device. A file with a problem, a file still extracting or no room in the budget disables Send with a visible reason. Sent messages show read-only chips (name, type, size, characters). On phones the composer status (reason, counter, error) takes its own full-width line under the controls; below about 340px Mic and Send wrap to a second row on the right. T81: the AttachMenu lists Camera (touch devices only, capture=environment), "ছবি — gallery বা folder থেকে" and File; when no free model can read images the two photo items stay visible but disabled, with the reason as a line inside the menu. A photo chip shows a 48px thumbnail, name, "ছবি", size and "ছবি ছোট করা হচ্ছে…" or "প্রস্তুত · location তথ্য মুছে ফেলা হয়েছে"; a second photo becomes an error chip ("প্রতি বার্তায় একটি ছবি দেওয়া যায়।"). While a photo is attached the model picker lists only image-capable free models. The notice under the chips says the photo goes to the free provider and is not stored. Sent messages show "ছবি — সংরক্ষিত নয়" with name and size.

Accessibility: every new control is keyboard operable; file input is a real input element behind the menu item; recognised speech is inserted as normal text so screen readers read it; chips are a labelled list; errors are linked to the composer with aria-describedby. Bangla strings for all new states are added to bn/en dictionaries with identical keys.


## Revision6 — admin panel for paid providers

Settings gains "AI provider ও খরচ" (owner only). Components: ProviderKeyCard (password-type input with visible label, Save, status chip "সংরক্ষিত · ••••abcd", provider limit line, Replace and Delete with ConfirmDialog; the saved key is never placed back into any input), PaidModeSelector (native radio group: বন্ধ / প্রতিবার জিজ্ঞেস করবে / নিজে থেকে, with one-line explanations; choosing নিজে থেকে opens a confirmation dialog), BudgetForm (monthly limit in USD and daily paid-call cap, numeric inputs with units, current use shown as estimate), PaidModelList (checkbox per model with input/output price per million tokens). Warnings use the warning token, never a new color. PaidConfirmDialog follows the Dialog rules: heading, model, worst-case estimate, remaining budget, primary "paid দিয়ে পাঠান", secondary Cancel (default focus). Paid answers show a small "paid · ~$0.0012" text after the model name in the message meta line; free answers show "free". Strings exist in bn and en.


Implementation notes (T86, 2026-11-01): the panel lives at /settings/providers, reached from an "AI provider ও খরচ" card on Settings (no new nav item). A readiness line lists what still blocks paid answers. The key status chip is a surface-muted pill; the no-provider-limit message is a warning InlineAlert. Replace and Delete both confirm first with Cancel focused (ConfirmDialog gains initialFocus). The mode radios keep their saved value until the server answers; নিজে থেকে changes only after its dialog. PaidModelList shows the approved models first (preference order) and a search field over approvable models (50 shown at a time, 20 allowed). Amounts use formatUsd: "$" plus locale digits, four decimals under one dollar. In chat a paid notice line (info icon) shows under the pending answer while it generates; the meta line shows "free" or "paid · ~$x" after the model ID, using the reported cost when known and otherwise the estimate. No new tokens.

Implementation notes (T87, 2026-11-05): the key card adds the reset period to the limit line ("প্রতিদিন নতুন হয়" / "মোট, নতুন হয় না"), a warning InlineAlert when the provider limit resets daily, a "যাচাই: <time>" line and a secondary "আবার যাচাই করুন" button beside Replace/Delete. Amounts that are above zero but under $0.0001 read "<$0.0001" (paid label "paid · <$0.0001", month usage); others keep "~$x". After a local-limit error the chat alert can name another free model that still has room and offer "<model> ব্যবহার করুন", which only changes the picker. The first-message notice mentions the approved paid model. No new tokens.

## Revision7 — members admin and member experience

Settings gains "সদস্য" for the owner: MemberList as a list of cards on mobile and a table on desktop (email, name, status chip active/suspended, daily limit input, today's use as "১২ / ২০", last active); InviteForm with labelled email, name and daily-limit fields; PoolSummary line ("পরিবারের free সীমা: ৪৫ · সদস্যদের দেওয়া: ৩০ · আপনার জন্য: ১৫"); Suspend/Remove use ConfirmDialog, Remove offers a separate "তাদের সব data মুছে দিন" checkbox defaulting off. Members see the same app shell without admin, provider, members, devices, Agent and Team entries; the account menu shows their name/email and role "সদস্য". A blocked page for suspended or uninvited identities uses the existing InlineAlert pattern with no app data. Quota wording for members (T90): when their daily share is used up, the Chat InlineAlert says "আজকের জন্য আপনার free উত্তর শেষ। কাল (ঢাকা সময় সকাল ৬টার পর) আবার চেষ্টা করুন, বেশি দরকার হলে owner-কে দৈনিক সীমা বাড়াতে বলুন।" (en: "Your free answers for today are used up. Try again tomorrow (06:00 Dhaka time), or ask the owner for a higher daily limit."); the shared minute cap keeps the general LOCAL_QUOTA text. T91 implementation (2026-11-05): /settings/members (owner only) shows, in order, an info InlineAlert reminding the owner to add (and later remove) the email in the Cloudflare Access "Family members" policy; a "দিনে free উত্তর" card with the PoolSummary line, the pool field (1 to the configured maximum, never below the assigned shares) and an "একসাথে কয়টি উত্তর" select 1–3; the InviteForm (Bangla or Latin digits accepted; one invitation ID reused across retries of the same invitation); the MemberList table with a visible row header per member (name or "(নাম নেই)", email), status chip, a per-row limit field with its own Save, today's use, last active (or "এখনো login করেননি"), and Suspend/Resume and Remove buttons whose accessible names include the member. Below 768px the table becomes stacked cards with a small muted label above each value. Settings shows the সদস্য and AI provider cards to the owner only; the Account card says "{name} হিসেবে sign in · {role}" (no email: GET /me never returns one). For a member, Settings shows "আজ আপনার free উত্তর: {used} / {limit}"; /settings/members and /settings/providers show a "পাওয়া যাচ্ছে না — এই পাতা শুধু owner খুলতে পারেন।" notice inside the shell without calling any admin API. The access-denied text now reads "এই account দিয়ে RAR-AI ব্যবহারের অনুমতি নেই, অথবা access বন্ধ করা হয়েছে। Owner-এর সাথে যোগাযোগ করুন, অথবা অন্য account দিয়ে sign in করুন।" No new tokens.

## Chat-style refresh (owner request 2026-10-31)

The owner found the revision5 screens cluttered and asked for a ChatGPT-like layout with the same colours. Colour tokens are unchanged; these rules replace the conflicting parts above.

- Typography: all headings in Noto Sans Bengali 600 (no serif); brand "RAR-AI" 20px 600 with the small brand mark.
- Sidebar: quiet rows (44px, radius.card) for New chat (pencil icon), History (and, for the owner, Agent and Computers), recent conversations, and at the bottom an account row (2rem initial circle in color.primary/color.onPrimary, name, role, unfold icon) that opens a small menu above it (color.bg, color.border, radius.dialog, shadow.overlay, z.modal; T142: the row is fixed at the bottom of the sidebar and drawer, only the part above it scrolls) with Settings, Help and, after a subtle separator, Log out — owner decision 2026-11-08, T22b; public pages without a session keep History/Settings/Help rows; hover and current row use a surface fill, no inset bar, no filled New chat button. Mobile header: menu toggle, brand and a pencil "New chat" icon link on the right.
- New chat: no title row; a centred h1 greeting "আজ কী নিয়ে সাহায্য করতে পারি?" / "What can I help with?" with the free-model line under it. At ≥768px the composer sits directly under the greeting, slightly above the vertical centre; on phones the greeting is centred and the composer stays docked at the bottom.
- Conversation: a 44px title row (16px, 500, ellipsised) with the ⋯ menu; the menu is a surface panel (radius.card, borderSubtle, shadow) of 44px rows with icon + label (pencil Rename, trash Delete in danger text), surfaceMuted hover.
- Waiting (T23): on Send the owner's message and the pulsing "উত্তর লেখা হচ্ছে…" line appear immediately, before the server accepts the turn; the composer keeps the draft until acceptance. If acceptance is refused the placeholder disappears and the alert explains why.
- Messages: owner message on userBubble with radius.composer on all corners, max 80% (88% on phones); assistant unboxed; turns 32px apart. Under a completed answer: icon-only Copy and Save-to-memory buttons (accessible names and tooltips unchanged), then the model ID in muted xs text. A pending answer shows a small pulsing dot (static under reduced motion) with "উত্তর লেখা হচ্ছে…". Retry is a pill button with a refresh icon.
- Composer: surface card with radius.composer, color.border edge and shadow.overlay; focus shows a primary edge (1px border + 1px ring) instead of the thick focus outline around the card, while inner controls keep their own focus rings. Bottom row: [+] [model picker] [Free] [memory] · [mic] [Send]. The model picker is a borderless native select (sm, 500, pill hover). Free is a small surfaceMuted pill in success text. MemoryIndicator is a bookmark icon plus "স্মৃতি চালু"/"স্মৃতি বন্ধ" (phones: icon only when on; the text stays its accessible name and tooltip; "off" always shows text). The hint, reason, counter, listening and error text moved to one centred xs line under the card (hint hidden on phones). The AttachMenu opens above the whole composer card (never over the text area), width fits its labels up to 360px.
- Inputs use radius.card; buttons radius.pill.

### T151 — Knowledge on the Memory page (owner decision 2026-12-23)

- Last section of the Memory page: title "কাজের knowledge", one hint line, then a row of three buttons: add from file (primary), new note, download all.
- Notes are closed rows with only the title; a press opens the text with Edit and Delete. A search field appears above five notes. The editor has a title (new notes only) and a text box of six lines.
- Its strings live in web/src/features/memory/knowledgeText.ts beside the lazily loaded page (N03).

### T152 — Connected bots (owner decision 2026-12-24)

- Settings, owner only: section "যুক্ত bot" after the AI status. One row per site: name, then "চালু/বন্ধ · আজ ৩০টির ১২টি", the switch on the right, and below it the daily limit in a 64px number box (saved on Enter or on leaving the box; 1–200). A site without a key shows "এখনো যুক্ত নয়" and its switch is disabled. Last line: how many notes are shared, with a link to the Memory page.
- Knowledge note, owner only: the switch "Bot-কে দেখাও" on the left of the note's buttons. A closed row of a shared note carries the small word "Bot" at its end.
- The switch is the shared component `Switch` (the T146 memory switch, moved out of the Memory page).

### T150 — model list, Auto and waiting (owner request with screenshots 2026-12-23)

- ModelPicker is a text button with the app's own list, not the system select: one layout.touchMin row per choice, name left and provider right, at most 300px wide and 320px (or half the screen) high, opening above the button. Select-only combobox with listbox: arrows, Home, End, Enter, Escape; the focus ring is drawn inside the button because the text box touches it.
- "Auto" is first and is the default when more than one free model exists. The model that answered stays named under the answer.
- When another answer is still running, the sent message appears at once with one line saying it goes next; Stop cancels the wait and keeps the draft. No red alert.
- InlineAlert: Dismiss is an icon button at the end of the first line, paragraphs have no outer margin. A quote in an answer has a thin start line instead of a wide indent.

### T160 — today's usage ring and composer line (owner requests 2026-12-25)

- Owner sketch 2026-12-25: a small pie/ring next to the Owner row at the bottom of the sidebar showing today's free answers used and left; any colours are fine. Second request the same day: a usage line under the composer beside "Auto · Free · Memory on", like "Session: 3% · resets in 1h 22m".
- **UsageRing** (web/src/features/usage): a 20px decorative ring between the name and the unfold icon, then today's used share as type.xs text with tabular digits ("৩০%"). The coloured arc is what is used; the rest is the borderSubtle track. Colour by share left: 40% or more color.success, 15% to 39% color.warning, under 15% or nothing left color.danger. Existing tokens only; the arc eases with motion.normal and stays still under reduced motion.
- **ComposerUsage**: in the model row after the memory chip, a 14px ring with "আজ ৩০%" and "· ৫ঘ ২০মি পরে নতুন" (the time until the daily count starts again at UTC midnight, 06:00 Dhaka, refreshed every minute). Below 420px only the ring and the share show. Not a control.
- Numbers come only from GET /api/v1/usage, read once for both: a member's daily share, otherwise the owner's OpenRouter line (what the family pool leaves the owner). The tooltip and the account row's accessible description read "আজ free উত্তর: {used} / {limit} ব্যবহার, বাকি {left}।"; the composer line adds "{time} পরে নতুন হবে।" for screen readers. The account row's accessible name is unchanged. Colour is never the only signal.
- It is read when the app opens, when the tab becomes visible again and after every answer. A failed read shows nothing and no alert. No new route, limit or token.

### T149 — profile, app and update popup (owner request 2026-12-23)

- **Profile** is the first Section on Settings: the role beside the title and Log out in the header; then one line with Avatar 3rem, "Your name" with Save (enabled only after a change), Upload photo and Remove. On phones the photo buttons take a second line. Helper text on Settings is at most one short line per item (owner comments 2026-12-23). The Avatar (photo or initial) is also in the sidebar's account row and follows at once. The photo's middle square is used.
- **App**: one Section with the browser's install button when it is offered, otherwise a disclosure with this device's steps, or "Installed". Below it the app link (`<origin>/help`, which has the button and steps for every device) with Copy.
- **App information**: four surfaceMuted tiles (radius.card, xs label, sm value): version and date, offline mode, internet, data on this device. Header buttons: What's new (disclosure) and Check for update. Last row, danger button with confirmation: Clear & reload removes only cached app files on this device. RAR-AI saves nothing offline, so there is no "pending sync" tile.
- **UpdatePopup** replaces the alert at the top of the page: surface box, radius.dialog, shadow.overlay, z.toast, icon, one title, one muted line, Update and close. Bottom centre on phones, bottom right from 768px; in Chat it sits above the text box. Closing hides it until the next check or reload.
- **Chat text box** (owner comment 2026-12-23): one line, "+" and the action button are layout.composerMin high, so 40px with a mouse and unchanged 36px on touch. Its text is type.message with a mouse and 16px on touch.
- Version is `1.<T-task number>` in web/src/features/settings/releases.ts; add an entry with every visible change. The strings of these Sections are in web/src/features/settings/text.ts (both languages, same keys by type), because the shared dictionaries count toward the N03 budget.

### T146 — one layout for every page (owner request 2026-12-23; replaces the conflicting layout rules elsewhere in this file)

- Building blocks in web/src/components/Page.tsx, existing tokens only. **Page**: one column, 12px between parts; Task uses the 1120px width. **PageHeader**: optional back link, h1 with the page's actions at the right, one muted line. **Section**: surface card (radius.dialog, borderSubtle, 16px padding) with an 18px icon, a type.base heading, an optional muted line and actions at the right. **SectionFooter**: muted note left, main button right. **Note**: one quiet info line; anything that needs an action stays an InlineAlert. **UsageBar**: 6px decorative bar, warning colour when full; the text beside it always has the same numbers.
- Several items of one kind are divided rows inside one Section, never a grid of cards. This applies to History, tasks, computers, members, notes, providers and paid models, and replaces the 1px hover lift of UI02 on History rows and task cards.
- **Settings tabs**: General, Memory, AI & cost and Members sit above all four `/settings` pages as links with aria-current; the last two are for the owner only. They replace the cards on Settings that only linked to those pages. Tab icons are hidden on phones.
- **Settings**: Profile and Log out first (T149), then Appearance (label left, select right), free providers with usage bars, Backup with its two buttons in the header.
- **Members**: the list comes first. Save appears only after a limit is changed. Suspend, Resume and Remove are in the row's ⋯ menu; the confirmations are unchanged. Below 1024px each member is a compact block instead of a table row.
- **AI & cost**: status and spending with bars, key, three mode choices side by side, budget, then models. Approved models always show; the others start with 8, "Load more" adds 20, and search covers all.
- **Memory**: switch in the section header, profile, notes with icon buttons for edit and delete (accessible names unchanged).
- **Agent, Task, Report, Computers, Permissions, Help, History**: the same blocks. Status and Refresh sit beside the title. Computers lists paired computers before the pairing form. Welcome, Access denied and Not found are centred with the robot.
- **New chat**, top to bottom: robot, greeting, muted line, starters, text box, model line. On phones the starters, text box and model line stay at the bottom.
- **Model line**: model picker (native select, max 220px), Free/Paid badge and MemoryIndicator with its text, centred directly under the text box in every chat. It replaces their place in the T144 top bar, which now holds only the chat name and ⋯. While a phone keyboard is open the line hides, except the "no model" message with Retry.

### T145 — app icon (owner request 2026-12-23)

- The robot's head, smiling, on a color.brand to color.primary gradient tile; fixed illustration colours in both themes. Files: 192 and 512px rounded, 512px maskable (head inside the central 80%), 180px for iPhone. Source: scripts/generate-icons.mjs. New drawings get new file names, because installed apps refresh an icon only when its URL changes. The small brand mark inside the app is unchanged.

### T144 — phone-style chat (owner request 2026-12-23; replaces the conflicting chat rules above)

- Composer: one line. A round "+" (44px, surface, borderSubtle) sits left of a pill (radius.composer, surface, border) that holds the text box and the action button (36px circle in a 44px target). An empty box is one line on every screen and grows up to the T126 ceiling. Warnings and attachment chips sit above the line. The status line takes room only for a reason, counter or error; the Enter hint is for screen readers only. AttachMenu opens above the line.
- Listening: "বাংলা | English" replaces "+", and the empty box shows "শুনছি…". No extra line.
- Top bar: chat name, model picker (max 220px, 112px on phones), Free/Paid badge, MemoryIndicator and ⋯ in one 44px translucent bar that stays on top while scrolling (it scrolls away at heights up to 560px). A new chat has no name and centres the rest. If no model is available, the message and Retry use a second line.
- MessageBubble: type.message; owner on color.userBubble at the right, assistant on color.assistantBubble at the left; radius.dialog and a 6px tail at the lower outer corner. Max width 80% and 88% (84% and 92% on phones). 8px between question and answer, 16px between turns. Waiting, failed and unsaved notes are inside the assistant bubble; copy, read aloud, save, model and cost stay under it. Headings in an answer use type.base. Tables and code scroll inside the bubble.
- Money amounts (৳, টাকা, Tk, BDT, $ and "/-", Bangla or Latin digits) are weight 600 in both bubbles, except inside code, links and table headers. Display only: stored, copied and spoken text is unchanged.

## Revision8 — Connections, Router plan and ticket thread (with 8.1 ladder and handoff)

Uses existing tokens, components and the হালখাতা direction only; no new colours. Connections page (/settings/connections, reached from a "AI connections" card on Settings, owner only): one Card per provider in a single column; status pill (বন্ধ / প্রস্তুত / মনোযোগ দরকার) using the existing neutral, success and warning pills; key input follows ProviderKeyCard (revision6) exactly; two Switch rows "Chat-এ ব্যবহার" and "Router-এ ব্যবহার"; MoneyInput for monthly budget and per-ticket cap; EndpointPolicyLine in muted xs text with the source date and a warning InlineAlert when the policy is older than 30 days.

PlanCard (Router mode of the Agent composer): ordered list of steps; each row shows step text, provider · model in mono xs, a "কেন" disclosure, data-class pill (P0/P1/P2), worst-case cost; footer with total worst-case cost, budget left and buttons Approve (primary), Change model (secondary), Cancel (ghost). Approve is disabled while any step is unavailable; the reason is an InlineAlert above the footer, never a tooltip only.

Ticket thread (task detail): existing timeline plus worker events with role and provider labels; review events shown as quoted cards; a disagreement banner (warning InlineAlert) stays until the owner chooses; the follow-up box sits under the timeline with a stage picker defaulting to the stage that asked. Status names use the R39 list in Bangla and English. All controls keyboard reachable, 44 px targets, 320 px reflow, no information by colour alone.


Revision8.1 (R42), existing tokens and components only. LadderLine: a neutral pill per plan step reading "RAR-AI", "Free", "আপনার app" (handoff) or "Paid" plus, when a rung was skipped, a muted xs reason. HandoffCard (Card inside the ticket thread or under a blocked Chat message): heading "আপনার নিজের app-এ চালান"; the prompt in a read-only mono block with a Copy button (secondary); an "Open ChatGPT / Claude / Gemini / DeepSeek" link button (secondary, opens a new tab, external-link icon, only addresses from the T97 list); muted xs line "RAR-AI এই app-এ login করে না, পড়েও না"; a Textarea "উত্তর এখানে paste করুন"; buttons "উত্তর ব্যবহার করুন" (primary, disabled while empty), "Subscription limit শেষ" (secondary), "বাদ দিন" (ghost). For P2 a warning InlineAlert names the app and needs a checkbox before Copy is enabled. A pasted answer is shown as a quoted card with the label "আপনি <app> থেকে paste করেছেন — যাচাই হয়নি". PaidConfirm: InlineAlert-style confirmation with provider · model in mono xs, worst-case cost, budget left, buttons "নিশ্চিত করুন" (primary) and "ফিরে যান" (ghost); shown for every paid step. Keyboard reachable, 44 px targets, 320 px reflow, status never by colour alone.

## Revision 8.2 UI additions (2026-11-10, owner-approved; exact components fixed in each task)

- Model picker (T87c, implemented): a native optgroup "Paid (প্রতিটি উত্তরের আগে জিজ্ঞেস করে)" after the free models, items "<model> · Paid"; the selected paid model shows a "Paid" badge in --color-warning instead of the green Free badge; the estimate appears in the existing confirmation dialog, not in the list; hidden while an image is attached; never shown to members; a new chat starts on the first free model.
- Paid panel (T87b, implemented): two TextInputs in the budget form, "Claude (Anthropic), মাসে কত USD" and "GPT (OpenAI), মাসে কত USD" (hint: inside the monthly budget, 0 blocks), saved with the budget button; one muted usage line per family ("{family} এই মাসে: {cap}-এর মধ্যে {committed}"); revision conflicts as in T86.
- Chat ⋮ menu (T19b, implemented): Download Markdown and Download HTML (file icon), Print / PDF (new print icon), Share (new share icon, only when the device can share files), disabled while an answer is being written; the print view shows only the chat in system colours (CanvasText on Canvas, GrayText rules) so it prints black on white in either theme — the one documented exception to token colours.
- Model picker and provider status (T96b, implemented): Workers AI models show as "<model> · Cloudflare" (title "Cloudflare Workers AI"), like Google and Groq; the status panel and the usage line list Cloudflare Workers AI when configured.

## Revision9 UI extension (architecture approved 2026-11-10; exact components fixed in each implementation task)

- Sidebar: a "Business" group below Chat and Agent, visible only to the owner and people with a business role; workspace switcher inside it. Existing tokens and components only; no new colours.
- Report view: number cards (value, label, range, timezone, currency) each with a source/freshness chip; partial and stale states use the existing warning style; the AI explanation block is labelled "AI explanation" and sits below the numbers, collapsed when absent with the "numbers only" note.
- Assets: connection status badge (Connected · read only / Needs attention / Revoked), last check time, key shown as ••••last4, Revoke as a destructive button with the existing confirmation dialog.
- Members per workspace: role select limited to the four roles; the owner's own row is fixed; removal uses the confirmation dialog.
- Not found / no permission screens reuse the existing empty-state component with plain text; no tenant or workspace names leak into the not-found view.
- Bangla and English strings for every new label, same accessibility rules (keyboard, focus, axe clean at 360 px and desktop).

## Revision 9.1 — conversation actions in the sidebar (T125, owner-approved 2026-11-11)

- Component `OverflowMenu` (web/src/components/OverflowMenu.tsx): the existing disclosure pattern (⋯ icon button with aria-expanded/aria-controls, a panel of plain buttons; not an ARIA menu), same tokens as the chat title menu (surface, border-subtle, radius.card, shadow-overlay, 44 px rows, danger text for destructive). Opening focuses the first item; Arrow Up/Down, Home and End move; Tab leaves and closes; Escape or a tap outside closes and returns focus to ⋯. Opens upward when there is no room below.
- Sidebar recent rows: link + ⋯. A tap opens the chat as before. Press-and-hold (500 ms, cancelled by a move of more than 10 px), desktop right-click and the keyboard context-menu key open the same panel instead of the browser's link menu (`contextmenu` default prevented; `-webkit-touch-callout: none` and no text selection on the link). On pointer devices ⋯ shows on hover, focus, the open chat or an open panel; on touch devices it is always visible.
- Items now: Rename (existing dialog with revision conflict and Reload) and Delete (existing confirmation, Cancel focused). Renaming the open chat updates its title in place; deleting it returns to a new chat.
- Prepared, not implemented (each needs its own approval; Pin and Archive need a migration): **Pin** (icon `bookmark`), **Archive** and **Move to project** (P9-A) join the same `items` list in this order: Rename, Pin, Move to project, Archive, Delete (destructive last). No new component or token is needed.

## Revision 9.1 — on-screen keyboard and composer (T126, owner-approved 2026-11-11)

- Viewport meta adds `interactive-widget=resizes-content` (with `viewport-fit=cover`): Android Chrome 108+ and the installed PWA shrink the layout viewport when the keyboard opens, so the sticky composer stays above it and nothing jumps when it closes.
- Fallback for browsers that ignore the hint: `--keyboard-inset` is a runtime value (not a design token) set on `<html>` by web/src/lib/keyboardInset.ts from `visualViewport` (covered height, ignored below 80 px so address-bar changes do nothing), plus `data-keyboard="open"`. The composer uses it as its sticky `bottom`; with the keyboard open the safe-area bottom padding drops to `--space-2` (no blank band). With resizes-content the inset is always 0.
- Composer text box: at most `min(240px, 30% of the visible height)`; longer text scrolls inside the box, so Send, Stop, the model chip and attachments never leave a 320 px screen. Desktop keeps the 240 px ceiling. No new colour, spacing or component tokens.

## Secret warning panel (T128b, owner request 2026-12-14; design: CHAT_SECRET_PROTECTION_DESIGN.md §4 and §8)

- Where: first item of the composer `topSlot`, above the text box, inside the composer card. It is the existing alert component (`alert-danger` for Block: API key, private key, login token; `alert-warning` for Confirm: card, password or PIN, account number) with `--space-3` padding and a list indented by `--space-6`. No new colour, spacing or component tokens.
- When: on Send (and on a resend), the same shared detector as the server runs on the message and on every extracted attachment text before anything is created or sent; it also opens on a server `SECRET_BLOCKED` / `SECRET_CONFIRM_REQUIRED` answer (details are validated: known kinds, unique, positive counts; anything else falls back to the error alert). The server check stays authoritative.
- Content: a heading, one sentence and one line per kind with its count ("API key: 1"). Never the value, a fragment of it or the masked text.
- Actions, in order: **Mask** (primary, focused when the panel opens), **Edit**, **Not a secret — send** (only when every finding is Confirm tier and the server did not say Block), **Cancel**. Escape = Cancel. Edit and Cancel keep the draft and files and return focus to the text box.
- Mask replaces each finding in the draft and in attached text files with `[removed]` / `[সরানো হয়েছে]` on the device, announces "Masked N. Review the message, then send." and never sends; the person presses Send again.
- Not a secret — send adds `secret_override {kinds, text_sha256}` for exactly that text and those files; any change to the text or a file closes the panel, so a confirmation is never carried over. The conversation title of such a message is built from the masked text.
- Layout: at most 55 % of the visible height (`(100dvh − --keyboard-inset) × 0.55`), scrolling inside; with the keyboard closed, all actions are visible at 360 × 780 and the text box stays below the panel. Buttons keep the 44 px target. Bangla and English, light and dark.

### Memory save (T128c)

Profile, new note, edit note and Save to memory use the same warning panel on save. Any detected kind blocks saving. The panel offers Mask, Edit and Cancel. It never offers a confirmation override. Mask edits the draft locally and returns focus to the field. Saving requires a second explicit action. A server refusal keeps the text editable and uses the localized MEMORY_SECRET message.

## Revision 9.1 — smart chat scrolling (T127, owner-approved 2026-11-11)

- The page (window) is the scroller, as before. Opening a chat: back to the saved reading position if the person was reading older messages and no new turn arrived; otherwise the latest message, which ends just above the docked composer.
- Sending or retrying always goes to the latest. Streaming text, keyboard open/close (T126), rotation and content that grows after rendering follow only while the person is within 80 px of the end; once they scroll up, nothing moves.
- "সর্বশেষ বার্তায় যান" / "Go to the latest message": a secondary pill button with the new `arrowDown` icon, centred just above the composer (`aboveSlot`), shown only when not at the latest; smooth scroll unless reduced motion. No new colour or spacing token.
- Positions are kept per conversation in memory and sessionStorage (this tab only, last 50 chats; ignored if storage is blocked).

## UI02 — Apple-style motion polish (owner request 2026-12-21)

The owner asked for Apple-like smooth scrolling, premium polish and smooth screen transitions. Tokens: `motion.emphasized`, `motion.ease`, `shadow.raised` (table above). Implementation: web/src/lib/motion.ts, styles/base.css and the module CSS named below. Everything here is off under `prefers-reduced-motion: reduce`.

- **Screen change**: on a push or back/forward navigation to another path, `main` fades in from opacity 0 and settles from 98.5 % scale, anchored at its top so it never adds scrollable height or fires a scroll event, with `motion.emphasized` (Web Animations, no remount, so drafts, focus and T127 positions are untouched). The first render and replace navigations (for example `/chat` → `/chat/:id` after the first send) do not animate.
- **Wheel glide**: on the page (window) scroller only, one mouse-wheel notch (pixel delta ≥ 50 and whole, or a line delta) becomes an exponential glide (time constant 90 ms). Trackpads, touch, keyboard, scrollbar drag, Ctrl/⌘ zoom, horizontal wheels, inner scrollers (code blocks, composer text box, drawer, dialogs) and any open dialog keep native scrolling. Any scroll the glide did not make, a key, pointer or touch press, or a hidden tab stops it at once, so T127 follow and "Go to the latest message" always win.
- **Dialogs**: the panel scales from 0.97 and fades in with `motion.emphasized`; the backdrop fades in with `motion.normal`. Closing is immediate.
- **Drawer**: slides with `motion.emphasized`; the scrim fades in with `motion.normal`.
- **Press and hover**: buttons scale to 0.98 while pressed (`motion.fast`). On hover-capable pointers, Agent task cards and History rows lift 1 px with `shadow.raised`.
- **Messages**: no entrance animation. A fade on every turn when a chat opens would lower text contrast while it runs, and the chat already scrolls the new turn into view.
- **Scrolling containers**: the drawer, dialogs and Quick find use `overscroll-behavior: contain`, so reaching their end never scrolls the page behind.
- No new colour or spacing token. No animation may grow the page's scroll area (only fades, top-anchored shrink-to-fit scale and upward lifts), so T127 never sees a scroll it did not cause.

## InstallHelp — install on phone, laptop and desktop (T139, owner request 2026-12-22)

- Component `InstallHelp` (web/src/components/InstallHelp.tsx, styles InstallHelp.module.css with existing tokens only) replaces the one-line install text on public `/help` (F06, R07). No personal API call.
- States: `installed` (running standalone, or `appinstalled` fired) shows a success status line and no button; `available` (Chromium fired `beforeinstallprompt`, captured once at startup by web/src/lib/installPrompt.ts) shows a primary **Install app / App install করুন** Button that opens the browser's own dialog once; `manual` shows steps only. A dismissed dialog shows a muted status line and keeps the steps.
- Manual steps are always visible for three platforms, the detected one first with an **This device / এই device** pill: Android (Chrome, Edge, Samsung Internet), Windows/Mac/Linux (Chrome or Edge; Safari 17+ File → Add to Dock), iPhone/iPad (Safari Share → Add to Home Screen). Platform detection only orders the list. Footer note: Firefox cannot install; sign in once in the app window; updates use the existing update notice.
- Accessibility: section labelled by its h2, h3 per platform, ordered lists, status lines use role=status; no serious axe violations in light and dark at 360 px and no sideways scroll.

## T154 — Short notices (owner request 2026-12-24)

- The first-message dialog has at most three short sentences: what goes to outside AI providers, that they may keep and use it, and what never to send. Provider names and paid use stay in Settings.
- Bot notices are one or two short lines: microphone hints name the browser's service, the AI question says it goes to an outside AI, and "I do not know" does not list everything the bot can do.
- When the site's own Permissions-Policy turns the microphone off, the bot says that the microphone is off on this site and asks to type; it does not pretend to listen.

## T166 — Decision preview

API-only increment; no new screen, interaction, UI tokens, or Chat Send behavior. A future dedicated UI requires separate design and acceptance review.

## T167 — Decision Intelligence

Owner-only lazy settings page; English/Bengali labels with existing semantic theme tokens and reusable Page, Section, Fields, Buttons, InlineAlert and ConfirmDialog. Desktop: editor and memory columns; narrow screens: stacked, wrapping settings tabs and single-column rating inputs on small phones. Native labels/fieldset/legend, accessible disclosure for optional AI and history, loading skeleton, error and explicit persisted success. Show score explanation, result ranking and an advisory-only / review warning; no approve-execution control. Saving and feedback are separate operations; history export is a local file download; record deletion requires confirmation. No new external asset.

## T168 — ASI Command Center

Owner-only lazy-loaded settings page (`/settings/command-center`) with feature-local bilingual (`bn`/`en`) copy (`web/src/features/commandCenter/text.ts`) and token-only CSS Modules (`commandCenter.module.css`, zero raw colors, zero inline styles) to stay within the N03 `<= 205 KiB` initial JS budget. Uses shared `Page` (`wide`), `PageHeader`, `Section`, `Note`, `Button`, `Icon`, `InlineAlert`, and `Skeleton`. Renders responsive auto-fit KPI grid, immutable safety boundary checklist, workspace status cards, review-only RSI signal cards, and an accessible horizontally scrollable model evaluations table (`role="region"`, `tabIndex={0}`, `font-variant-numeric: tabular-nums`). Passes WCAG 2.2 AA axe checks in light and dark themes on desktop and mobile (360 px) with zero horizontal overflow.

## T169 — Office OS (Tally & BOM Audit)

Owner-only lazy-loaded settings page (`/settings/office-os`) with feature-local bilingual (`bn`/`en`) copy (`web/src/features/officeOs/text.ts`) and token-only CSS Modules (`officeOs.module.css`, zero raw colors, zero inline styles). Includes file upload/paste editors, editable BOM rows, synthetic demo loader, wrapping action rows (zero overflow down to 320 px), tabular-numeral KPI cards, SHA-256 source receipt, filterable Exception Ledger, BOM Wastage Audit table, local CSV export, and `@media print` A4 print stylesheet using CSS System Color keywords (`Canvas`, `CanvasText`, `GrayText`) with `:global(body.rar-print-office)`. Passes WCAG 2.2 AA axe checks in light and dark themes on desktop and mobile.

## T170 — L0–L4 Cascade Plan Preview

Owner-only lazy-loaded settings page (`/settings/cascade`) with feature-local bilingual (`bn`/`en`) copy (`web/src/features/cascade/text.ts`) and token-only CSS Modules (`cascade.module.css`, zero raw colors, zero inline styles). Uses responsive wrapping controls, stage editor cards (1–6 stages, <= 4 roles), KPI summary grid, shared budget & safety boundary checklist, and ordered `PlanCard`/`LadderLine` step previews displaying selected rung badges, explicit skipped-rung reasons, worst-case micro-USD cost, and no execute button. Passes WCAG 2.2 AA axe checks in light and dark themes with zero horizontal overflow down to 320 px.

## T171 — Personal Jarvis Daily Brief

Owner-only lazy-loaded settings page (`/settings/daily-brief`) with feature-local bilingual (`bn`/`en`) copy (`web/src/features/jarvis/text.ts`) and token-only CSS Modules (`dailyBrief.module.css`, zero raw colors, zero inline styles). Features wrapping Asia/Dhaka date control, Copy/Download `.md` actions, local-only Web Speech Read Aloud/Stop button (`useReadAloud`), metadata summary cards, Decisions Waiting list, Grouped Routine KPI grid, Honest Source Coverage grid, and Markdown draft preview. Passes WCAG 2.2 AA axe checks in light and dark themes with zero horizontal overflow down to 320 px.

## T172 — Business OS Economics Simulator

Owner-only lazy-loaded settings page (`/settings/economics`) with feature-local bilingual (`bn`/`en`) copy (`web/src/features/economics/text.ts`) and token-only CSS Modules (`economics.module.css`, zero raw colors, zero inline styles). Renders responsive unit-cost inputs, synthetic demo preset, tabular-numeral KPI summary cards, 3-scenario sensitivity table (`Base`, `Conservative`, `Growth`) with explicit `UNREACHABLE` break-even badges, local CSV download, and `@media print` A4 print view using CSS System Colors (`Canvas`, `CanvasText`, `GrayText`). Passes WCAG 2.2 AA axe checks in light and dark themes with zero horizontal overflow down to 320 px.

## T173 — Governed RSI Evolution Studio

Owner-only lazy-loaded settings page (`/settings/rsi-studio`) with feature-local bilingual (`bn`/`en`) copy (`web/src/features/rsiStudio/text.ts`) and token-only CSS Modules (`rsiStudio.module.css`, zero raw colors, zero inline styles). Displays the 6 immutable constitution control cards (`HARD_REJECT`), live read-only L0 RSI signals, a baseline-vs-candidate evaluation form with `same_suite` checkbox and synthetic demo preset, deterministic verdict badge (`CANDIDATE_FOR_HUMAN_REVIEW`, `HOLD`, `REJECT`), violated control alert when blocked, delta KPIs, SHA-256 digest, Markdown preview, and local `.md`/`.json` packet download buttons (with zero apply, merge, or deploy actions). Passes WCAG 2.2 AA axe checks in light and dark themes with zero horizontal overflow down to 320 px.

