import { describe, expect, it } from 'vitest';
import { userContent } from '../../worker/src/services/context';
import { buildGeminiBody } from '../../worker/src/services/providers/gemini';
import { buildGroqBody } from '../../worker/src/services/providers/groq';
import { buildCompletionBody } from '../../worker/src/services/providers/openrouter';
import { decodeJpegDataUrl, parseAttachments } from '../../worker/src/validation/attachments';

const JPEG = `data:image/jpeg;base64,${btoa(String.fromCharCode(0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4, 0xff, 0xd9))}`;
const messages = [
  { role: 'system' as const, content: 'sys' },
  { role: 'user' as const, content: 'আগের প্রশ্ন' },
  { role: 'assistant' as const, content: 'উত্তর' },
  { role: 'user' as const, content: 'এটা কী?' },
];

describe('image parts (T81)', () => {
  it('OpenRouter: only the final user message becomes text + image_url parts', () => {
    const body = buildCompletionBody({
      model: 'm',
      messages,
      maxTokens: 10,
      image: { mime: 'image/jpeg', dataUrl: JPEG },
    });
    expect(body.messages[1]?.content).toBe('আগের প্রশ্ন');
    expect(body.messages[3]?.content).toEqual([
      { type: 'text', text: 'এটা কী?' },
      { type: 'image_url', image_url: { url: JPEG } },
    ]);
    expect(buildCompletionBody({ model: 'm', messages, maxTokens: 10 }).messages[3]?.content).toBe('এটা কী?');
  });

  it('Gemini: inlineData with the bare base64 on the final user turn only', () => {
    const body = buildGeminiBody({ messages, maxTokens: 10, image: { mime: 'image/jpeg', dataUrl: JPEG } });
    expect(body.contents[0]?.parts).toEqual([{ text: 'আগের প্রশ্ন' }]);
    expect(body.contents[2]?.parts).toEqual([
      { text: 'এটা কী?' },
      { inlineData: { mimeType: 'image/jpeg', data: JPEG.slice(JPEG.indexOf(',') + 1) } },
    ]);
  });

  it('Groq bodies never carry images', () => {
    expect(JSON.stringify(buildGroqBody({ model: 'm', messages, maxTokens: 10 }))).not.toContain('image');
  });

  it('decodes only strict JPEG data URLs', () => {
    expect(decodeJpegDataUrl(JPEG)?.length).toBe(10);
    expect(decodeJpegDataUrl(JPEG.replace('jpeg', 'png'))).toBeNull();
    expect(decodeJpegDataUrl('data:image/jpeg;base64,')).toBeNull();
    expect(decodeJpegDataUrl(`data:image/jpeg;base64,${btoa('PNG.....')}`)).toBeNull();
    expect(decodeJpegDataUrl('data:image/jpeg;base64,/9j/4A=x')).toBeNull();
  });

  it('accepts one image beside text documents and refuses two images', () => {
    const img = (id: string) => ({
      id,
      kind: 'image',
      name: 'a.jpg',
      mime: 'image/jpeg',
      bytes: 10,
      sha256: 'a'.repeat(64),
      data_url: JPEG,
    });
    expect(parseAttachments([img('00000000-0000-4000-8000-000000000001')]).ok).toBe(true);
    expect(
      parseAttachments([
        img('00000000-0000-4000-8000-000000000001'),
        img('00000000-0000-4000-8000-000000000002'),
      ]),
    ).toEqual({ ok: false });
  });

  it('mentions an earlier, unstored image in history text', () => {
    expect(
      userContent('প্রশ্ন', [{ kind: 'image', name: 'r.jpg', mime: 'image/jpeg', text: null }], 'x'),
    ).toBe('প্রশ্ন\n\n[image "r.jpg" was attached to this message; it is not kept and is not available now]');
  });
});
