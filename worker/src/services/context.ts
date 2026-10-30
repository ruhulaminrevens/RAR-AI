/**
 * Chat context assembly (docs/04_TRD.md "Model policy and provider contract").
 * At most 12 complete successful turns and 24,000 code points in total,
 * including the fixed system instruction and the new input. Only whole turns
 * are dropped, oldest first; the new text is never trimmed. The character
 * budget is a conservative proxy, not exact token counting.
 */
import { LIMITS } from '../../../shared/limits';
import type { ChatMessage } from './providers/openrouter';
import { codePointLength } from '../validation/text';

/** Fixed server instruction. Chat has no tools, browsing, files or device access. */
export const CHAT_SYSTEM_INSTRUCTION =
  'You are RAR-AI, a helpful personal assistant. Reply in the language the user writes in (Bengali or English) ' +
  'and keep technical terms in English when clearer. In this chat you have no tools, web browsing, files, ' +
  'memory of other chats or device access; never claim to have used any.';

export interface HistoryTurn {
  input_text: string;
  output_text: string;
}

export interface AssembledContext {
  messages: ChatMessage[];
  includedTurns: number;
  /** True when older successful turns exist that were not sent. */
  olderHistoryOmitted: boolean;
}

/**
 * @param recentSuccessful completed turns of this conversation, newest first;
 *   callers fetch at most contextMaxTurns + 1 so omission can be detected.
 */
export function assembleContext(recentSuccessful: HistoryTurn[], newText: string): AssembledContext {
  let used = codePointLength(CHAT_SYSTEM_INSTRUCTION) + codePointLength(newText);
  const included: HistoryTurn[] = [];
  for (const turn of recentSuccessful.slice(0, LIMITS.contextMaxTurns)) {
    const cost = codePointLength(turn.input_text) + codePointLength(turn.output_text);
    if (used + cost > LIMITS.contextMaxChars) break;
    used += cost;
    included.push(turn);
  }
  const messages: ChatMessage[] = [{ role: 'system', content: CHAT_SYSTEM_INSTRUCTION }];
  for (const turn of [...included].reverse()) {
    messages.push(
      { role: 'user', content: turn.input_text },
      { role: 'assistant', content: turn.output_text },
    );
  }
  messages.push({ role: 'user', content: newText });
  return {
    messages,
    includedTurns: included.length,
    olderHistoryOmitted: recentSuccessful.length > included.length,
  };
}
