import type {
  ConversationDetail,
  ConversationSummary,
  AttachmentInput,
  Turn,
} from '../../../../shared/contracts/conversations';
import type { ModelList } from '../../../../shared/contracts/models';
import type { TurnStatusDto } from '../../../../shared/contracts/turns';
import {
  ApiFailure,
  apiFetch,
  apiJson,
  apiSend,
  confirmationDetails,
  secretFindingDetails,
} from '../../lib/api';
import { readSse } from '../../lib/sse';

export const listModels = () => apiJson<ModelList>('/api/v1/models');
export const getConversation = (id: string) =>
  apiJson<ConversationDetail>(`/api/v1/conversations/${encodeURIComponent(id)}`);
export const createConversation = (id: string, title: string) =>
  apiSend<ConversationSummary>('/api/v1/conversations', 'POST', { id, title });
export const getTurn = (id: string) => apiJson<TurnStatusDto>(`/api/v1/turns/${encodeURIComponent(id)}`);
export const cancelTurn = (id: string) =>
  apiSend<TurnStatusDto>(`/api/v1/turns/${encodeURIComponent(id)}/cancel`, 'POST', {});

export interface TurnBody {
  request_id: string;
  text: string;
  model_id: string;
  provider_id: 'openrouter' | 'gemini' | 'groq' | 'cloudflare';
  expected_revision: number;
  retry_of?: string;
  attachments?: AttachmentInput[];
  /** Ask-mode paid confirmation token from a PAID_CONFIRMATION_REQUIRED answer (R32). */
  paid_confirmation?: string;
  /** T128b: "not a secret — send", bound to the exact text and attachment texts (T128a). */
  secret_override?: { kinds: string[]; text_sha256: string };
  /** T153: Auto picked this model; the server refuses a cooling provider before acceptance. */
  auto?: true;
}

/** Paid answer cost as the server reports it (micro-USD estimates, not invoices). */
export interface BillingInfo {
  estimateMicroUsd: number;
  actualMicroUsd: number | null;
}

export type StreamEvent =
  | {
      type: 'accepted';
      turnId: string;
      revision: number;
      paid: { model: string; estimateMicroUsd: number } | null;
    }
  | { type: 'delta'; text: string }
  /** Auto mode: the free model failed before answering; the server switched once to this paid model. */
  | { type: 'fallback'; toModel: string; estimateMicroUsd: number }
  | { type: 'completed'; revision: number; actualModel: string | null; billing: BillingInfo | null }
  | { type: 'error'; code: string; requestId: string | null }
  /** Duplicate request: the server returned the stored turn (no new AI call). */
  | { type: 'replay'; turn: Turn; revision: number };

/**
 * POST /conversations/:id/turns. HTTP errors before acceptance throw ApiFailure;
 * afterwards events are yielded. A stream that ends without a terminal event
 * simply stops yielding; the caller reconciles once with GET /turns/:id.
 */
export async function* sendTurn(
  conversationId: string,
  body: TurnBody,
  signal: AbortSignal,
): AsyncGenerator<StreamEvent> {
  const res = await apiFetch(`/api/v1/conversations/${encodeURIComponent(conversationId)}/turns`, {
    method: 'POST',
    body: JSON.stringify(body),
    signal,
    headers: { accept: 'text/event-stream, application/json' },
  });
  const contentType = res.headers.get('content-type') ?? '';
  if (!contentType.startsWith('text/event-stream')) {
    if (!contentType.includes('application/json'))
      throw new ApiFailure('AUTH_REQUIRED', res.status, null, false);
    const parsed = (await res.json()) as {
      data?: TurnStatusDto;
      error?: { code: string; request_id?: string; retryable?: boolean; details?: unknown };
    };
    if (!res.ok || parsed.error || !parsed.data) {
      const code = parsed.error?.code ?? 'UNKNOWN';
      throw new ApiFailure(
        code as never,
        res.status,
        parsed.error?.request_id ?? res.headers.get('x-request-id'),
        parsed.error?.retryable ?? false,
        code === 'PAID_CONFIRMATION_REQUIRED' ? confirmationDetails(parsed.error?.details) : null,
        code === 'SECRET_BLOCKED' || code === 'SECRET_CONFIRM_REQUIRED'
          ? secretFindingDetails(parsed.error?.details)
          : null,
      );
    }
    yield { type: 'replay', turn: parsed.data.turn, revision: parsed.data.conversation_revision };
    return;
  }
  if (!res.body) return;
  for await (const ev of readSse(res.body)) {
    const data = 'data' in ev ? (ev.data as Record<string, unknown>) : {};
    if (ev.event === 'accepted') {
      yield {
        type: 'accepted',
        turnId: String(data.turn_id),
        revision: Number(data.conversation_revision),
        paid:
          data.billing_mode === 'paid' && typeof data.model_id === 'string'
            ? { model: data.model_id, estimateMicroUsd: Number(data.estimate_micro_usd) || 0 }
            : null,
      };
    } else if (ev.event === 'delta' && typeof data.text === 'string') {
      yield { type: 'delta', text: data.text };
    } else if (ev.event === 'fallback' && typeof data.to_model === 'string') {
      yield {
        type: 'fallback',
        toModel: data.to_model,
        estimateMicroUsd: Number(data.estimate_micro_usd) || 0,
      };
    } else if (ev.event === 'completed') {
      yield {
        type: 'completed',
        revision: Number(data.conversation_revision),
        actualModel: typeof data.actual_model === 'string' ? data.actual_model : null,
        billing: billingFrom(data.billing),
      };
      return;
    } else if (ev.event === 'error') {
      yield {
        type: 'error',
        code: typeof data.code === 'string' ? data.code : 'UNKNOWN',
        requestId: typeof data.request_id === 'string' ? data.request_id : null,
      };
      return;
    }
  }
}

/** Turn.billing or the completed event's billing -> display info; anything malformed is ignored. */
export function billingFrom(value: unknown): BillingInfo | null {
  if (typeof value !== 'object' || value === null) return null;
  const b = value as { mode?: unknown; estimate_micro_usd?: unknown; actual_micro_usd?: unknown };
  if (b.mode !== 'paid' || typeof b.estimate_micro_usd !== 'number') return null;
  return {
    estimateMicroUsd: b.estimate_micro_usd,
    actualMicroUsd: typeof b.actual_micro_usd === 'number' ? b.actual_micro_usd : null,
  };
}
