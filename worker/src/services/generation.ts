/**
 * Chat generation pipeline (docs/04_TRD.md "Common API rules" SSE contract and
 * "Persistence and concurrency protocol"). Order is fixed:
 *   reservation committed -> `accepted` event -> dispatching -> one provider
 *   stream -> terminal DB commit -> `completed` (or `error`) event.
 * A DB failure never emits `completed`; the turn then stays active until stale
 * recovery marks it interrupted. Nothing is ever replayed automatically.
 */
import type { TurnErrorCode } from '../../../shared/contracts/turns';
import { LIMITS } from '../../../shared/limits';
import { turnErrorMessage } from '../errors';
import { logEvent } from '../log';
import {
  finalizeTurn,
  markDispatching,
  recentCompletedTurns,
  type Acceptance,
  type TerminalResult,
} from '../repositories/turns';
import type { TurnRequest } from '../validation/turns';
import { memoryForContext } from '../repositories/memories';
import { imageAttachment, textAttachments } from '../validation/attachments';
import { assembleContext } from './context';
import { buildGeminiBody } from './providers/gemini';
import { buildGroqBody } from './providers/groq';
import { buildCompletionBody, type Fetcher } from './providers/openrouter';
import { streamCompletion, type StreamOutcome } from './providers/stream';

export interface SseSink {
  /**
   * Queues an event without waiting for the client to read it, so a slow or
   * stalled client cannot block upstream reading or finalization. Returns false
   * once the client is known to be gone.
   */
  send(event: 'accepted' | 'delta' | 'completed' | 'error', data: object): boolean;
  close(): void;
  /** Aborted when a write fails (client disconnected). */
  readonly gone: AbortSignal;
}

export interface GenerationInput {
  db: D1Database;
  apiKey: string;
  upstream: Fetcher;
  ownerId: string;
  conversationId: string;
  request: TurnRequest;
  acceptance: Acceptance;
  apiRequestId: string;
  sink: SseSink;
  now: () => number;
  streamOptions?: { deadlineMs?: number; idleTimeoutMs?: number };
}

function toTerminal(outcome: StreamOutcome): TerminalResult {
  if (outcome.kind === 'completed') {
    return {
      status: 'completed',
      outputText: outcome.text,
      actualModel: outcome.actualModel,
      errorCode: null,
    };
  }
  if (outcome.kind === 'aborted') {
    return {
      status: 'interrupted',
      outputText: outcome.text,
      actualModel: outcome.actualModel,
      errorCode: 'CLIENT_DISCONNECTED',
    };
  }
  return {
    status: outcome.code === 'OUTPUT_LIMIT' ? 'interrupted' : 'failed',
    outputText: outcome.text,
    actualModel: outcome.actualModel,
    errorCode: outcome.code,
  };
}

export async function runGeneration(input: GenerationInput): Promise<void> {
  const { db, sink, acceptance, request, ownerId } = input;
  const turnId = acceptance.turn.id;
  const sendError = (code: TurnErrorCode) =>
    sink.send('error', {
      turn_id: turnId,
      code,
      message: turnErrorMessage(code),
      request_id: input.apiRequestId,
    });

  const send = (event: 'accepted' | 'delta' | 'completed' | 'error', data: object) => sink.send(event, data);

  try {
    send('accepted', { turn_id: turnId, conversation_revision: acceptance.conversationRevision });

    let outcome: StreamOutcome;
    const dispatched = await markDispatching(db, ownerId, turnId, request.requestId, input.now());
    if (!dispatched) {
      // Cancelled or recovered between acceptance and dispatch: never call the provider.
      outcome = { kind: 'failed', code: 'PROVIDER_ERROR', text: '', actualModel: null };
    } else {
      const history = await recentCompletedTurns(
        db,
        ownerId,
        input.conversationId,
        request.retryOf ? [request.retryOf] : [],
      );
      const memory = await memoryForContext(db, ownerId);
      const context = assembleContext(
        history,
        request.text,
        new Date(input.now()),
        memory,
        textAttachments(request.attachments),
      );
      const provider = request.providerId;
      const image = imageAttachment(request.attachments);
      const message = {
        model: request.modelId,
        messages: context.messages,
        maxTokens: LIMITS.maxOutputTokens,
        // Validated JPEG; the acceptance path already proved this model is free and image-capable.
        image: image ? { mime: image.mime, dataUrl: image.data_url } : null,
      };
      outcome = await streamCompletion({
        fetcher: input.upstream,
        apiKey: input.apiKey,
        provider,
        model: request.modelId,
        body:
          provider === 'gemini'
            ? buildGeminiBody(message)
            : provider === 'groq'
              ? buildGroqBody({
                  messages: message.messages,
                  model: message.model,
                  maxTokens: message.maxTokens,
                })
              : buildCompletionBody(message),
        signal: sink.gone,
        onDelta: (text) => {
          send('delta', { turn_id: turnId, text });
        },
        ...input.streamOptions,
      });
    }

    let final;
    try {
      final = await finalizeTurn(db, ownerId, turnId, request.requestId, toTerminal(outcome), input.now());
    } catch {
      sendError('STORAGE_UNAVAILABLE');
      return;
    }
    logEvent({
      event: 'generation',
      request_id: input.apiRequestId,
      turn_status: final.turn.status,
      provider: request.providerId,
      ...(final.turn.error_code ? { code: final.turn.error_code } : {}),
      ...(outcome.kind === 'failed' && outcome.upstream?.status !== undefined
        ? { upstream_status: outcome.upstream.status }
        : {}),
      ...(outcome.kind === 'failed' && outcome.upstream?.reason
        ? { upstream_reason: outcome.upstream.reason }
        : {}),
    });
    if (final.won && final.turn.status === 'completed') {
      send('completed', {
        turn_id: turnId,
        conversation_revision: final.conversationRevision,
        status: 'completed',
        actual_model: final.turn.actual_model,
      });
    } else {
      // Either our own failure, or the winning state written by cancel/recovery.
      sendError((final.turn.error_code ?? 'PROVIDER_ERROR') as TurnErrorCode);
    }
  } catch {
    sendError('STORAGE_UNAVAILABLE');
  } finally {
    sink.close();
  }
}

/** SSE sink over a TransformStream; a failed write means the client disconnected. */
export function createSseStream(): { readable: ReadableStream<Uint8Array>; sink: SseSink } {
  const { readable, writable } = new TransformStream<Uint8Array, Uint8Array>();
  const writer = writable.getWriter();
  const encoder = new TextEncoder();
  const gone = new AbortController();
  let open = true;
  const markGone = () => {
    if (!open) return;
    open = false;
    gone.abort();
  };
  writer.closed.catch(markGone);
  const sink: SseSink = {
    gone: gone.signal,
    send(event, data) {
      if (!open) return false;
      writer.write(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`)).catch(markGone);
      return true;
    },
    close() {
      if (!open) return;
      open = false;
      writer.close().catch(() => undefined);
    },
  };
  return { readable, sink };
}
