/**
 * Egress gate (T103; docs/01_PRD.md R36, docs/04_TRD.md ADR12 "Data classes and egress gate").
 * The one place a Router request may leave RAR-AI. In order:
 *
 *   1. classify the exact texts being sent (detectors + owner marks; the caller cannot pass
 *      a class in) — P3 is refused before any adapter is touched;
 *   2. check the model's catalog row (T98) for the intended class and kind;
 *   3. P2 needs an owner approval bound to (provider, endpoint policy version, data scope);
 *   4. a retry or switch may never move to an endpoint with a weaker recorded policy;
 *   5. write the egress record (class, provider, model, policy version, bytes, SHA-256 of the
 *      body — never content) and only then send that same body, once.
 *
 * A failed record stops Router dispatch. The free Agent broker shares the same P3
 * classification before its own registry and lease checks. Chat has its own T128 policy.
 */
import { classify, type Classification, type ClassifyInput } from '../../../shared/router/dataClass';
import { sha256Hex } from '../../../shared/crypto';
import { catalogRoutable, type CatalogEntry, type RoutableRefusal } from './providers/catalogPolicy';
import {
  buildProviderBody,
  sendProviderBody,
  type CallOptions,
  type NormalizedCall,
  type ProviderAdapter,
} from './providers/adapter';
import type { StreamOutcome } from './providers/stream';

export interface P2Approval {
  provider_id: string;
  endpoint_policy_version: string;
  scope: string;
}

export interface EgressRequest {
  ownerId: string;
  taskId?: string | null;
  turnId?: string | null;
  adapter: ProviderAdapter;
  call: NormalizedCall;
  /** Owner marks and defaults; the texts are always taken from `call` itself. */
  classInput: Omit<ClassifyInput, 'texts'>;
  catalog: CatalogEntry | null;
  kind: 'free' | 'paid';
  /** The data scope a P2 approval must name (for example the task or workspace). */
  scope: string;
  approval: P2Approval | null;
  /** The endpoint an earlier attempt of the same step used, if any (no downgrade). */
  previous?: CatalogEntry | null;
  now: number;
}

export type EgressRefusal =
  | 'P3_BLOCKED'
  | 'NOT_IN_CATALOG'
  | 'P2_NOT_APPROVED'
  | 'POLICY_DOWNGRADE'
  | `CATALOG_${Uppercase<RoutableRefusal>}`
  | 'EGRESS_RECORD_FAILED';

export type EgressDecision =
  | { ok: true; classification: Classification; policyVersion: string }
  | { ok: false; code: EgressRefusal; classification: Classification };

/** The version a P2 approval binds to: provider, model and the date the policy was read. */
export function policyVersion(entry: CatalogEntry | null): string {
  if (!entry) return 'uncatalogued';
  return entry.retention
    ? `${entry.provider_id}/${entry.model_id}@${entry.retention.checked_at}`
    : `${entry.provider_id}/${entry.model_id}@no-policy`;
}

/** Higher is stricter: none < recorded < allows P2 < ZDR without Safety Retention. */
export function policyStrength(entry: CatalogEntry | null | undefined): number {
  const r = entry?.retention;
  if (!r) return 0;
  if (r.zdr && !r.safety_retention && r.classes_allowed.includes('P2')) return 3;
  return r.classes_allowed.includes('P2') ? 2 : 1;
}

/** No caller may substitute a description of what will be sent for the actual messages.
 * Include the model identifier because adapters put it in the URL or request body.
 */
export function classifyDispatch(
  call: NormalizedCall,
  input: EgressRequest['classInput'] = {},
): Classification {
  const texts = [call.modelId, ...call.messages.map((m) => m.content)];
  return classify({ ...input, texts });
}

export function evaluateEgress(req: EgressRequest): EgressDecision {
  const classification = classifyDispatch(req.call, req.classInput);
  const refuse = (code: EgressRefusal): EgressDecision => ({ ok: false, code, classification });
  const cls = classification.dataClass;
  if (cls === 'P3') return refuse('P3_BLOCKED');
  // An image cannot be scanned by the text detectors, so it never leaves above P1 here.
  if (req.call.image && cls === 'P2') return refuse('P2_NOT_APPROVED');
  if (!req.catalog) {
    // Only the existing verified free providers may run uncatalogued, and only for P0/P1.
    if (req.kind === 'paid' || cls === 'P2') return refuse('NOT_IN_CATALOG');
  } else {
    if (req.catalog.provider_id !== req.adapter.id || req.catalog.model_id !== req.call.modelId)
      return refuse('NOT_IN_CATALOG');
    const r = catalogRoutable(req.catalog, { kind: req.kind, dataClass: cls, now: req.now });
    if (!r.ok) return refuse(`CATALOG_${r.reason.toUpperCase() as Uppercase<RoutableRefusal>}`);
  }
  const version = policyVersion(req.catalog);
  if (cls === 'P2') {
    const a = req.approval;
    if (
      !a ||
      a.provider_id !== req.adapter.id ||
      a.endpoint_policy_version !== version ||
      a.scope !== req.scope
    )
      return refuse('P2_NOT_APPROVED');
  }
  if (req.previous !== undefined && policyStrength(req.catalog) < policyStrength(req.previous))
    return refuse('POLICY_DOWNGRADE');
  return { ok: true, classification, policyVersion: version };
}

export type GateResult =
  | { sent: false; code: EgressRefusal; classification: Classification }
  | { sent: true; outcome: StreamOutcome; recordId: string; classification: Classification };

/** Gate, record, then send exactly the recorded body once. */
export async function sendThroughGate(
  db: D1Database,
  req: EgressRequest,
  options: CallOptions,
  newId: () => string = () => crypto.randomUUID(),
): Promise<GateResult> {
  const decision = evaluateEgress(req);
  if (!decision.ok) return { sent: false, code: decision.code, classification: decision.classification };
  const body = buildProviderBody(req.adapter, req.call);
  const json = JSON.stringify(body);
  const bytes = new TextEncoder().encode(json).byteLength;
  const recordId = newId();
  try {
    await db
      .prepare(
        `INSERT INTO egress_records (id, owner_id, task_id, turn_id, channel, data_class, provider_id,
           model_id, endpoint_policy_version, bytes, sha256, created_at)
         VALUES (?1, ?2, ?3, ?4, 'api', ?5, ?6, ?7, ?8, ?9, ?10, ?11)`,
      )
      .bind(
        recordId,
        req.ownerId,
        req.taskId ?? null,
        req.turnId ?? null,
        decision.classification.dataClass,
        req.adapter.id,
        req.call.modelId,
        decision.policyVersion,
        bytes,
        await sha256Hex(json),
        req.now,
      )
      .run();
  } catch {
    return { sent: false, code: 'EGRESS_RECORD_FAILED', classification: decision.classification };
  }
  const outcome = await sendProviderBody(req.adapter, req.call.modelId, body, options);
  return { sent: true, outcome, recordId, classification: decision.classification };
}
