/**
 * ADR10 same-turn switch rule (auto mode only), kept free of Worker bindings so
 * it is unit-testable: a free attempt may be followed by one paid attempt only
 * after a definitive failure before any output (HTTP 429, 402 or 503 from the
 * provider, or MODEL_UNAVAILABLE). Timeouts, partial streams, generic errors and
 * aborts never switch.
 */
export function isDefinitiveFreeFailure(outcome: {
  kind: string;
  text: string;
  code?: string;
  upstream?: { status?: number };
}): boolean {
  if (outcome.kind !== 'failed' || outcome.text !== '') return false;
  if (outcome.upstream?.status === 503) return true;
  return (
    outcome.code === 'PROVIDER_RATE_LIMIT' ||
    outcome.code === 'UPSTREAM_ACCOUNT_REQUIRED' ||
    outcome.code === 'MODEL_UNAVAILABLE'
  );
}
