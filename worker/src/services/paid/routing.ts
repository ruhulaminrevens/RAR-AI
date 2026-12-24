/**
 * Free-first routing for Chat (docs/04_TRD.md ADR10 "Eligibility and routing",
 * R32, T85). The server alone decides whether a turn may use a paid model:
 *
 *  1. Paid is never considered when the owner's mode is off, the policy has no
 *     approved model, budget or daily cap, or the turn carries an image.
 *  2. The 10/minute cap is shared by free and paid turns: when it is reached the
 *     turn is refused as LOCAL_QUOTA, never sent to a paid model.
 *  3. Free is ruled out only when NO configured free provider can take a turn
 *     (its local day cap is reached, it is cooling after a recent rate limit, or
 *     it has no usable free model). If the requested provider is ruled out but
 *     another free provider is not, the existing free error is returned so the
 *     owner can pick that free model: the server never switches free models
 *     silently and never pays while free capacity remains.
 *  4. Then the first approved paid model (owner order) whose current registry
 *     price is not above its approval snapshot is chosen; its worst-case estimate
 *     uses the approval snapshot, which is also sent as provider.max_price.
 *
 * Agent and Team never call into this module (no task route imports it).
 */
import { cloudflareModels } from '../providers/cloudflare';
import { ApiError } from '../../errors';
import type { Env } from '../../env';
import { readKeyMaterial } from '../../repositories/providerKeys';
import { readPaidUsage, type PaidPolicy } from '../../repositories/paidPolicy';
import { readAllowance } from '../../repositories/allowance';
import { additionalData, decryptSecret, importKek } from '../keyVault';
import { geminiModels } from '../providers/gemini';
import { groqModels } from '../providers/groq';
import type { ModelRegistry } from '../providers/openrouter';
import { MINUTE_LIMIT, utcMinuteStart } from '../quota';
import { modelFamily, paidPeriods, worstCaseEstimate, type PaidPrice } from './pricing';

export type FreeProvider = 'openrouter' | 'gemini' | 'groq' | 'cloudflare';
export type FreeState = 'available' | 'cap' | 'cooling' | 'unavailable';

/** A free provider that answered 429 within this window is treated as cooling. */
export const FREE_COOLING_MS = 60_000;

export interface PaidPlan {
  modelId: string;
  /** Approval snapshot, micro-USD per million tokens; also the provider.max_price ceiling. */
  maxPrice: PaidPrice;
  estimate: number;
  periods: { month: string; day: string };
}

export interface PaidDispatch extends PaidPlan {
  apiKey: string;
}

/** Paid could apply at all (key and vault are checked when a plan is built). */
export function paidConsidered(policy: PaidPolicy, hasImage: boolean): boolean {
  return (
    policy.mode !== 'off' &&
    !hasImage &&
    policy.approved.length > 0 &&
    policy.monthlyBudget > 0 &&
    policy.dailyCap > 0
  );
}

/**
 * True when this provider answered 429 to one of this owner's free turns within FREE_COOLING_MS.
 * Also used by Auto (T153) to skip such a provider before anything is reserved or sent.
 */
export async function providerCooling(
  db: D1Database,
  ownerId: string,
  provider: FreeProvider,
  now: number,
): Promise<boolean> {
  try {
    const row = await db
      .prepare(
        `SELECT 1 AS hit FROM turns
          WHERE owner_id = ?1 AND provider_id = ?2 AND billing_mode = 'free'
            AND error_code = 'PROVIDER_RATE_LIMIT' AND finished_at > ?3
          LIMIT 1`,
      )
      .bind(ownerId, provider, now - FREE_COOLING_MS)
      .first();
    return row !== null;
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/** State of every free provider for this owner right now. */
export async function freeProviderStates(
  env: Env,
  registry: ModelRegistry,
  ownerId: string,
  now: number,
): Promise<Record<FreeProvider, FreeState>> {
  let openrouterModels = 0;
  if (env.OPENROUTER_API_KEY) {
    try {
      openrouterModels = (await registry.get(env, now)).models.length;
    } catch {
      openrouterModels = 0;
    }
  }
  const configured: Record<FreeProvider, boolean> = {
    openrouter: openrouterModels > 0,
    gemini: Boolean(env.GEMINI_API_KEY) && geminiModels(env).length > 0,
    groq: Boolean(env.GROQ_API_KEY) && groqModels(env).length > 0,
    cloudflare: cloudflareModels(env).length > 0,
  };
  const out = {} as Record<FreeProvider, FreeState>;
  // T90: the same day rules as acceptance (own cap, account pool, owner remainder).
  const allowance = await readAllowance(env.DB, env, ownerId, now);
  for (const provider of ['openrouter', 'gemini', 'groq', 'cloudflare'] as const) {
    if (!configured[provider]) {
      out[provider] = 'unavailable';
    } else if (allowance.providers[provider].remaining <= 0) {
      out[provider] = 'cap';
    } else {
      out[provider] = (await providerCooling(env.DB, ownerId, provider, now)) ? 'cooling' : 'available';
    }
  }
  return out;
}

/** Everyone's attempts this minute reached the account minute cap (T90: account-wide). */
export async function minuteCapReached(db: D1Database, now: number): Promise<boolean> {
  try {
    const row = await db
      .prepare(
        `SELECT COALESCE(SUM(attempts), 0) AS n FROM account_usage_buckets
          WHERE kind = 'minute' AND bucket_start = ?1`,
      )
      .bind(utcMinuteStart(now))
      .first<{ n: number }>();
    return (row?.n ?? 0) >= MINUTE_LIMIT;
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/**
 * T87c: the owner's chosen model, which must be approved and priced at or below its
 * approval snapshot right now. Anything else: PAID_UNAVAILABLE (no substitute model).
 */
export async function choosePaidModelById(
  env: Env,
  registry: ModelRegistry,
  policy: PaidPolicy,
  modelId: string,
  now: number,
): Promise<PaidPlan> {
  const approved = policy.approved.find((m) => m.model_id === modelId);
  if (!approved) throw new ApiError('PAID_UNAVAILABLE');
  let prices;
  try {
    prices = (await registry.get(env, now)).paidPrices;
  } catch {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  const current = prices?.get(modelId);
  if (!current || current.prompt > approved.prompt_price || current.completion > approved.completion_price) {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  const maxPrice = { prompt: approved.prompt_price, completion: approved.completion_price };
  return { modelId, maxPrice, estimate: worstCaseEstimate(maxPrice), periods: paidPeriods(now) };
}

/**
 * First approved model whose current price is not above its approval snapshot.
 * No registry, no such model: PAID_UNAVAILABLE.
 */
export async function choosePaidModel(
  env: Env,
  registry: ModelRegistry,
  policy: PaidPolicy,
  now: number,
): Promise<PaidPlan> {
  let prices;
  try {
    prices = (await registry.get(env, now)).paidPrices;
  } catch {
    throw new ApiError('PAID_UNAVAILABLE');
  }
  for (const approved of policy.approved) {
    const current = prices?.get(approved.model_id);
    if (!current) continue;
    if (current.prompt > approved.prompt_price || current.completion > approved.completion_price) continue;
    const maxPrice = { prompt: approved.prompt_price, completion: approved.completion_price };
    return {
      modelId: approved.model_id,
      maxPrice,
      estimate: worstCaseEstimate(maxPrice),
      periods: paidPeriods(now),
    };
  }
  throw new ApiError('PAID_UNAVAILABLE');
}

/** Budget and daily cap as they stand now (the acceptance batch re-checks them atomically). */
export async function checkPaidHeadroom(
  db: D1Database,
  ownerId: string,
  policy: PaidPolicy,
  plan: PaidPlan,
  now: number,
): Promise<{ budgetRemaining: number }> {
  const usage = await readPaidUsage(db, ownerId, now);
  const budgetRemaining = Math.max(0, policy.monthlyBudget - usage.month_committed_micro_usd);
  if (usage.day_calls + 1 > policy.dailyCap) throw new ApiError('PAID_DAILY_CAP');
  if (plan.estimate > budgetRemaining) throw new ApiError('PAID_BUDGET_EXHAUSTED');
  // Per-family cap (T87b): no switch to another family; the owner sees which limit stopped it.
  const family = modelFamily(plan.modelId);
  const familyUsed = usage.families.find((f) => f.family === family)?.committed_micro_usd ?? 0;
  if (familyUsed + plan.estimate > (policy.providerCaps[family] ?? 0)) throw new ApiError('PAID_FAMILY_CAP');
  return { budgetRemaining };
}

/** Decrypts the owner's paid key for this one request; any failure is PAID_UNAVAILABLE. */
export async function unlockPaidKey(env: Env, ownerId: string): Promise<string> {
  const kek = await importKek(env.KEY_ENCRYPTION_KEY);
  const material = await readKeyMaterial(env.DB, ownerId, 'openrouter');
  if (!material) throw new ApiError('PAID_UNAVAILABLE');
  return decryptSecret(
    kek,
    material.ciphertext,
    material.iv,
    additionalData(ownerId, 'openrouter', material.id),
  );
}

/** True when some free provider other than `except` could take a turn now. */
export function otherFreeAvailable(states: Record<FreeProvider, FreeState>, except: FreeProvider): boolean {
  return (Object.keys(states) as FreeProvider[]).some((p) => p !== except && states[p] === 'available');
}
