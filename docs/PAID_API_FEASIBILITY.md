# Paid Claude/GPT feasibility (Priority 1, 2026-11-09)

Status: **report only — nothing activated, nothing purchased, no paid call made.** Owner order 2026-11-09: check the feasibility of Claude/GPT paid APIs with at most USD 5/month per provider; no paid service is activated or charged without the owner's explicit approval.

## 1. What already exists (implemented, tested)

ADR10 paid fallback for Chat (T83–T87, DONE; one real paid answer on staging during T87):

- Provider: OpenRouter only, through the existing fixed-origin adapter, one model per request, no fallback arrays, no `:` variants.
- Owner enters an OpenRouter key in Settings → AI provider ও খরচ; it is stored only as AES-256-GCM ciphertext (KEY_ENCRYPTION_KEY Worker secret). Only the last four characters are shown.
- Paid policy: mode off / ask / auto (default off), monthly budget, daily paid-call cap (default 0), approved model list with the price seen at approval.
- **Paid is used only when free is ruled out**: every configured free provider (OpenRouter, Gemini, Groq) is at its daily cap, cooling or without a usable model. While a free model has capacity, nothing is paid. Ask mode shows a confirmation with a worst-case estimate before each paid answer.
- Agent and Team stay free-only (ADR10, CLAUDE.md rule 9).

## 2. Prices (official pages)

| Model | Input / output per 1M tokens | Source and date |
| --- | --- | --- |
| claude-haiku-5.5 | $0.10 / $0.50 (≤100k context) | Anthropic pricing page, T97 register 2026-11-08 |
| claude-sonnet-5.5 | $2 / $10 | Anthropic pricing page 2026-11-08; OpenRouter `anthropic/claude-sonnet-5.5` $2 / $10, 1M context, provider Anthropic (openrouter.ai/compare/anthropic/claude-sonnet-5.5, read 2026-11-09) |
| claude-opus-5.5 | $4 / $20 | Anthropic pricing page 2026-11-08 |
| gpt-5-nano | $0.05 / $0.40 | OpenAI pricing page 2026-11-08; OpenRouter `openai/gpt-5-nano` $0.05 / $0.40, 400K context (read 2026-11-09) |
| gpt-6-astra | $10 / $50 | OpenAI pricing page 2026-11-08 |

OpenRouter credit top-up fee: 5.5 % on pay-as-you-go (third-party page apicostcalc.com, checked against openrouter.ai/pricing on 2026-10-22; **UNVERIFIED on the official page today** — the owner sees the exact fee at checkout). A USD 5 credit therefore costs about USD 5.27.

Haiku 5.5, Opus 5.5 and gpt-6-astra prices on OpenRouter were not re-read today; ADR10 re-reads the live registry price at approval and refuses a model whose price rose above the approval snapshot.

## 3. What USD 5 buys (computed, not measured)

Assumption: a typical Chat turn of 1,500 input tokens (prompt plus history) and 500 output tokens. Usable budget USD 4.50 (USD 5 with the default 10 % safety margin). Computed with a Python one-liner on 2026-11-09:

| Model | Cost per turn | Turns per month |
| --- | --- | --- |
| claude-haiku-5.5 | $0.00040 | ≈ 11,250 |
| claude-sonnet-5.5 | $0.00800 | ≈ 562 |
| claude-opus-5.5 | $0.01600 | ≈ 281 |
| gpt-5-nano | $0.00028 | ≈ 16,363 |
| gpt-6-astra | $0.04000 | ≈ 112 |

These are estimates, not a guarantee: long chats, attached files and long answers cost more. The worst-case reservation shown in ask mode (48,000 input tokens plus max output at the approved price, T85 rule d) is much larger than the typical cost, e.g. about $0.10 for Sonnet 5.5; the reservation is replaced by the provider-reported cost after the answer.

## 4. Gaps against the owner's wish

1. **No "Claude on request".** ADR10 uses paid only after free is ruled out. Choosing Claude in the model picker while free still works is not possible today. Changing this changes ADR10 (a locked decision) and needs owner approval.
2. **One budget, not per provider.** Through OpenRouter, Claude and GPT share one monthly budget. "USD 5 per provider" needs either a total budget (USD 5 for both, or USD 10) or a per-provider sub-cap (code change).
3. **Direct Anthropic/OpenAI APIs** (own key per provider, native per-provider budgets) belong to ADR12 Router adapters T99–T101, which the owner kept disabled on 2026-11-08 and which apply to the Router, not plain Chat.

## 5. Options

| Option | What the owner gets | Work | Locked decision change |
| --- | --- | --- | --- |
| A — Use ADR10 as built | Claude/GPT answers only when the free models are exhausted; ask mode confirms each one | None (owner setup only) | No |
| B — Paid on request (proposed) | Owner picks an approved Claude/GPT model in the picker; every paid answer still needs an ask-mode confirmation; owner only, members stay free | One small task (picker entry, policy flag "paid on request", tests) | Yes — ADR10 wording |
| C — Per-provider sub-caps (proposed) | Separate USD 5 limit for Anthropic models and for OpenAI models inside the OpenRouter budget | One small task | Yes — ADR10 budget model |
| D — Direct official APIs (ADR12) | Own Anthropic and OpenAI keys, provider-side spend limits | T99–T101 plus live smoke | Owner decision recorded 2026-11-08 must change |

Recommendation: A now if the owner wants a safety net; B + C together as one approved ADR10 change if the owner wants to choose Claude/GPT directly; D later with the Router.

Owner setup for option A (only after the owner decides to spend):

1. On openrouter.ai buy USD 5 of credit and create a key with a credit limit of USD 5 (the provider-side limit is the authoritative hard stop).
2. In RAR-AI Settings → AI provider ও খরচ, paste the key **yourself** (never in chat), set mode "ask", monthly budget USD 5, daily cap e.g. 20.
3. Approve claude-haiku-5.5 and/or claude-sonnet-5.5 and gpt-5-nano.

## 6. Hermes (asked on 2026-11-09)

- `nousresearch/hermes-3-llama-3.1-405b:free` is listed as Free on its OpenRouter model page (read 2026-11-09; live availability not proven, not in EU in-region routing). It can join the free list by adding the ID to FREE_MODEL_ALLOWLIST in the private staging config — an operator change, no code, no cost; it would then go through the existing free-model checks.
- Hermes Agent (Nous Research's self-hosted agent with its own shell, memory and channels) is not connected: it would bypass ADR06 tool registry, approvals and the no-unrestricted-shell rule. Its ideas (learned skills with approval, Telegram commands) are candidate input for Revision 9.

### 6a. Second look (2026-12-24, owner sent a Hermes setup video)

The video shows Hermes Agent on a rented VPS, a free SenseNova API key as a custom model provider, a Telegram bot and a natural-language cron job. Sources read 2026-12-24: the Hermes README (v0.23.2), the Hermes API server documentation, and SenseTime's Token Plan announcement. The 2026-11-09 decision above stays unchanged.

- Hermes API server (`API_SERVER_ENABLED`, `127.0.0.1:8642`, `/v1/chat/completions`): every request runs with the agent's full toolset, terminal included, and its own documentation calls it a privileged interface. It therefore cannot be a Router provider or an Agent model backend (ADR06, CLAUDE.md rules 15–16, 26).
- SenseNova Token Plan: limited-time free offer (1,500 calls per five hours in the first month per SenseTime), sign-up at sensenova.cn. No data-retention or training policy was found, so it is not eligible for P2 data (catalogPolicy `no_retention_policy`). It may only be considered as a free P1 candidate after the T97 register verifies its API, terms and sign-up from Bangladesh; until then it stays disabled.
- Ideas kept as candidates, none approved: learned skills that the owner approves before use (REVISION9_PROPOSAL question 12); a notify-only Telegram channel for task results (new scope, never a command or external-message tool); scheduled jobs, which belong to D-AAB-04. See [AAB_ROADMAP_MAPPING.md §5](aab/AAB_ROADMAP_MAPPING.md#5-candidate-ideas-from-outside-reviews).

## 7. Risks

- Prices change; ADR10 re-reads the price at approval and refuses a rise.
- Paid prompts go to Anthropic/OpenAI through OpenRouter; P1 personal chat is allowed by the T97 register, P2 business data only with ZDR (`provider.zdr`) and owner consent, P3 never.
- Budgets are reservation-based with later reconciliation; a bill can exceed the estimate slightly when the provider reports cost late. The OpenRouter key limit is the hard stop.
