/**
 * Safe structured logs (docs/04_TRD.md "Logs"): request ID, method, route
 * template, status, role (ADR11), safe error code and duration only. Never prompts, outputs,
 * JWTs, emails, keys, SQL parameters or raw error text (OWASP A09, CWE-532).
 * The route template replaces IDs and strips anything outside a fixed
 * character set so a crafted URL cannot forge log lines (CWE-117).
 */
const UUID = /[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}/g;

export function routeTemplate(pathname: string): string {
  return (
    pathname
      .replace(UUID, ':id')
      // Pairing handles (T30): 26 base32 characters as one path segment.
      .replace(/\/[A-Za-z2-7]{26}(?=\/|$)/g, '/:handle')
      .replace(/[^A-Za-z0-9/:_.-]/g, '?')
      .slice(0, 120) || '/'
  );
}

export interface LogFields {
  event: 'api' | 'auth_denied' | 'generation' | 'paid_switch' | 'secret_override';
  request_id: string;
  method?: string;
  route?: string;
  status?: number;
  /** api only: the signed-in person's role (ADR11). Never an email, name or user ID. */
  role?: 'owner' | 'member' | 'device' | 'child' | 'anonymous';
  /** api, machine routes only (T44a): last four characters of the service token's Client ID. */
  token?: string;
  code?: string;
  ms?: number;
  turn_status?: string;
  /** generation only: which provider, its HTTP status and an enum reason (never message text). */
  provider?: string;
  upstream_status?: number;
  upstream_reason?: string;
  /** generation only: free or paid (R32). Never a model price, key or amount. */
  billing?: 'free' | 'paid';
  /** T128a: secret kinds and counts only, e.g. "card_number:1" (never text, spans or hashes). */
  secrets?: string;
  /** generation only (T128a): history turns left out because they hold a Block-tier secret. */
  secret_history_omitted?: number;
}

export function logEvent(fields: LogFields): void {
  // One JSON object per line; Workers Logs indexes the fields.
  console.log(JSON.stringify(fields));
}
