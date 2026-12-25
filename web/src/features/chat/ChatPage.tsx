import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router';
import type {
  AttachmentMeta,
  ConversationSummary,
  AttachmentInput,
  Turn,
} from '../../../../shared/contracts/conversations';
import { LIMITS } from '../../../../shared/limits';
import { AttachButton, AttachmentList } from '../attachments/AttachControls';
import { buildPayload, planAttachments, useAttachments } from '../attachments/useAttachments';
import type { ModelEntry, PaidModelEntry } from '../../../../shared/contracts/models';
import { useSession } from '../../app/session';
import { ConfirmDialog } from '../../components/ConfirmDialog';
import { InlineAlert } from '../../components/InlineAlert';
import { Skeleton } from '../../components/Skeleton';
import { StatusToast } from '../../components/StatusToast';
import { ApiFailure, apiJson } from '../../lib/api';
import type { UsageDto } from '../../../../shared/contracts/usage';
import { formatUsd } from '../../lib/money';
import type { PaidConfirmationDetails } from '../../../../shared/contracts/errors';
import { useI18n } from '../../lib/i18n';
import { titleFromPrompt } from '../../lib/sse';
import { errorKey } from '../../locales';
import { Button } from '../../components/Button';
import { Icon } from '../../components/Icon';
import { DeleteDialog, RenameDialog } from '../history/ConversationDialogs';
import { CONVERSATION_RENAMED } from '../history/historyApi';
import { notifyUsageChanged } from '../usage/usageEvents';
import { Mascot } from '../../components/Mascot';
import { useReadAloud } from './useReadAloud';
import { useChatScroll } from './useChatScroll';
import {
  billingFrom,
  cancelTurn,
  createConversation,
  getConversation,
  getTurn,
  listModels,
  sendTurn,
} from './chatApi';
import { Composer } from './Composer';
import { MessageList, type DisplayTurn } from './MessageList';
import { canShareFiles, downloadText } from './exportDom';
import type { ExportLabels, ExportSnapshot } from './exportChat';
import { PrintableChat } from './PrintableChat';
import { MemoryIndicator } from '../memory/MemoryIndicator';
import { ComposerUsage } from '../usage/ComposerUsage';
import { AUTO_MODEL, autoOrder, shortModelName } from './autoModel';
import { ModelPicker } from './ModelPicker';
import { SecretWarning } from './SecretWarningPanel';
import {
  buildOverride,
  checkOutgoing,
  fromServer,
  outgoingKey,
  type SecretWarningState,
} from './secretWarning';
import { maskSecrets } from '../../../../shared/router/dataClass';
import styles from './chat.module.css';

/** Another answer holds the person's one model call: wait for it, at most as long as it can last. */
const BUSY_RETRY_MS = 2_500;
const BUSY_WAIT_MS = 125_000;

function pause(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const stop = () => {
      window.clearTimeout(id);
      reject(new DOMException('aborted', 'AbortError'));
    };
    const id = window.setTimeout(() => {
      signal.removeEventListener('abort', stop);
      resolve();
    }, ms);
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop, { once: true });
  });
}

/** Auto needs a choice to make; with a single free model that model is simply selected. */
const defaultModel = (models: readonly ModelEntry[] | null) =>
  models && models.length > 1 ? AUTO_MODEL : (models?.[0]?.id ?? '');

/** Provider-data notice is acknowledged once per page session, in memory only. */
let providerNoticeAcknowledged = false;

function fromTurn(t: Turn): DisplayTurn {
  return {
    id: t.id,
    input: t.input_text,
    output: t.output_text,
    status: t.status,
    errorCode: t.error_code,
    model: t.actual_model ?? t.requested_model,
    requested: t.requested_model,
    unsaved: false,
    ...(t.attachments ? { attachments: t.attachments } : {}),
    ...(t.status === 'completed' ? { billing: billingFrom(t.billing) } : {}),
  };
}

const metaOf = (list: AttachmentInput[]): AttachmentMeta[] =>
  list.map((a) => ({
    id: a.id,
    kind: a.kind,
    name: a.name,
    mime: a.mime,
    bytes: a.bytes,
    chars: a.kind === 'text' ? a.chars : 0,
  }));

interface Pending {
  requestId: string;
  text: string;
  retryOf: string | null;
  /** Extracted text payload, fixed when Send was pressed (budget already applied). Chips stay until acceptance. */
  attachments: AttachmentInput[];
  /** Ask-mode paid confirmation token, set only after the owner confirmed the paid answer (R32). */
  paidConfirmation?: string;
  /** T128b: "not a secret — send" for this exact text and attachments; never reused for another send. */
  secretOverride?: { kinds: string[]; text_sha256: string };
}

function withoutOverride(p: Pending): Pending {
  const rest = { ...p };
  delete rest.secretOverride;
  return rest;
}

/** Focus the composer's text area (after Mask, Edit or Cancel on the secret panel). */
function focusComposer() {
  requestAnimationFrame(() => document.querySelector<HTMLTextAreaElement>('[data-composer-input]')?.focus());
}

/** /chat and /chat/:id — F02/F03 generation flow (docs/02_AppFlow.md). */
export function ChatPage() {
  const { t, formatNumber, formatDateTime, locale } = useI18n();
  const { reportFailure, state: sessionState } = useSession();
  const isMember = sessionState.kind === 'ready' && sessionState.role === 'member';
  const params = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const routeId = params.id ?? null;
  const playback = useReadAloud(routeId);
  const [listening, setListening] = useState(false);
  // The fragment chooses static copy only. It grants no permission or data access.
  const source =
    !routeId && sessionState.kind === 'ready' && sessionState.role === 'owner'
      ? (['finance', 'smartdocs', 'wordpress'] as const).find((key) => location.hash === '#' + key)
      : undefined;

  const [models, setModels] = useState<ModelEntry[] | null>(null);
  /** T87c: owner-approved paid models (owner only, empty when paid is not set up). */
  const [paidModels, setPaidModels] = useState<PaidModelEntry[]>([]);
  const [modelsFailed, setModelsFailed] = useState(false);
  const [modelId, setModelId] = useState('');
  const [conversation, setConversation] = useState<ConversationSummary | null>(null);
  const [turns, setTurns] = useState<DisplayTurn[]>([]);
  const [loading, setLoading] = useState(Boolean(routeId));
  const [draft, setDraft] = useState('');
  const [generating, setGenerating] = useState(false);
  /**
   * N03 (T23): the sent message and a waiting line appear at once, before the server has
   * accepted the turn (which can take seconds on a cold model list), and give way to the real turn.
   */
  const [waiting, setWaiting] = useState<DisplayTurn | null>(null);
  const [alert, setAlert] = useState<{
    key: Parameters<typeof t>[0];
    requestId: string | null;
    action?: 'reload' | 'refresh' | 'resend' | 'paidSettings' | 'switchModel';
    values?: Record<string, string>;
    /** For switchModel: a free model of another provider that still has local capacity today. */
    modelId?: string;
  } | null>(null);
  /** Ask mode: the server needs the owner's confirmation before a paid answer (F23). */
  const [paidAsk, setPaidAsk] = useState<{ pending: Pending; details: PaidConfirmationDetails } | null>(null);
  /** T128b: the secret warning panel and the send it was opened for (nothing was sent). */
  const [secretWarn, setSecretWarn] = useState<{
    state: SecretWarningState;
    pending: Pending;
    key: string;
  } | null>(null);
  const [secretBusy, setSecretBusy] = useState(false);
  const [announcement, setAnnouncement] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const [noticeOpen, setNoticeOpen] = useState(false);
  /** Another device changed this thread while a draft was typed: sending needs explicit acknowledgement. */
  const [remoteChanged, setRemoteChanged] = useState(false);
  const [renaming, setRenaming] = useState<ConversationSummary | null>(null);
  const [deleting, setDeleting] = useState<ConversationSummary | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const attach = useAttachments();
  /** Payloads sent from this tab, so Retry can resend the same files (never kept across reloads). */
  const sentAttachments = useRef(new Map<string, AttachmentInput[]>());
  const menuRef = useRef<HTMLDivElement>(null);
  /** Single chat export (T19b): busy while pages are read; printDoc renders the print-only view. */
  const [exporting, setExporting] = useState(false);
  const [printDoc, setPrintDoc] = useState<ExportSnapshot | null>(null);
  const shareSupported = useMemo(() => canShareFiles(), []);

  const abortRef = useRef<AbortController | null>(null);
  const liveTurnId = useRef<string | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const createdHere = useRef<string | null>(null);

  // Notice passed by a redirect (e.g. a deleted conversation opened from another device).
  useEffect(() => {
    const notice = (location.state as { notice?: string } | null)?.notice;
    if (notice === 'chat.notFound') setAlert({ key: 'chat.notFound', requestId: null });
  }, [location.state]);

  const loadModels = useCallback(() => {
    setModelsFailed(false);
    listModels().then(
      (list) => {
        setModels(list.models);
        setPaidModels(list.paid_models ?? []);
        setModelId((current) =>
          (current === AUTO_MODEL && list.models.length > 1) ||
          list.models.some((m) => m.id === current) ||
          (list.paid_models ?? []).some((m) => m.id === current)
            ? current
            : defaultModel(list.models),
        );
      },
      (err: unknown) => {
        reportFailure(err);
        setModelsFailed(true);
      },
    );
  }, [reportFailure]);

  useEffect(() => {
    loadModels();
  }, [loadModels]);

  useEffect(() => {
    const update = () => setOnline(navigator.onLine);
    window.addEventListener('online', update);
    window.addEventListener('offline', update);
    return () => {
      window.removeEventListener('online', update);
      window.removeEventListener('offline', update);
    };
  }, []);

  const loadConversation = useCallback(
    async (id: string) => {
      try {
        const detail = await getConversation(id);
        setConversation(detail.conversation);
        setTurns(detail.turns.map(fromTurn));
        setAlert(null);
      } catch (err) {
        reportFailure(err);
        if (err instanceof ApiFailure && err.code === 'NOT_FOUND') {
          navigate('/chat', { replace: true, state: { notice: 'chat.notFound' } });
        } else {
          setAlert({
            key: errorKey(err instanceof ApiFailure ? err.code : 'UNKNOWN'),
            requestId: err instanceof ApiFailure ? err.requestId : null,
            action: 'reload',
          });
        }
      } finally {
        setLoading(false);
      }
    },
    [navigate, reportFailure],
  );

  useEffect(() => {
    if (!routeId) {
      setConversation(null);
      setTurns([]);
      setLoading(false);
      return;
    }
    if (createdHere.current === routeId) return; // just created by this tab; state is already current
    setLoading(true);
    void loadConversation(routeId);
  }, [routeId, loadConversation]);

  // Focus refresh (no realtime sockets): pick up other devices' changes, never erase the draft.
  const conversationRef = useRef(conversation);
  conversationRef.current = conversation;
  const generatingRef = useRef(generating);
  generatingRef.current = generating;
  const draftRef = useRef(draft);
  draftRef.current = draft;
  useEffect(() => {
    const onFocus = async () => {
      const current = conversationRef.current;
      if (document.visibilityState !== 'visible' || !current || generatingRef.current) return;
      try {
        const detail = await getConversation(current.id);
        if (detail.conversation.revision !== current.revision) {
          setConversation(detail.conversation);
          setTurns(detail.turns.map(fromTurn));
          if (draftRef.current.trim() !== '') setRemoteChanged(true);
        }
      } catch (err) {
        reportFailure(err);
        if (err instanceof ApiFailure && err.code === 'NOT_FOUND') {
          createdHere.current = null;
          setConversation(null);
          setTurns([]);
          setRemoteChanged(false);
          setAlert({ key: 'chat.remoteDeleted', requestId: null });
          navigate('/chat', { replace: true });
        }
      }
    };
    const handler = () => void onFocus();
    window.addEventListener('focus', handler);
    document.addEventListener('visibilitychange', handler);
    return () => {
      window.removeEventListener('focus', handler);
      document.removeEventListener('visibilitychange', handler);
    };
  }, [navigate, reportFailure]);

  // T125: a rename from the sidebar menu updates this page's title (and revision) in place.
  useEffect(() => {
    const onRenamed = (event: Event) => {
      const summary = (event as CustomEvent<ConversationSummary>).detail;
      setConversation((cur) => (cur && summary && cur.id === summary.id ? summary : cur));
    };
    window.addEventListener(CONVERSATION_RENAMED, onRenamed);
    return () => window.removeEventListener(CONVERSATION_RENAMED, onRenamed);
  }, []);

  useEffect(() => {
    if (!menuOpen) return undefined;
    const onPointer = (event: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(event.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('pointerdown', onPointer);
    return () => document.removeEventListener('pointerdown', onPointer);
  }, [menuOpen]);

  // R30: a photo may go only to a verified free image-capable model; the picker narrows to those.
  const imageModels = (models ?? []).filter((m) => m.input_modalities.includes('image'));
  const hasImage = attach.drafts.some((d) => d.kind === 'image' && d.status !== 'error');
  // T87c: a new chat always starts on a free model.
  useEffect(() => {
    if (routeId === null && paidModels.some((m) => m.id === modelId)) setModelId(defaultModel(models));
    // Only when the route changes to a new chat.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId]);
  const pickerModels = hasImage ? imageModels : models;
  const imageDisabledReason = models && imageModels.length === 0 ? t('attach.imageUnavailable') : null;
  useEffect(() => {
    if (
      modelId !== AUTO_MODEL &&
      hasImage &&
      imageModels.length > 0 &&
      !imageModels.some((m) => m.id === modelId)
    ) {
      setModelId(imageModels[0]?.id ?? '');
    }
  }, [hasImage, imageModels, modelId]);

  const promptChars = Array.from(draft).length;
  const planned = planAttachments(promptChars, attach.drafts);
  const attachmentReason =
    hasImage && imageModels.length === 0
      ? t('attach.disabled.noImageModel')
      : attach.drafts.some((d) => d.status === 'extracting')
        ? t('attach.disabled.extracting')
        : attach.drafts.some((d) => d.status === 'error')
          ? t('attach.disabled.error')
          : planned.some((p) => p.noRoom)
            ? t('attach.disabled.noRoom', { max: formatNumber(LIMITS.turnInputMaxChars) })
            : null;

  // First /models request still running: say so instead of the error-like "choose a model".
  const modelsLoading = models === null && !modelsFailed;
  const noModelReason = modelsLoading ? t('model.loading') : t('chat.disabled.noModel');
  const disabledReason: string | null = remoteChanged
    ? t('chat.remoteChanged')
    : generating
      ? t('chat.disabled.busy')
      : !online
        ? t('status.offline')
        : !modelId
          ? noModelReason
          : draft.trim() === ''
            ? t('chat.disabled.blank')
            : attachmentReason;

  const upsertTurn = (id: string, patch: Partial<DisplayTurn>) =>
    setTurns((list) => list.map((turn) => (turn.id === id ? { ...turn, ...patch } : turn)));

  /**
   * After LOCAL_QUOTA: a free model of another provider whose local daily count
   * still has room (GET /usage), or null. Only a hint; the server decides again on send.
   */
  const otherFreeModel = async (): Promise<{ id: string; label: string } | null> => {
    if (!models) return null;
    const current = models.find((m) => m.id === modelId)?.provider_id ?? 'openrouter';
    try {
      const usage = await apiJson<UsageDto>('/api/v1/usage');
      for (const p of usage.providers) {
        if (p.provider_id === current || p.attempts >= p.local_limit) continue;
        const model = models.find((m) => m.provider_id === p.provider_id && m.free);
        if (model) return { id: model.id, label: shortModelName(model) };
      }
    } catch {
      // The plain limit message is shown instead.
    }
    return null;
  };

  /** Member whose daily share is used up (GET /usage), as opposed to the shared minute cap. */
  const memberShareUsedUp = async (): Promise<boolean> => {
    if (!isMember) return false;
    try {
      const usage = await apiJson<UsageDto>('/api/v1/usage');
      return usage.share ? usage.share.used >= usage.share.limit : false;
    } catch {
      return false;
    }
  };

  const run = async (pending: Pending) => {
    pendingRef.current = pending;
    setGenerating(true);
    setAlert(null);
    setWaiting({
      id: `waiting-${pending.requestId}`,
      input: pending.text,
      output: '',
      status: 'accepted',
      errorCode: null,
      model: null,
      unsaved: false,
    });
    let conv = conversation;
    try {
      if (!conv) {
        const id = crypto.randomUUID();
        // A confirmed "not a secret" message still never names the conversation (design §5).
        conv = await createConversation(
          id,
          titleFromPrompt(pending.secretOverride ? maskSecrets(pending.text).text : pending.text),
        );
        createdHere.current = conv.id;
        setConversation(conv);
        navigate(`/chat/${conv.id}`, { replace: true });
      }
      const controller = new AbortController();
      abortRef.current = controller;
      const common = {
        request_id: pending.requestId,
        text: pending.text,
        expected_revision: conv.revision,
        ...(pending.retryOf ? { retry_of: pending.retryOf } : {}),
        ...(pending.attachments.length > 0 ? { attachments: pending.attachments } : {}),
        ...(pending.paidConfirmation ? { paid_confirmation: pending.paidConfirmation } : {}),
        ...(pending.secretOverride ? { secret_override: pending.secretOverride } : {}),
      };
      const convId = conv.id;
      const auto = modelId === AUTO_MODEL;
      let queue = auto
        ? autoOrder(models ?? [], {
            text: pending.text,
            hasFiles: pending.attachments.some((a) => a.kind === 'text'),
            hasImage: pending.attachments.some((a) => a.kind === 'image'),
            failed: pending.retryOf
              ? turnsRef.current.find((x) => x.id === pending.retryOf)?.requested
              : null,
          })
        : (models ?? []).filter((m) => m.id === modelId);
      const usedModel = () => queue[0]?.id ?? modelId;
      const busyUntil = Date.now() + BUSY_WAIT_MS;
      /**
       * Refusals before acceptance reached no AI and stored nothing, so the same request may be sent
       * again: BUSY waits for the other answer, and Auto moves on when a free limit is used up or (T153)
       * the provider answered 429 a moment ago.
       */
      const send = async function* () {
        for (;;) {
          try {
            yield* sendTurn(
              convId,
              {
                ...common,
                model_id: usedModel(),
                provider_id: queue[0]?.provider_id ?? 'openrouter',
                ...(paidModels.some((m) => m.id === modelId) ? { paid_on_request: true } : {}),
                ...(auto && { auto }),
              },
              controller.signal,
            );
            return;
          } catch (err) {
            if (liveTurnId.current || !(err instanceof ApiFailure)) throw err;
            if (err.code === 'BUSY' && Date.now() < busyUntil) {
              setWaiting((w) => w && { ...w, notice: t('chat.queued') });
              await pause(BUSY_RETRY_MS, controller.signal);
              continue;
            }
            const refused = queue[0];
            const rest =
              // 429 before acceptance (LOCAL_QUOTA, T153 PROVIDER_RATE_LIMIT, PAID_DAILY_CAP) is per
              // provider, so its other models are skipped too; the last refusal is shown as before.
              err.status === 429
                ? queue.filter((m) => m.provider_id !== refused?.provider_id)
                : err.code === 'MODEL_UNAVAILABLE'
                  ? queue.slice(1)
                  : [];
            if (!auto || rest.length === 0) throw err;
            queue = rest;
          }
        }
      };
      let terminal = false;
      let keepLocal = false;
      let localId = `local-${pending.requestId}`;
      for await (const ev of send()) {
        if (ev.type === 'replay' || ev.type === 'accepted') setWaiting(null);
        if (ev.type === 'replay') {
          terminal = true;
          setTurns((list) => [...list.filter((x) => x.id !== ev.turn.id), fromTurn(ev.turn)]);
          setConversation((c) => (c ? { ...c, revision: ev.revision } : c));
        } else if (ev.type === 'accepted') {
          localId = ev.turnId;
          liveTurnId.current = ev.turnId;
          setDraft('');
          if (pending.attachments.length > 0) sentAttachments.current.set(ev.turnId, pending.attachments);
          if (!pending.retryOf) attach.clear();
          setConversation((c) => (c ? { ...c, revision: ev.revision } : c));
          setTurns((list) => [
            ...list,
            {
              id: ev.turnId,
              input: pending.text,
              output: '',
              status: 'streaming',
              errorCode: null,
              model: ev.paid ? ev.paid.model : usedModel(),
              requested: usedModel(),
              unsaved: false,
              ...(ev.paid
                ? {
                    notice: t('paid.acceptedNotice', {
                      model: ev.paid.model,
                      cost: formatUsd(locale, ev.paid.estimateMicroUsd),
                    }),
                  }
                : {}),
              ...(pending.attachments.length > 0 ? { attachments: metaOf(pending.attachments) } : {}),
            },
          ]);
          setAnnouncement(t('chat.responseStarted'));
        } else if (ev.type === 'fallback') {
          const notice = t('paid.fallbackNotice', {
            model: ev.toModel,
            cost: formatUsd(locale, ev.estimateMicroUsd),
          });
          upsertTurn(localId, { model: ev.toModel, notice });
          setAnnouncement(notice);
        } else if (ev.type === 'delta') {
          setTurns((list) => list.map((x) => (x.id === localId ? { ...x, output: x.output + ev.text } : x)));
        } else if (ev.type === 'completed') {
          terminal = true;
          setTurns((list) =>
            list.map((x) =>
              x.id === localId
                ? {
                    ...x,
                    status: 'completed',
                    model: ev.actualModel ?? x.model ?? usedModel(),
                    billing: ev.billing,
                  }
                : x,
            ),
          );
          setConversation((c) => (c ? { ...c, revision: ev.revision } : c));
          setAnnouncement(t('chat.responseComplete'));
        } else if (ev.type === 'error') {
          terminal = true;
          // STORAGE_UNAVAILABLE: the visible text was never persisted; label it and allow copy.
          const unsaved = ev.code === 'STORAGE_UNAVAILABLE';
          keepLocal = unsaved;
          setTurns((list) =>
            list.map((x) =>
              x.id === localId
                ? {
                    ...x,
                    status: unsaved ? 'interrupted' : 'failed',
                    errorCode: ev.code,
                    unsaved: unsaved && x.output !== '',
                  }
                : x,
            ),
          );
          setAnnouncement(t(errorKey(ev.code)));
        }
      }
      pendingRef.current = null;
      // T160: an answer (or a refusal after acceptance) changes today's count beside the account row.
      notifyUsageChanged();
      if (!terminal && liveTurnId.current) await reconcile(liveTurnId.current);
      else if (terminal && !keepLocal) void refreshAfterTerminal(conv.id);
    } catch (err) {
      let other: { id: string; label: string } | null;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      notifyUsageChanged();
      reportFailure(err);
      const code = err instanceof ApiFailure ? err.code : 'UNKNOWN';
      if (code === 'PAID_CONFIRMATION_REQUIRED' && err instanceof ApiFailure && err.details) {
        // Nothing was sent or reserved: ask, keeping the draft and files as they are.
        pendingRef.current = null;
        setPaidAsk({ pending, details: err.details });
        return;
      }
      if (
        (code === 'SECRET_BLOCKED' || code === 'SECRET_CONFIRM_REQUIRED') &&
        err instanceof ApiFailure &&
        err.secret
      ) {
        // T128a refused it before storing anything: the draft and files stay; show the panel.
        pendingRef.current = null;
        setSecretWarn({
          state: fromServer(code, err.secret),
          pending: withoutOverride({ ...pending, requestId: crypto.randomUUID() }),
          key: outgoingKey(pending.text, pending.attachments),
        });
        return;
      }
      if (liveTurnId.current) {
        await reconcile(liveTurnId.current);
      } else if (code === 'NETWORK') {
        // Not confirmed by the server: keep the same request ID so an explicit retry can never double-answer.
        setAlert({ key: 'chat.lostRequest', requestId: null, action: 'resend' });
      } else if (
        code === 'LOCAL_QUOTA' &&
        modelId !== AUTO_MODEL &&
        (other = await otherFreeModel()) !== null
      ) {
        // T87: say which other free model can still answer today instead of only "limit reached".
        pendingRef.current = null;
        setAlert({
          key: 'chat.quotaOtherFree',
          values: { model: other.label },
          requestId: null,
          action: 'switchModel',
          modelId: other.id,
        });
      } else {
        pendingRef.current = null;
        const shareUsedUp = code === 'LOCAL_QUOTA' && (await memberShareUsedUp());
        setAlert({
          key:
            code === 'REVISION_CONFLICT'
              ? 'history.changedElsewhere'
              : shareUsedUp
                ? 'chat.quotaMember'
                : errorKey(code),
          requestId: err instanceof ApiFailure ? err.requestId : null,
          ...(code === 'REVISION_CONFLICT' ? { action: 'reload' as const } : {}),
          ...(code === 'PAID_BUDGET_EXHAUSTED' ||
          code === 'PAID_DAILY_CAP' ||
          code === 'PAID_CONFIRMATION_INVALID'
            ? { action: 'paidSettings' as const }
            : {}),
        });
      }
    } finally {
      abortRef.current = null;
      liveTurnId.current = null;
      setGenerating(false);
      setWaiting(null);
    }
  };

  // Latest turns for callbacks that run after awaits.
  const turnsRef = useRef(turns);
  turnsRef.current = turns;

  const refreshAfterTerminal = async (id: string) => {
    try {
      const detail = await getConversation(id);
      setConversation(detail.conversation);
      setTurns(detail.turns.map(fromTurn));
    } catch {
      // Keep the locally shown state; the next navigation reloads it.
    }
  };

  /** Exactly one status check after a dropped stream; never a new AI call. */
  const reconcile = async (turnId: string) => {
    try {
      const state = await getTurn(turnId);
      const active = state.turn.status === 'accepted' || state.turn.status === 'dispatching';
      setConversation((c) => (c ? { ...c, revision: state.conversation_revision } : c));
      setTurns((list) =>
        list.map((x) =>
          x.id === turnId
            ? active
              ? { ...x, status: 'dispatching', unsaved: x.output !== '' }
              : { ...fromTurn(state.turn) }
            : x,
        ),
      );
      if (active) setAlert({ key: 'chat.stillWorking', requestId: null, action: 'refresh' });
    } catch (err) {
      reportFailure(err);
      setTurns((list) => list.map((x) => (x.id === turnId ? { ...x, unsaved: x.output !== '' } : x)));
      setAlert({ key: 'chat.stillWorking', requestId: null, action: 'refresh' });
    }
  };

  const startSend = (pending: Pending) => {
    // T128b: advisory check on this device before anything is created or sent; the server decides.
    if (!pending.secretOverride) {
      const found = checkOutgoing(pending.text, pending.attachments);
      if (found) {
        setSecretWarn({ state: found, pending, key: outgoingKey(pending.text, pending.attachments) });
        return;
      }
    }
    if (!providerNoticeAcknowledged) {
      pendingRef.current = pending;
      setNoticeOpen(true);
      return;
    }
    void run(pending);
  };

  // Any change to the message or its files closes the panel: a confirmation is never carried over.
  const currentKey = outgoingKey(draft, buildPayload(promptChars, attach.drafts));
  useEffect(() => {
    if (secretWarn && !secretWarn.pending.retryOf && !secretBusy && secretWarn.key !== currentKey)
      setSecretWarn(null);
  }, [currentKey, secretWarn, secretBusy]);

  const onSecretMask = () => {
    if (!secretWarn) return;
    const label = t('secret.maskLabel');
    const source = secretWarn.pending.retryOf ? secretWarn.pending.text : draft;
    const text = maskSecrets(source, label);
    const files = secretWarn.pending.retryOf ? 0 : attach.rewriteTexts((x) => maskSecrets(x, label));
    const count = text.masked + files;
    if (text.masked > 0 || secretWarn.pending.retryOf) setDraft(text.text);
    setSecretWarn(null);
    // Masking never sends: the person reviews the result and presses Send again.
    const note = count > 0 ? t('secret.masked', { count: formatNumber(count) }) : t('secret.maskedNothing');
    setAnnouncement(note);
    setToast(note);
    focusComposer();
  };

  const onSecretEdit = () => {
    if (!secretWarn) return;
    if (secretWarn.pending.retryOf) setDraft(secretWarn.pending.text);
    setSecretWarn(null);
    focusComposer();
  };

  const onSecretCancel = () => {
    setSecretWarn(null);
    focusComposer();
  };

  const onSecretConfirm = async () => {
    const warn = secretWarn;
    if (!warn) return;
    // Bound to exactly what the panel was opened for; a changed draft needs a new check.
    if (!warn.pending.retryOf && warn.key !== currentKey) {
      setSecretWarn(null);
      return;
    }
    setSecretBusy(true);
    try {
      const override = await buildOverride(warn.state, warn.pending.text, warn.pending.attachments);
      if (!override) return;
      setSecretWarn(null);
      startSend({ ...warn.pending, requestId: crypto.randomUUID(), secretOverride: override });
    } finally {
      setSecretBusy(false);
    }
  };

  const onSend = () =>
    startSend({
      requestId: crypto.randomUUID(),
      text: draft,
      retryOf: null,
      attachments: buildPayload(promptChars, attach.drafts),
    });

  // Retry resends the same extracted text only while this tab still has it.
  const lastTurn = turns.at(-1);
  const retryNeedsFiles = Boolean(lastTurn?.attachments?.length && !sentAttachments.current.has(lastTurn.id));

  const onStop = () => {
    const turnId = liveTurnId.current;
    abortRef.current?.abort();
    if (!turnId && waiting?.notice) return; // still in the queue: no AI was asked, nothing was counted
    setToast(t('chat.stopNotice'));
    if (!turnId) return;
    cancelTurn(turnId).then(
      (state) => {
        // Cancelling finalizes the turn and bumps the conversation revision; without this the next
        // Send carried the old revision and was refused with REVISION_CONFLICT (staging log 2026-11-01).
        setConversation((c) => (c ? { ...c, revision: state.conversation_revision } : c));
        setTurns((list) =>
          list.map((x) =>
            x.id === turnId
              ? {
                  ...fromTurn(state.turn),
                  output: x.output || state.turn.output_text,
                  unsaved: x.output !== '' && state.turn.output_text === '',
                }
              : x,
          ),
        );
      },
      (err: unknown) => reportFailure(err),
    );
  };

  const alertAction = (() => {
    if (!alert?.action) return undefined;
    if (alert.action === 'reload')
      return {
        label: t('action.reload'),
        onClick: () => conversation && void loadConversation(conversation.id),
      };
    if (alert.action === 'switchModel' && alert.modelId) {
      const target = alert.modelId;
      return {
        label: t('chat.useModel', { model: alert.values?.model ?? target }),
        onClick: () => {
          setModelId(target);
          setAlert(null);
        },
      };
    }
    if (alert.action === 'paidSettings')
      return { label: t('paid.openSettings'), onClick: () => navigate('/settings/providers') };
    if (alert.action === 'refresh') {
      return {
        label: t('chat.refreshStatus'),
        onClick: () => {
          const last = turnsRef.current.at(-1);
          if (last) void reconcile(last.id).then(() => conversation && refreshAfterTerminal(conversation.id));
        },
      };
    }
    return { label: t('action.retry'), onClick: () => pendingRef.current && void run(pendingRef.current) };
  })();

  const exportLabels = (): ExportLabels => ({
    you: t('export.you'),
    assistant: t('export.assistant'),
    exportedAt: t('export.exportedAt'),
    partialSize: t('export.partialSize'),
    partialPages: t('export.partialPages'),
    attachments: t('export.attachments'),
    notCompleted: t('chat.notCompleted'),
    inProgress: t('export.inProgress'),
    paid: t('export.paid'),
    free: t('export.free'),
    errorText: (code) => t(errorKey(code)),
    formatTime: formatDateTime,
  });

  const runExport = async (kind: 'md' | 'html' | 'print' | 'share') => {
    if (!conversation) return;
    setMenuOpen(false);
    setExporting(true);
    try {
      // Loaded on use, so the first download stays small (N03).
      const { collectConversation, fetchPage, safeFileName, toHtml, toMarkdown } =
        await import('./exportChat');
      const snap = await collectConversation(fetchPage(conversation.id));
      const now = new Date();
      if (kind === 'print') {
        setPrintDoc(snap);
        return;
      }
      const labels = exportLabels();
      const md = toMarkdown(snap, labels, now);
      if (kind === 'share') {
        const file = new File([md], safeFileName(snap.title, 'md', now), { type: 'text/markdown' });
        try {
          await navigator.share({ files: [file], title: snap.title });
        } catch (err) {
          // The person closing the share sheet is not a failure.
          if (!(err instanceof DOMException && err.name === 'AbortError')) throw err;
          return;
        }
      } else if (kind === 'md') {
        downloadText(md, safeFileName(snap.title, 'md', now), 'text/markdown');
      } else {
        downloadText(toHtml(snap, labels, now, locale), safeFileName(snap.title, 'html', now), 'text/html');
      }
      setToast(snap.partial ? t('export.donePartial') : t('export.done'));
    } catch (err) {
      reportFailure(err);
      setAlert({ key: 'export.failed', requestId: err instanceof ApiFailure ? err.requestId : null });
    } finally {
      setExporting(false);
    }
  };

  // Print the export view once it is in the page, then remove it.
  useEffect(() => {
    if (!printDoc) return undefined;
    const done = () => {
      document.body.classList.remove('rar-print-chat');
      setPrintDoc(null);
    };
    document.body.classList.add('rar-print-chat');
    window.addEventListener('afterprint', done, { once: true });
    const id = window.setTimeout(() => window.print(), 0);
    return () => {
      window.clearTimeout(id);
      window.removeEventListener('afterprint', done);
      document.body.classList.remove('rar-print-chat');
    };
  }, [printDoc]);

  // The waiting placeholder is cleared in the same update that adds the accepted turn.
  const shownTurns = waiting ? [...turns, waiting] : turns;
  const empty = !loading && shownTurns.length === 0 && !conversation;
  // T127: restore / follow / jump to latest. "Ready" only once this route's conversation is loaded.
  const scrollId = routeId ?? conversation?.id ?? null;
  const scroll = useChatScroll({
    id: scrollId,
    ready: !loading && conversation !== null && conversation.id === scrollId,
    turnCount: shownTurns.length,
    lastOutputLength: shownTurns.at(-1)?.output.length ?? 0,
  });

  return (
    <div className={`${styles.chat} ${empty ? styles.chatEmpty : ''}`}>
      {empty ? null : (
        <div className={styles.titleRow}>
          <h1>{conversation?.title ?? t('chat.title')}</h1>
          {conversation ? (
            <div className={styles.menu} ref={menuRef}>
              <Button
                iconOnly
                aria-label={t('history.more', { title: conversation.title })}
                aria-expanded={menuOpen}
                aria-controls="chat-title-menu"
                onClick={() => setMenuOpen((open) => !open)}
                onKeyDown={(e) => e.key === 'Escape' && setMenuOpen(false)}
              >
                <Icon name="more" />
              </Button>
              {menuOpen ? (
                <div
                  id="chat-title-menu"
                  className={styles.menuPanel}
                  onKeyDown={(e) => e.key === 'Escape' && setMenuOpen(false)}
                >
                  <Button
                    className={styles.menuItem}
                    onClick={() => {
                      setMenuOpen(false);
                      setRenaming(conversation);
                    }}
                    disabled={generating}
                    {...(generating ? { disabledReason: t('chat.disabled.busy') } : {})}
                  >
                    <Icon name="edit" size={18} />
                    {t('action.rename')}
                  </Button>
                  {(
                    [
                      ['md', 'file', 'export.markdown'],
                      ['html', 'file', 'export.html'],
                      ['print', 'print', 'export.print'],
                      ...(shareSupported ? ([['share', 'share', 'export.share']] as const) : []),
                    ] as const
                  ).map(([kind, icon, label]) => (
                    <Button
                      key={kind}
                      className={styles.menuItem}
                      onClick={() => void runExport(kind)}
                      disabled={generating || exporting}
                      {...(generating ? { disabledReason: t('chat.disabled.busy') } : {})}
                    >
                      <Icon name={icon} size={18} />
                      {t(label)}
                    </Button>
                  ))}
                  <Button
                    variant="danger"
                    className={styles.menuItem}
                    onClick={() => {
                      setMenuOpen(false);
                      setDeleting(conversation);
                    }}
                    disabled={generating}
                    {...(generating ? { disabledReason: t('chat.disabled.busy') } : {})}
                  >
                    <Icon name="trash" size={18} />
                    {t('action.delete')}
                  </Button>
                </div>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
      {remoteChanged ? (
        <InlineAlert
          tone="warning"
          heading={t('chat.remoteChanged')}
          action={{ label: t('chat.remoteAck'), onClick: () => setRemoteChanged(false) }}
        />
      ) : null}
      {alert ? (
        <InlineAlert
          tone={alert.action === 'refresh' ? 'warning' : 'danger'}
          heading={t(alert.key, alert.values)}
          {...(alert.requestId ? { requestId: alert.requestId } : {})}
          {...(alertAction ? { action: alertAction } : {})}
          onDismiss={() => setAlert(null)}
        />
      ) : null}
      {loading ? (
        <Skeleton lines={4} />
      ) : empty ? (
        <div className={styles.hero} data-welcome="">
          <Mascot className={styles.mascot} />
          <h1>{t('chat.greeting')}</h1>
          <p className={styles.muted}>
            {source ? t('launch.notice', { app: t(`launch.${source}`) }) : t('chat.welcome')}
          </p>
        </div>
      ) : shownTurns.length === 0 ? (
        <p className={styles.muted}>{t('chat.empty')}</p>
      ) : (
        <MessageList
          key={routeId ?? 'new'}
          playback={playback}
          listening={listening}
          turns={shownTurns}
          onCopied={(ok) =>
            ok ? setToast(t('action.copied')) : setAlert({ key: 'action.copyFailed', requestId: null })
          }
          onRetry={(turn) =>
            startSend({
              requestId: crypto.randomUUID(),
              text: turn.input,
              retryOf: turn.id,
              attachments: sentAttachments.current.get(turn.id) ?? [],
            })
          }
          retryDisabledReason={
            retryNeedsFiles
              ? t('attach.retryNeedsFiles')
              : generating
                ? t('chat.disabled.busy')
                : !online
                  ? t('status.offline')
                  : !modelId
                    ? noModelReason
                    : null
          }
        />
      )}
      <div className="visually-hidden" role="status" aria-live="polite">
        {announcement}
      </div>
      <Composer
        listening={listening}
        onListeningChange={(value) => {
          if (value) playback.stop();
          setListening(value);
        }}
        starterDraft={source ? t(`launch.${source}Draft`) : null}
        showStarters={empty && !attach.drafts.length}
        value={draft}
        onChange={setDraft}
        onSend={onSend}
        onStop={onStop}
        generating={generating}
        disabledReason={disabledReason}
        blankReason={t('chat.disabled.blank')}
        attachSlot={<AttachButton onFiles={attach.add} imageDisabledReason={imageDisabledReason} />}
        aboveSlot={
          !scroll.atBottom && shownTurns.length > 0 ? (
            <Button
              className={styles.jumpLatest}
              aria-label={t('chat.scrollLatest')}
              title={t('chat.scrollLatest')}
              onClick={scroll.scrollToLatest}
            >
              <Icon name="arrowDown" size={18} />
              <span>{t('chat.scrollLatest')}</span>
            </Button>
          ) : null
        }
        belowSlot={
          <>
            <ModelPicker
              models={pickerModels}
              paidModels={hasImage ? [] : paidModels}
              loading={modelsLoading}
              failed={modelsFailed}
              value={modelId}
              onChange={setModelId}
              onRetry={loadModels}
              disabled={generating}
            />
            <MemoryIndicator />
            <ComposerUsage />
          </>
        }
        topSlot={
          <>
            {secretWarn ? (
              <SecretWarning
                state={secretWarn.state}
                busy={secretBusy}
                onMask={onSecretMask}
                onEdit={onSecretEdit}
                onCancel={onSecretCancel}
                onConfirm={() => void onSecretConfirm()}
              />
            ) : null}
            {attach.limitHit ? (
              <InlineAlert tone="warning" heading={t('attach.limitCount')} onDismiss={attach.dismissLimit} />
            ) : null}
            <AttachmentList planned={planned} onRemove={attach.remove} />
          </>
        }
      />
      <ConfirmDialog
        open={noticeOpen}
        heading={t('chat.notice.title')}
        description={t('chat.notice.body')}
        confirmLabel={t('chat.notice.accept')}
        onCancel={() => {
          pendingRef.current = null;
          setNoticeOpen(false);
        }}
        onConfirm={() => {
          providerNoticeAcknowledged = true;
          setNoticeOpen(false);
          const pending = pendingRef.current;
          if (pending) void run(pending);
        }}
      />
      {printDoc ? <PrintableChat snapshot={printDoc} labels={exportLabels()} now={new Date()} /> : null}
      <RenameDialog
        conversation={renaming}
        onClose={() => setRenaming(null)}
        onRenamed={(summary) => {
          setRenaming(null);
          setConversation(summary);
          setToast(t('history.renamed'));
        }}
      />
      <DeleteDialog
        conversation={deleting}
        onClose={() => setDeleting(null)}
        onDeleted={() => {
          setDeleting(null);
          createdHere.current = null;
          setConversation(null);
          setTurns([]);
          setToast(t('history.deleted'));
          navigate('/chat', { replace: true });
        }}
      />
      <ConfirmDialog
        open={paidAsk !== null}
        heading={t('paid.confirmHeading')}
        description={
          paidAsk ? (
            <>
              <p>{t('paid.confirmBody')}</p>
              <p>{t('paid.confirmModel', { model: paidAsk.details.model_id })}</p>
              <p>
                {t('paid.confirmEstimate', { cost: formatUsd(locale, paidAsk.details.estimate_micro_usd) })}
              </p>
              <p>{t('paid.confirmBudget', { left: formatUsd(locale, paidAsk.details.budget_remaining) })}</p>
            </>
          ) : null
        }
        confirmLabel={t('paid.confirmSend')}
        initialFocus="cancel"
        onCancel={() => setPaidAsk(null)}
        onConfirm={() => {
          if (!paidAsk) return;
          const next = { ...paidAsk.pending, paidConfirmation: paidAsk.details.confirmation_token };
          setPaidAsk(null);
          void run(next);
        }}
      />
      <StatusToast message={toast} onDone={() => setToast(null)} />
    </div>
  );
}
