/**
 * Agent-mode provider registry (T32; docs/04_TRD.md ADR05). A model may plan Agent tasks
 * only when ALL hold:
 *   - it is usable for free Chat right now (OpenRouter: allowlisted, zero-price, listed by
 *     the live registry within 5 minutes; Gemini/Groq: key configured and operator free list);
 *   - the operator listed it in AGENT_MODEL_POLICY with the date its plan capability and
 *     free status were verified, and that date is at most 7 days old (renewal required);
 *   - the operator recorded a reviewed data policy for its provider in AGENT_DATA_POLICY;
 *   - it is not the free router `openrouter/free` (routed models vary, so capability cannot
 *     be verified).
 * Account IDs and keys are never part of this configuration. Anything malformed fails closed.
 */
import { PROVIDER_IDS, type ProviderId, type TaskScope } from '../../../../shared/agent/policy';
import { isGeminiModelAllowed, isGeminiModelId, type GeminiEnv } from './gemini';
import { isGroqModelAllowed, isGroqModelId, type GroqEnv } from './groq';
import { FREE_ROUTER_ID, isFreeModelId, isModelAllowed, type RegistrySnapshot } from './model-policy';

export const AGENT_POLICY_VALID_MS = 7 * 24 * 60 * 60 * 1000;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

export interface AgentEnv extends GeminiEnv, GroqEnv {
  /** "provider:model@YYYY-MM-DD,…" — plan capability and free status verified on that UTC date. */
  AGENT_MODEL_POLICY?: string;
  /** "provider@YYYY-MM-DD,…" — date the operator reviewed that provider's data policy (its version). */
  AGENT_DATA_POLICY?: string;
}

export interface AgentModelEntry {
  provider_id: ProviderId;
  model_id: string;
  modes: ['chat', 'agent'];
  verified_free_at: number;
  policy_valid_until: number;
  data_policy_version: string;
}

function utcDay(text: string): number | null {
  const m = DATE_RE.exec(text);
  if (!m) return null;
  const t = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return new Date(t).toISOString().slice(0, 10) === text ? t : null;
}

function modelIdShapeOk(provider: ProviderId, id: string): boolean {
  if (provider === 'openrouter') return id !== FREE_ROUTER_ID && isFreeModelId(id);
  if (provider === 'gemini') return isGeminiModelId(id);
  return isGroqModelId(id);
}

/** Parses AGENT_MODEL_POLICY; malformed entries are dropped, never widened. */
export function parseAgentModelPolicy(
  raw: string | undefined,
): { provider_id: ProviderId; model_id: string; verified_at: number }[] {
  if (!raw) return [];
  const out: { provider_id: ProviderId; model_id: string; verified_at: number }[] = [];
  for (const part of raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const at = part.lastIndexOf('@');
    const colon = part.indexOf(':');
    if (at < 0 || colon < 0 || colon > at) continue;
    const provider = part.slice(0, colon);
    const model = part.slice(colon + 1, at);
    const verified = utcDay(part.slice(at + 1));
    if (!(PROVIDER_IDS as readonly string[]).includes(provider) || verified === null) continue;
    if (!modelIdShapeOk(provider as ProviderId, model)) continue;
    if (out.some((e) => e.provider_id === provider && e.model_id === model)) continue;
    out.push({ provider_id: provider as ProviderId, model_id: model, verified_at: verified });
  }
  return out;
}

/** Parses AGENT_DATA_POLICY into provider -> reviewed date (the data-policy version). */
export function parseDataPolicyVersions(raw: string | undefined): Partial<Record<ProviderId, string>> {
  const out: Partial<Record<ProviderId, string>> = {};
  if (!raw) return out;
  for (const part of raw
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)) {
    const [provider, date] = part.split('@');
    if (
      !provider ||
      !date ||
      !(PROVIDER_IDS as readonly string[]).includes(provider) ||
      utcDay(date) === null
    )
      continue;
    if (out[provider as ProviderId] === undefined) out[provider as ProviderId] = date;
  }
  return out;
}

function chatFree(
  env: AgentEnv,
  snapshot: RegistrySnapshot | null,
  provider: ProviderId,
  model: string,
  now: number,
): boolean {
  if (provider === 'openrouter') return isModelAllowed(snapshot, model, now);
  if (provider === 'gemini') return isGeminiModelAllowed(env, model);
  return isGroqModelAllowed(env, model);
}

/** The Agent-eligible models right now. `snapshot` is the OpenRouter free registry (or null). */
export function agentRegistry(
  env: AgentEnv,
  snapshot: RegistrySnapshot | null,
  now: number,
): AgentModelEntry[] {
  const dataPolicy = parseDataPolicyVersions(env.AGENT_DATA_POLICY);
  const out: AgentModelEntry[] = [];
  for (const e of parseAgentModelPolicy(env.AGENT_MODEL_POLICY)) {
    const validUntil = e.verified_at + AGENT_POLICY_VALID_MS;
    const version = dataPolicy[e.provider_id];
    if (now < e.verified_at || now >= validUntil || !version) continue;
    if (!chatFree(env, snapshot, e.provider_id, e.model_id, now)) continue;
    out.push({
      provider_id: e.provider_id,
      model_id: e.model_id,
      modes: ['chat', 'agent'],
      verified_free_at: e.verified_at,
      policy_valid_until: validUntil,
      data_policy_version: version,
    });
  }
  return out;
}

export function findAgentModel(
  registry: AgentModelEntry[],
  provider: string,
  model: string,
): AgentModelEntry | null {
  return registry.find((e) => e.provider_id === provider && e.model_id === model) ?? null;
}

export type CallGate =
  | { ok: true; entry: AgentModelEntry }
  | { ok: false; pause: 'model_unavailable' | 'data_policy_changed' | 'provider_not_in_scope' };

/**
 * Before every Agent model call (broker, T34): the provider must be in the task's scope, the
 * model must still be Agent-eligible, and the provider's data policy must be the version the
 * owner saw when the task was created. Otherwise the task pauses (needs_input); nothing is
 * sent and no other provider is tried silently.
 */
export function agentCallGate(
  registry: AgentModelEntry[],
  scope: TaskScope,
  provider: ProviderId,
  model: string,
): CallGate {
  if (!scope.providers.includes(provider)) return { ok: false, pause: 'provider_not_in_scope' };
  const entry = findAgentModel(registry, provider, model);
  if (!entry) return { ok: false, pause: 'model_unavailable' };
  if (scope.data_policy_versions[provider] !== entry.data_policy_version)
    return { ok: false, pause: 'data_policy_changed' };
  return { ok: true, entry };
}

export interface PriorAttempt {
  /** 'definitive_failure' only when the provider clearly refused before any output (4xx/5xx, no stream). */
  outcome: 'definitive_failure' | 'unknown' | 'partial';
  /** A tool ran after the failed call (then the plan context changed; no alternate). */
  toolExecutedSince: boolean;
}

export type RouteDecision =
  | { kind: 'call'; provider: ProviderId; model: string; alternate: boolean }
  | {
      kind: 'pause';
      reason:
        | 'outcome_unknown'
        | 'no_alternate'
        | 'model_unavailable'
        | 'data_policy_changed'
        | 'provider_not_in_scope';
    };

/**
 * Bounded routing (ADR05): the task's own provider/model first. After a definitive failure
 * with no tool run since, at most ONE alternate free provider per model step, and only if
 * the task scope already allows it and its model is Agent-eligible with the same data policy.
 * An unknown, timed-out or partial call never leads to another call: it pauses.
 */
export function routeAgentCall(input: {
  registry: AgentModelEntry[];
  scope: TaskScope;
  primary: { provider: ProviderId; model: string };
  prior?: PriorAttempt;
  alternatesUsedThisStep: number;
  alternate?: { provider: ProviderId; model: string };
}): RouteDecision {
  const { registry, scope, primary, prior } = input;
  if (!prior) {
    const gate = agentCallGate(registry, scope, primary.provider, primary.model);
    return gate.ok
      ? { kind: 'call', provider: primary.provider, model: primary.model, alternate: false }
      : { kind: 'pause', reason: gate.pause };
  }
  if (prior.outcome !== 'definitive_failure' || prior.toolExecutedSince)
    return { kind: 'pause', reason: 'outcome_unknown' };
  const alt = input.alternate;
  if (!alt || input.alternatesUsedThisStep >= 1 || alt.provider === primary.provider)
    return { kind: 'pause', reason: 'no_alternate' };
  const gate = agentCallGate(registry, scope, alt.provider, alt.model);
  return gate.ok
    ? { kind: 'call', provider: alt.provider, model: alt.model, alternate: true }
    : { kind: 'pause', reason: gate.pause };
}
