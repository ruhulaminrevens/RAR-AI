import { describe, expect, it } from 'vitest';
import { ERROR_STATUS } from '../../shared/contracts/errors';
import { LIMITS } from '../../shared/limits';

describe('error contract', () => {
  it('maps every canonical code to the TRD HTTP status', () => {
    expect(ERROR_STATUS.VALIDATION).toBe(400);
    expect(ERROR_STATUS.AUTH_REQUIRED).toBe(401);
    expect(ERROR_STATUS.FORBIDDEN).toBe(403);
    expect(ERROR_STATUS.REVISION_CONFLICT).toBe(409);
    expect(ERROR_STATUS.UNSUPPORTED_MEDIA_TYPE).toBe(415);
    expect(ERROR_STATUS.PROVIDER_TIMEOUT).toBe(504);
  });
});

describe('product limits', () => {
  it('keeps the model lease longer than the provider deadline', () => {
    expect(LIMITS.modelLeaseMs).toBeGreaterThan(LIMITS.providerDeadlineMs);
  });
  it('keeps the local daily cap within the documented OpenRouter free daily cap (50)', () => {
    expect(LIMITS.dailyAttemptLimit).toBeLessThanOrEqual(50);
  });
  it('keeps the raised OpenRouter cap within its free limit for accounts with credits (1,000)', () => {
    expect(LIMITS.openrouterDailyAttemptMax).toBeLessThanOrEqual(1_000);
  });
  it('keeps owner plus members within the Zero Trust Free seats (50)', () => {
    expect(LIMITS.maxMembers + 1).toBeLessThanOrEqual(50);
  });
});
