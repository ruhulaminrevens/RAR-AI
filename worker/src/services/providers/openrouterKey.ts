/**
 * OpenRouter key check (docs/04_TRD.md Revision6 gate register, T83/T84):
 * GET https://openrouter.ai/api/v1/key with the candidate key. 401/403 means
 * the key is not valid; anything else that is not a well-formed 200 means the
 * check could not be done, and nothing is stored either way.
 */
import { ApiError } from '../../errors';
import { OPENROUTER_API_BASE, type Fetcher } from './openrouter';

export interface KeyLimits {
  limitMicroUsd: number | null;
  remainingMicroUsd: number | null;
  reset: string | null;
}

const KEY_CHECK_TIMEOUT_MS = 10_000;
/** OpenRouter keys start with "sk-or-"; the provider check is the real validation. */
const KEY_RE = /^sk-or-[A-Za-z0-9_-]{16,240}$/;

export function isOpenRouterKeyShape(key: string): boolean {
  return KEY_RE.test(key);
}

function credits(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0
    ? Math.round(value * 1_000_000)
    : null;
}

export async function checkOpenRouterKey(fetcher: Fetcher, key: string): Promise<KeyLimits> {
  let res: Response;
  try {
    res = await fetcher(
      new Request(`${OPENROUTER_API_BASE}/key`, {
        method: 'GET',
        headers: { authorization: `Bearer ${key}`, accept: 'application/json' },
        redirect: 'manual',
        signal: AbortSignal.timeout(KEY_CHECK_TIMEOUT_MS),
      }),
    );
  } catch {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  if (res.status === 401 || res.status === 403) {
    await res.body?.cancel();
    throw new ApiError('KEY_INVALID');
  }
  if (res.status !== 200) {
    await res.body?.cancel();
    throw new ApiError('PAID_UNAVAILABLE');
  }
  let body: unknown;
  try {
    body = await res.json();
  } catch {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  const data = typeof body === 'object' && body !== null ? (body as { data?: unknown }).data : undefined;
  if (typeof data !== 'object' || data === null) throw new ApiError('PAID_UNAVAILABLE');
  const d = data as Record<string, unknown>;
  const reset = typeof d.limit_reset === 'string' && d.limit_reset.length <= 20 ? d.limit_reset : null;
  return { limitMicroUsd: credits(d.limit), remainingMicroUsd: credits(d.limit_remaining), reset };
}
