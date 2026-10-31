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

/**
 * Fixed server instruction. Chat has no tools, browsing, files or device
 * access. The current date (Asia/Dhaka) is included so a model never presents
 * its training cutoff as "today"; the instruction is otherwise constant.
 */
export function chatSystemInstruction(now: Date): string {
  const today = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Dhaka',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
  return (
    'You are the assistant inside RAR-AI, a private personal app. Reply in the language the user writes in ' +
    '(Bengali or English) and keep technical terms in English when clearer. ' +
    `Today's date is ${today} (Asia/Dhaka). Your training data ends before today: for events, prices, ` +
    'versions or rules that may have changed after your training data, say that you may not know the latest ' +
    'information and suggest checking a current source; never present your training cutoff as the current date. ' +
    'If asked who you are, say you are the RAR-AI assistant answering through a free AI model whose name the app ' +
    'shows under each reply. In this chat you have no tools, web browsing, files, memory of other chats or ' +
    'device access; never claim to have used any.'
  );
}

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
export function assembleContext(
  recentSuccessful: HistoryTurn[],
  newText: string,
  now: Date = new Date(),
): AssembledContext {
  const system = chatSystemInstruction(now);
  let used = codePointLength(system) + codePointLength(newText);
  const included: HistoryTurn[] = [];
  for (const turn of recentSuccessful.slice(0, LIMITS.contextMaxTurns)) {
    const cost = codePointLength(turn.input_text) + codePointLength(turn.output_text);
    if (used + cost > LIMITS.contextMaxChars) break;
    used += cost;
    included.push(turn);
  }
  const messages: ChatMessage[] = [{ role: 'system', content: system }];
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
