/** GET /api/v1/usage — app-local attempt estimate, not provider quota (docs/04_TRD.md). */
export interface UsageDto {
  /** UTC calendar day, YYYY-MM-DD. */
  utc_day: string;
  attempts: number;
  local_limit: number;
  provider_limit_known: false;
}
