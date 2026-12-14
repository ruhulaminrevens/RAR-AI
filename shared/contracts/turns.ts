import type { ErrorCode } from './errors';
import type { Turn } from './conversations';

/**
 * Codes stored in turns.error_code and sent in SSE `error` events. HTTP catalog
 * codes plus turn-only outcomes (docs/04_TRD.md T10/T11/T12 implementation notes).
 */
export type TurnErrorCode =
  ErrorCode | 'CONTEXT_LIMIT' | 'OUTPUT_LIMIT' | 'LEASE_EXPIRED' | 'CANCELLED' | 'CLIENT_DISCONNECTED';

/** GET /turns/:id, POST /turns/:id/cancel and duplicate POST /turns replay. */
export interface TurnStatusDto {
  turn: Turn;
  conversation_revision: number;
}

/** SSE event payloads for POST /conversations/:id/turns. */
export interface SseAccepted {
  turn_id: string;
  conversation_revision: number;
}
export interface SseDelta {
  turn_id: string;
  text: string;
}
export interface SseCompleted {
  turn_id: string;
  conversation_revision: number;
  status: 'completed';
  actual_model: string | null;
  /** T128a: earlier turns left out of the context because they hold a key or token. */
  secret_history_omitted?: number;
}
export interface SseError {
  turn_id: string;
  code: TurnErrorCode;
  message: string;
  request_id: string;
}
