/** GET /api/v1/usage — app-local attempt estimate, not provider quota (docs/04_TRD.md). */
export interface UsageDto {
  /** UTC calendar day, YYYY-MM-DD. */
  utc_day: string;
  /** OpenRouter attempts and cap (kept for older clients). */
  attempts: number;
  local_limit: number;
  provider_limit_known: false;
  /**
   * Per enabled provider (T95): OpenRouter always, Gemini/Groq when configured.
   * Since T90 local_limit = attempts + what the person can still use today under
   * every rule (own cap, account pool, member share or owner remainder).
   */
  providers: {
    provider_id: 'openrouter' | 'gemini' | 'groq' | 'cloudflare';
    attempts: number;
    local_limit: number;
  }[];
  /** Members only (T90): their daily share of the free pool, summed over providers. */
  share: { used: number; limit: number } | null;
}
