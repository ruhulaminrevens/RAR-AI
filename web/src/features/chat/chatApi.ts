import type {
  ConversationDetail,
  ConversationSummary,
  TextAttachmentInput,
  Turn,
} from '../../../../shared/contracts/conversations';
import type { ModelList } from '../../../../shared/contracts/models';
import type { TurnStatusDto } from '../../../../shared/contracts/turns';
import { ApiFailure, apiFetch, apiJson, apiSend } from '../../lib/api';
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
  provider_id: 'openrouter' | 'gemini' | 'groq';
  expected_revision: number;
  retry_of?: string;
  attachments?: TextAttachmentInput[];
}

export type StreamEvent =
  | { type: 'accepted'; turnId: string; revision: number }
  | { type: 'delta'; text: string }
  | { type: 'completed'; revision: number; actualModel: string | null }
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
      error?: { code: string; request_id?: string; retryable?: boolean };
    };
    if (!res.ok || parsed.error || !parsed.data) {
      throw new ApiFailure(
        (parsed.error?.code ?? 'UNKNOWN') as never,
        res.status,
        parsed.error?.request_id ?? res.headers.get('x-request-id'),
        parsed.error?.retryable ?? false,
      );
    }
    yield { type: 'replay', turn: parsed.data.turn, revision: parsed.data.conversation_revision };
    return;
  }
  if (!res.body) return;
  for await (const ev of readSse(res.body)) {
    const data = 'data' in ev ? (ev.data as Record<string, unknown>) : {};
    if (ev.event === 'accepted') {
      yield { type: 'accepted', turnId: String(data.turn_id), revision: Number(data.conversation_revision) };
    } else if (ev.event === 'delta' && typeof data.text === 'string') {
      yield { type: 'delta', text: data.text };
    } else if (ev.event === 'completed') {
      yield {
        type: 'completed',
        revision: Number(data.conversation_revision),
        actualModel: typeof data.actual_model === 'string' ? data.actual_model : null,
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
