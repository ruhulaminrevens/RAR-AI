/** Conversation and turn read contracts (docs/04_TRD.md "Common API rules"). */
export type TurnStatus = 'accepted' | 'dispatching' | 'completed' | 'failed' | 'interrupted';
export type ProviderId = 'openrouter' | 'gemini' | 'groq';

export interface ConversationSummary {
  id: string;
  title: string;
  revision: number;
  created_at: number;
  updated_at: number;
}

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
