/** GET /api/v1/usage — app-local attempt estimate, not provider quota (docs/04_TRD.md). */
export interface UsageDto {
  /** UTC calendar day, YYYY-MM-DD. */
  utc_day: string;
  /** OpenRouter attempts and cap (kept for older clients). */
  attempts: number;
  local_limit: number;
  provider_limit_known: false;
  /** Per enabled provider (T95): OpenRouter always, Gemini when configured. */
  providers: { provider_id: 'openrouter' | 'gemini' | 'groq'; attempts: number; local_limit: number }[];
}
