# 03 — Design system and UI specification

Reference [PRD](01_PRD.md) and [Flows](02_AppFlow.md). Direction: quiet personal workspace, readable Bengali, compact navigation and one primary action per state. Product text explains user choices, not internal stack details.

## Theme tokens

| Token | Light | Dark |
|---|---|---|
| color.bg | #F8FAFC | #0F172A |
| color.surface | #FFFFFF | #1E293B |
| color.surfaceMuted | #F1F5F9 | #334155 |
| color.text | #0F172A | #F8FAFC |
| color.textMuted | #475569 | #CBD5E1 |
| color.border | #64748B | #94A3B8 |
| color.primary | #1D4ED8 | #93C5FD |
| color.onPrimary | #FFFFFF | #0F172A |
| color.secondary | #334155 | #E2E8F0 |
| color.success | #166534 | #86EFAC |
| color.warning | #854D0E | #FDE047 |
| color.danger | #B91C1C | #FCA5A5 |
| color.focus | #1D4ED8 | #FDE047 |
| color.overlay | #0F172ACC | #020617CC |

Semantic status text uses surface background plus icon and text, not color alone. Verify actual combinations with automated contrast checks: normal text >=4.5:1, large text and UI boundaries >=3:1. Status colors never become decorative low-contrast text. Tokens are a specification, not a claim that rendered WCAG checks have passed.

## Typography and geometry

Font stack: system-ui, "Noto Sans Bengali", sans-serif; Bengali fallback must render correctly on target devices. Prefer system fonts; no remote font dependency. Code: ui-monospace, SFMono-Regular, Consolas, monospace. Weights 400 body, 500 labels, 600 heading; no artificial extra-bold Bengali.

| Token | Value |
|---|---|
| type.xs | 12px / 18px |
| type.sm | 14px / 22px |
| type.base | 16px / 26px |
| type.lg | 20px / 30px |
| type.xl | 24px / 34px |
| space.0 / 1 / 2 / 3 / 4 / 6 / 8 / 12 | 0 / 4 / 8 / 12 / 16 / 24 / 32 / 48px |
| radius.control / card / dialog | 8 / 12 / 16px |
| shadow.overlay | 0 12px 32px #00000033 |
| border.width | 1px |
| focus.ring / offset | 2px / 2px |
| layout.sidebar / contentMax | 264 / 880px |
| layout.header / touchMin | 56 / 44px |
| breakpoint.md / lg | 768 / 1200px |
| z.header / drawer / modal / toast | 10 / 20 / 30 / 40 |
| motion.fast / normal | 120 / 180ms ease-out |

360–767px: full-width single column, 16px gutter, drawer history, sticky composer respecting safe-area and visual viewport keyboard. >=768px: sidebar 264px, chat max 880px with 24px gutter. >=1200px remains constrained; do not stretch text lines. No horizontal page overflow; code blocks scroll internally. Composer min-height 88px, max-height 240px before internal scroll. Application uses dynamic viewport height with fallback.

## Components and states

Names: AppShell, ChatLayout, HistoryDrawer, ConversationList, TitleSearch, ModelPicker, MessageList, MessageBubble, Composer, GenerationStatus, InlineAlert, ConfirmDialog, ImportPreview, SettingsForm, InstallHelp, StatusToast.

- Button primary: primary/onPrimary, 44px height, 16px horizontal padding; small icon buttons still 44x44. Secondary uses surface/text/border; danger uses danger-colored text on surface. Hover adds underline for text or 2px inset primary outline; active uses 1px inset outline. Loading retains label and adds spinner; disabled uses opacity 0.55 and native disabled, with adjacent reason.
- Input/select/textarea: surface/text/border, 44px minimum height, 12px padding, visible label. Focus uses focus ring; errors add danger border and inline message linked by aria-describedby. Placeholder never replaces label. Success is explicit status text, not a persistent green border on every field.
- ModelPicker: one model selected, searchable list, visible Free badge; unavailable model disabled with reason. No paid upsell or multiple-model compare in MVP.
- MessageBubble: user on surfaceMuted, assistant on surface, role and actual model displayed. Preserve Unicode, paragraphs, fenced code; no raw HTML. No tool-execution buttons. Copy copies plain text/code only.
- Composer: text counter near limit; Send on right, Stop replaces send during live generation; no disabled control without reason. IME-aware key handling.
- ConversationList: title, last-updated time, selected border; overflow menu exposes Rename/Delete with keyboard support. Empty state has New chat. Search results empty differs from no conversations.
- Cards: surface with border/radius.card, 16px padding. Tables limited to settings/import preview; on narrow screens use labeled rows or contained scroll, never hide information.
- Dialog: max-width 480px, 24px padding, heading/description/actions, focus trap and return. Destructive confirmation defaults to Cancel; cannot dismiss via accidental background tap while import is submitting.
- InlineAlert: icon, heading, recovery action and safe request ID. Errors persist until resolved/dismissed; critical auth errors cannot be dismissed to continue sending.
- Toast: success notices 4 seconds with polite live region; actionable failures stay inline. Never use toast as sole validation feedback.
- Skeleton: simple muted rectangles only during fetching, no animated shimmer when reduced-motion. Empty states give a concrete next action.
- Navigation: active route label and aria-current; mobile drawer toggle has accessible name and expanded state. Dropdowns use native select where feasible; custom listbox must implement full keyboard pattern.

## Accessibility and content

WCAG 2.2 AA target. H1 per screen, landmarks, skip-to-content link, logical heading order, no keyboard traps beyond intentional modal focus management. Install instructions available without relying on browser prompt. Screen reader gets response-start and response-complete announcements, not every token. Generation area aria-busy; final text accessible by normal navigation. Support 200% zoom, 320px reflow testing and OS text scaling. All icon-only controls have visible tooltip and accessible name; use text or a small local SVG icon set, no external icon font.

Locale strings live in bn/en dictionaries with identical keys. Dates display locale-aware Asia/Dhaka formatting by default; persisted timestamps are UTC milliseconds. Don't translate model identifiers or code. Bengali text has no fixed-height clipping. Errors should say what happened and next action; never expose JWT, SQL, key, stack trace or internal prompt.

Reduced-motion disables smooth scrolling, spinner rotation and nonessential transition. Default transitions only opacity/color, no layout bounce. System theme applies on initial load; explicit saved preference wins after authenticated fetch.

## Implementation policy

One tokens.css maps these tokens to CSS custom properties; components consume variables. No arbitrary palette/spacing additions without updating this document. Plain CSS modules, no second component framework. Markdown renderer/sanitizer choice is version-gated in TRD. UI checks: light/dark screenshots at 360, 768 and 1440px; keyboard, Bengali wrapping, error and pending states in T20–T23.
