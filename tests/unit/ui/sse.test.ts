import { describe, expect, it } from 'vitest';
import { readSse, titleFromPrompt } from '../../../web/src/lib/sse';

function stream(parts: (string | Uint8Array)[]) {
  const enc = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(c) {
      for (const p of parts) c.enqueue(typeof p === 'string' ? enc.encode(p) : p);
      c.close();
    },
  });
}

async function collect(parts: (string | Uint8Array)[]) {
  const out = [];
  for await (const ev of readSse(stream(parts))) out.push(ev);
  return out;
}

describe('client SSE reader (T17)', () => {
  it('parses named events across chunk and UTF-8 boundaries', async () => {
    const text =
      'event: accepted\ndata: {"turn_id":"t","conversation_revision":1}\n\nevent: delta\ndata: {"turn_id":"t","text":"বাংলা 🙂"}\n\n';
    const bytes = new TextEncoder().encode(text);
    const parts = [];
    for (let i = 0; i < bytes.length; i += 5) parts.push(bytes.slice(i, i + 5));
    expect(await collect(parts)).toEqual([
      { event: 'accepted', data: { turn_id: 't', conversation_revision: 1 } },
      { event: 'delta', data: { turn_id: 't', text: 'বাংলা 🙂' } },
    ]);
  });

  it('handles CRLF, comments, a final event without a blank line and malformed JSON', async () => {
    expect(
      await collect([
        ': ping\r\n\r\nevent: error\r\ndata: {"code":"X"}\r\n\r\nevent: delta\ndata: {bad\n\nevent: completed\ndata: {"ok":true}',
      ]),
    ).toEqual([
      { event: 'error', data: { code: 'X' } },
      { event: 'malformed' },
      { event: 'completed', data: { ok: true } },
    ]);
  });
});

describe('first-prompt title (T17)', () => {
  it('uses the first 60 code points on one line', () => {
    expect(titleFromPrompt('  প্রথম\nলাইন\tএবং  আরও ')).toBe('প্রথম লাইন এবং আরও');
    expect(Array.from(titleFromPrompt('🙂'.repeat(80))).length).toBe(60);
    expect(titleFromPrompt('   ')).toBe('New chat');
    // T18b: NFC before cutting, so the title matches searches from any keyboard.
    expect(titleFromPrompt('আ\u09DFের হিসাব')).toBe('আ\u09AF\u09BCের হিসাব');
  });
});
