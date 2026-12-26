/** Worker bindings and configuration names from docs/04_TRD.md. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Worker secret; never exposed to the browser. Optional until T09/T11. */
  OPENROUTER_API_KEY?: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  OWNER_SUB: string;
  /** T44a: AUD tag of the Access application that guards the three machine paths (Service Auth). Must differ from ACCESS_AUD; missing = machine routes closed. */
  ACCESS_MACHINE_AUD?: string;
  /** T44a: comma-separated Client IDs of the per-PC service tokens allowed on machine routes; empty = machine routes closed. */
  MACHINE_SERVICE_TOKEN_IDS?: string;
  /** T152: AUD tag of the Access application for /api/v1/children/* (Service Auth). Must differ from the other two; missing = closed. */
  ACCESS_CHILD_AUD?: string;
  /** T152: "child=client-id" pairs, comma-separated: which service token is which child; empty = closed. */
  CHILD_SERVICE_TOKENS?: string;
  APP_ORIGIN: string;
  FREE_MODEL_ALLOWLIST: string;
  DAILY_ATTEMPT_LIMIT: string;
  MAX_OUTPUT_TOKENS: string;
  /** Optional Gemini free-tier adapter (T95): Worker secret, never exposed to the browser. */
  GEMINI_API_KEY?: string;
  /** Comma-separated Gemini model codes verified free on the official pricing page; empty disables Gemini. */
  GEMINI_FREE_MODELS?: string;
  /** Subset of GEMINI_FREE_MODELS verified to accept image input (R30, T81). */
  GEMINI_IMAGE_MODELS?: string;
  /** App-local Gemini attempts per UTC day (default 20, never above LIMITS.geminiDailyAttemptMax). */
  GEMINI_DAILY_LIMIT?: string;
  /** Optional Groq free-plan adapter (T96): Worker secret, never exposed to the browser. */
  GROQ_API_KEY?: string;
  /** Comma-separated Groq model IDs from the official models/rate-limit pages; empty disables Groq. */
  GROQ_FREE_MODELS?: string;
  /** App-local Groq attempts per UTC day (default 50, never above LIMITS.groqDailyAttemptMax). */
  GROQ_DAILY_LIMIT?: string;
  /** Optional Cloudflare Workers AI free adapter (T96b): scoped API token ("Workers AI"), Worker secret. */
  WORKERS_AI_API_TOKEN?: string;
  /** Cloudflare account ID (32 hex) for the Workers AI REST path; kept in the private operator config. */
  WORKERS_AI_ACCOUNT_ID?: string;
  /** Comma-separated @cf/... model IDs with verified neuron prices (cloudflare.ts); empty disables. */
  WORKERS_AI_FREE_MODELS?: string;
  /** Account-wide calls per UTC day (default 20), never above the neuron ceiling. */
  WORKERS_AI_DAILY_LIMIT?: string;
  /** T32: Agent-mode models, "provider:model@YYYY-MM-DD,…" (plan capability verified that day; valid 7 days). */
  AGENT_MODEL_POLICY?: string;
  /** T32: reviewed provider data policies, "provider@YYYY-MM-DD,…" (the date is the version). */
  AGENT_DATA_POLICY?: string;
  /** T163 (ADR18): the site bots' paid Gemini key, from its own Google project with billing on. Worker secret only; never the free key. */
  GEMINI_CHILD_API_KEY?: string;
  /** T163: the one Gemini model for the site bots, e.g. gemini-3.1-flash-lite. */
  CHILD_AI_MODEL?: string;
  /** T163: "in/out@YYYY-MM-DD", USD per 1M input/output tokens from the official pricing page and the day read; older than 120 days = closed. */
  CHILD_AI_PRICE?: string;
  /** T163: the owner's monthly cap for the site bots in USD (RAR-AI stops there itself); missing = closed. */
  CHILD_AI_MONTHLY_USD?: string;
  /** T163: "gemini@YYYY-MM-DD", the version of the Gemini paid terms the owner accepted; missing = closed. */
  CHILD_AI_DATA_POLICY?: string;
  /** Paid-fallback key vault (T84): 32 random bytes, base64. Worker secret only; missing = paid unavailable. */
  KEY_ENCRYPTION_KEY?: string;
}
