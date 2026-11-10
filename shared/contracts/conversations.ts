/** Conversation and turn read contracts (docs/04_TRD.md "Common API rules"). */
export type TurnStatus = 'accepted' | 'dispatching' | 'completed' | 'failed' | 'interrupted';
export type ProviderId = 'openrouter' | 'gemini' | 'groq' | 'cloudflare';

export interface ConversationSummary {
  id: string;
  title: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

/** Attachment metadata shown with a turn (R29/R30). Text is never sent back in reads. */
export interface AttachmentMeta {
  id: string;
  kind: 'text' | 'image';
  name: string;
  mime: string;
  bytes: number;
  chars: number;
}

/** Text attachment as sent with POST /conversations/:id/turns (extracted on the owner's device). */
export interface TextAttachmentInput {
  id: string;
  kind: 'text';
  name: string;
  mime: string;
  bytes: number;
  sha256: string;
  chars: number;
  text: string;
}

/**
 * One re-encoded JPEG per turn (R30), sent only to a verified free image-capable
 * model. sha256 is of the JPEG bytes in data_url. Not stored by default.
 */
export interface ImageAttachmentInput {
  id: string;
  kind: 'image';
  name: string;
  mime: 'image/jpeg';
  bytes: number;
  sha256: string;
  /** data:image/jpeg;base64,... */
  data_url: string;
}

export type AttachmentInput = TextAttachmentInput | ImageAttachmentInput;

export interface Turn {
  id: string;
  conversation_id: string;
  input_text: string;
  output_text: string;
  requested_model: string;
  provider_id: ProviderId;
  actual_model: string | null;
  status: TurnStatus;
  error_code: string | null;
  created_at: number;
  finished_at: number | null;
  retry_of: string | null;
  /** Present only when the turn has attachments, in send order. */
  attachments?: AttachmentMeta[];
  /** Present only for a paid answer (R32): costs are owner estimates in micro-USD, not invoices. */
  billing?: TurnBilling;
}

export interface TurnBilling {
  mode: 'paid';
  /** Worst-case reservation made before the paid call. */
  estimate_micro_usd: number;
  /** Provider-reported cost; null when none was reported (the estimate then stands). */
  actual_micro_usd: number | null;
}

export interface ConversationPage {
  items: ConversationSummary[];
  next_cursor: string | null;
}

export interface ConversationDetail {
  conversation: ConversationSummary;
  /** Display order (oldest first) within the page; pages walk toward older turns. */
  turns: Turn[];
  next_cursor: string | null;
}

export const DEFAULT_CONVERSATION_TITLE = 'New chat';
