/** Worker bindings and configuration names from docs/04_TRD.md. */
export interface Env {
  DB: D1Database;
  ASSETS: Fetcher;
  /** Worker secret; never exposed to the browser. Optional until T09/T11. */
  OPENROUTER_API_KEY?: string;
  ACCESS_TEAM_DOMAIN: string;
  ACCESS_AUD: string;
  OWNER_SUB: string;
  APP_ORIGIN: string;
  FREE_MODEL_ALLOWLIST: string;
  DAILY_ATTEMPT_LIMIT: string;
  MAX_OUTPUT_TOKENS: string;
}
