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
import { knowledgeForQuestion } from '../repositories/knowledge';
import { memoryForContext } from '../repositories/memories';
import { WORKERS_AI_CONTEXT_MAX_CHARS } from './providers/cloudflare';
import { imageAttachment, textAttachments } from '../validation/attachments';
import { assembleContext } from './context';
import { ADAPTERS, callProvider } from './providers/adapter';
import type { Fetcher } from './providers/openrouter';
import { reportedCostMicroUsd } from './paid/pricing';
import type { PaidDispatch } from './paid/routing';
import { isDefinitiveFreeFailure } from './paid/switchRule';
import type { StreamOutcome } from './providers/stream';

export type SseEvent = 'accepted' | 'delta' | 'fallback' | 'completed' | 'error';

export interface SseSink {
  /**
   * Queues an event without waiting for the client to read it, so a slow or
   * stalled client cannot block upstream reading or finalization. Returns false
   * once the client is known to be gone.
   */
  send(event: SseEvent, data: object): boolean;
  close(): void;
  /** Aborted when a write fails (client disconnected). */
  readonly gone: AbortSignal;
}

export interface GenerationInput {
  db: D1Database;
  apiKey: string;
  upstream: Fetcher;
  ownerId: string;
  /** Who is chatting: owner-only areas are described only to the owner (T82b). */
  role?: 'owner' | 'member';
  /** Cloudflare Workers AI only: the account for the fixed REST path (T96b). */
  accountId?: string;
  conversationId: string;
  request: TurnRequest;
  acceptance: Acceptance;
  apiRequestId: string;
  sink: SseSink;
  now: () => number;
  streamOptions?: { deadlineMs?: number; idleTimeoutMs?: number };
  /** Paid turn decided at acceptance (ADR10): reserved in the acceptance batch. */
  paid?: PaidDispatch | null;
  /**
   * Auto mode only: after a definitive free failure before any output, tries to
   * reserve one paid attempt for this same turn; null when not allowed.
   */
  switchToPaid?: (() => Promise<PaidDispatch | null>) | null;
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

  const send = (event: SseEvent, data: object) => sink.send(event, data);
  let paid: PaidDispatch | null = input.paid ?? null;

  try {
    send('accepted', {
      turn_id: turnId,
      conversation_revision: acceptance.conversationRevision,
      ...(paid ? { billing_mode: 'paid', model_id: paid.modelId, estimate_micro_usd: paid.estimate } : {}),
    });

    let outcome: StreamOutcome;
    let secretHistoryOmitted = 0;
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
      // T151: the Memory switch also covers Knowledge. A follow-up ("its address?") needs the message before it.
      const knowledge = memory
        ? await knowledgeForQuestion(db, ownerId, request.text, history[0]?.input_text ?? '')
        : [];
      const context = assembleContext(
        history,
        request.text,
        new Date(input.now()),
        memory,
        textAttachments(request.attachments),
        input.role ?? 'member',
        // T96b: a smaller whole-context cap keeps one Workers AI call within its neuron estimate.
        request.providerId === 'cloudflare' ? WORKERS_AI_CONTEXT_MAX_CHARS : LIMITS.contextMaxChars,
        knowledge,
      );
      secretHistoryOmitted = context.secretHistoryOmitted;
      const onDelta = (text: string) => {
        send('delta', { turn_id: turnId, text });
      };
      // One paid provider call on OpenRouter with the owner's key and the approved price ceiling.
      const paidCall = (plan: PaidDispatch) =>
        callProvider(
          ADAPTERS.openrouter,
          {
            modelId: plan.modelId,
            messages: context.messages,
            maxTokens: LIMITS.maxOutputTokens,
            maxPrice: plan.maxPrice,
          },
          {
            fetcher: input.upstream,
            apiKey: plan.apiKey,
            signal: sink.gone,
            onDelta,
            ...input.streamOptions,
          },
        );

      if (paid) {
        outcome = await paidCall(paid);
      } else {
        const adapter = ADAPTERS[request.providerId];
        const image = imageAttachment(request.attachments);
        outcome = await callProvider(
          adapter,
          {
            modelId: request.modelId,
            messages: context.messages,
            maxTokens: LIMITS.maxOutputTokens,
            // Validated JPEG; the acceptance path already proved this model is free and image-capable.
            image: image && adapter.supportsImage ? { mime: image.mime, dataUrl: image.data_url } : null,
          },
          {
            fetcher: input.upstream,
            apiKey: input.apiKey,
            signal: sink.gone,
            onDelta,
            ...(input.accountId ? { accountId: input.accountId } : {}),
            ...input.streamOptions,
          },
        );
        // ADR10 same-turn switch: auto mode, definitive free failure before any delta,
        // client still connected. Timeouts, partial streams and unknown outcomes never switch.
        if (input.switchToPaid && !sink.gone.aborted && isDefinitiveFreeFailure(outcome)) {
          const freeOutcome = outcome;
          const plan = await input.switchToPaid();
          if (plan) {
            paid = plan;
            logEvent({
              event: 'paid_switch',
              request_id: input.apiRequestId,
              provider: request.providerId,
              ...(freeOutcome.kind === 'failed' ? { code: freeOutcome.code } : {}),
            });
            send('fallback', {
              turn_id: turnId,
              from_model: request.modelId,
              to_model: plan.modelId,
              estimate_micro_usd: plan.estimate,
            });
            outcome = await paidCall(plan);
          }
        }
      }
    }

    const terminal = toTerminal(outcome);
    // T83 gate: a 402 on a paid call is the owner's key limit or credits running out, not the
    // free account: report PAID_UNAVAILABLE (no retry; the reservation stands).
    if (paid && terminal.errorCode === 'UPSTREAM_ACCOUNT_REQUIRED') terminal.errorCode = 'PAID_UNAVAILABLE';
    let final;
    try {
      final = await finalizeTurn(
        db,
        ownerId,
        turnId,
        request.requestId,
        terminal,
        input.now(),
        paid
          ? {
              modelId: paid.modelId,
              estimate: paid.estimate,
              reported: reportedCostMicroUsd(outcome.cost),
              periods: paid.periods,
            }
          : null,
      );
    } catch {
      sendError('STORAGE_UNAVAILABLE');
      return;
    }
    logEvent({
      event: 'generation',
      request_id: input.apiRequestId,
      turn_status: final.turn.status,
      provider: paid ? 'openrouter' : request.providerId,
      billing: paid ? 'paid' : 'free',
      ...(final.turn.error_code ? { code: final.turn.error_code } : {}),
      ...(secretHistoryOmitted > 0 ? { secret_history_omitted: secretHistoryOmitted } : {}),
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
        ...(final.turn.billing ? { billing: final.turn.billing } : {}),
        ...(secretHistoryOmitted > 0 ? { secret_history_omitted: secretHistoryOmitted } : {}),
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
