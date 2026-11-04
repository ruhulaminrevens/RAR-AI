import { nfc } from '../../../shared/validation/normalize';
/**
 * Minimal SSE reader for the app's own same-origin stream (docs/04_TRD.md SSE
 * events). Handles chunk and UTF-8 boundaries, CRLF, comments and multi-line
 * data. Malformed JSON events are reported as `malformed`, never executed.
 */
export interface SseEvent {
  event: string;
  data: unknown;
}

export async function* readSse(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SseEvent | { event: 'malformed' }> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let name = 'message';
  let data: string[] = [];
  const flush = (): SseEvent | { event: 'malformed' } | null => {
    if (data.length === 0) {
      name = 'message';
      return null;
    }
    const raw = data.join('\n');
    const event = name;
    name = 'message';
    data = [];
    try {
      return { event, data: JSON.parse(raw) as unknown };
    } catch {
      return { event: 'malformed' };
    }
  };
  try {
    for (;;) {
      const { value, done } = await reader.read();
      buffer += done ? decoder.decode() : decoder.decode(value, { stream: true });
      const lines = buffer.split(/\r\n|\r|\n/);
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        if (line === '') {
          const ev = flush();
          if (ev) yield ev;
        } else if (!line.startsWith(':')) {
          const colon = line.indexOf(':');
          const field = colon === -1 ? line : line.slice(0, colon);
          let value = colon === -1 ? '' : line.slice(colon + 1);
          if (value.startsWith(' ')) value = value.slice(1);
          if (field === 'event') name = value;
          else if (field === 'data') data.push(value);
        }
      }
      if (done) {
        const ev = flush();
        if (ev) yield ev;
        return;
      }
    }
  } finally {
    reader.releaseLock();
  }
}

/** First `max` code points of the first prompt, single-line, as the conversation title (AppFlow F02). */
export function titleFromPrompt(text: string, max = 60): string {
  let single = '';
  // NFC first (T18b), so the title matches searches typed on any keyboard and is cut by real characters.
  for (const ch of nfc(text)) {
    const cp = ch.codePointAt(0) ?? 0;
    const control = cp <= 0x1f || (cp >= 0x7f && cp <= 0x9f) || cp === 0x2028 || cp === 0x2029;
    single += control ? ' ' : ch;
  }
  single = single.replace(/\s+/g, ' ').trim();
  const title = Array.from(single).slice(0, max).join('').trim();
  return title === '' ? 'New chat' : title;
}
