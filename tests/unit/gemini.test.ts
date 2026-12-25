import { describe, expect, it, vi } from 'vitest';
import {
  buildGeminiBody,
  geminiLabel,
  geminiModels,
  geminiStreamRequest,
  isGeminiModelAllowed,
  parseGeminiAllowlist,
} from '../../worker/src/services/providers/gemini';
import { streamCompletion } from '../../worker/src/services/providers/stream';
import { geminiDailyLimit, providerDailyLimit } from '../../worker/src/services/quota';

const enc = new TextEncoder();
const ev = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const chunk = (text: string, finishReason?: string, extra: Record<string, unknown> = {}) =>
  ev({
    candidates: [
      { content: { role: 'model', parts: [{ text }] }, ...(finishReason ? { finishReason } : {}) },
    ],
    modelVersion: 'gemini-3.8-flash',
    ...extra,
  });

function sse(chunks: (string | Uint8Array)[], status = 200) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const x of chunks) c.enqueue(typeof x === 'string' ? enc.encode(x) : x);
        c.close();
      },
    }),
    { status, headers: { 'content-type': 'text/event-stream' } },
  );
}

const BODY = buildGeminiBody({
  messages: [
    { role: 'system', content: 'নিয়ম' },
    { role: 'user', content: 'প্রশ্ন ১' },
    { role: 'assistant', content: 'উত্তর ১' },
    { role: 'user', content: 'প্রশ্ন ২' },
  ],
  maxTokens: 99_999,
});

async function run(response: Response) {
  const fetcher = vi.fn<(r: Request) => Promise<Response>>(async () => response);
  const deltas: string[] = [];
  const outcome = await streamCompletion({
    fetcher,
    apiKey: 'k',
    provider: 'gemini',
    model: 'gemini-3.8-flash',
    body: BODY,
    onDelta: (t) => {
      deltas.push(t);
    },
  });
  return { outcome, deltas, fetcher };
}

describe('Gemini model policy (T95)', () => {
  it('keeps only Gemini-shaped IDs from the operator allowlist', () => {
    expect(
      parseGeminiAllowlist(
        ' gemini-3.8-flash, gemini-3.5-flash-lite ,openrouter/free, ../x, gemini-3.8-flash,',
      ),
    ).toEqual(['gemini-3.8-flash', 'gemini-3.5-flash-lite']);
    expect(parseGeminiAllowlist(undefined)).toEqual([]);
    expect(parseGeminiAllowlist('gemini-3.8-flash?key=x')).toEqual([]);
  });

  it('labels models and lists them only when the secret is present', () => {
    expect(geminiLabel('gemini-3.5-flash-lite')).toBe('Gemini 3.5 Flash Lite');
    expect(geminiModels({ GEMINI_FREE_MODELS: 'gemini-3.8-flash' })).toEqual([]);
    expect(geminiModels({ GEMINI_API_KEY: 'k', GEMINI_FREE_MODELS: 'gemini-3.8-flash' })).toEqual([
      {
        id: 'gemini-3.8-flash',
        label: 'Gemini 3.8 Flash',
        provider_id: 'gemini',
        input_modalities: ['text'],
        free: true,
      },
    ]);
    expect(
      isGeminiModelAllowed({ GEMINI_API_KEY: 'k', GEMINI_FREE_MODELS: 'gemini-3.8-flash' }, 'gemini-3.8-pro'),
    ).toBe(false);
  });

  it('caps the Gemini daily limit (default 20, max 250) and keeps the OpenRouter cap at <= 1,000', () => {
    expect(geminiDailyLimit(undefined)).toBe(20);
    expect(geminiDailyLimit('abc')).toBe(20);
    expect(geminiDailyLimit('100')).toBe(100);
    expect(geminiDailyLimit('100000')).toBe(250);
    expect(providerDailyLimit({ DAILY_ATTEMPT_LIMIT: '5000', GEMINI_DAILY_LIMIT: '30' }, 'openrouter')).toBe(
      1_000,
    );
    expect(providerDailyLimit({ DAILY_ATTEMPT_LIMIT: '500', GEMINI_DAILY_LIMIT: '30' }, 'gemini')).toBe(30);
  });
});

describe('Gemini request body and endpoint (T95)', () => {
  it('maps roles, moves system text to systemInstruction and caps output tokens', () => {
    expect(BODY).toEqual({
      systemInstruction: { parts: [{ text: 'নিয়ম' }] },
      contents: [
        { role: 'user', parts: [{ text: 'প্রশ্ন ১' }] },
        { role: 'model', parts: [{ text: 'উত্তর ১' }] },
        { role: 'user', parts: [{ text: 'প্রশ্ন ২' }] },
      ],
      generationConfig: { maxOutputTokens: 2048 },
    });
    expect(BODY).not.toHaveProperty('tools');
  });

  it('asks Gemini 3 and later for the low thinking level only', () => {
    const msgs = [{ role: 'user' as const, content: 'প্রশ্ন' }];
    for (const model of [
      'gemini-3.8-flash',
      'gemini-3.5-flash-lite',
      'gemini-3-flash-preview',
      'gemini-4-argon',
    ])
      expect(buildGeminiBody({ model, messages: msgs, maxTokens: 10 }).generationConfig).toEqual({
        maxOutputTokens: 10,
        thinkingConfig: { thinkingLevel: 'low' },
      });
    for (const model of ['gemini-2.5-flash', 'gemini-2.0-flash', undefined])
      expect(
        buildGeminiBody({ ...(model ? { model } : {}), messages: msgs, maxTokens: 10 }).generationConfig,
      ).toEqual({
        maxOutputTokens: 10,
      });
  });

  it('builds the fixed streaming URL with the key only in a header and refuses odd model codes', () => {
    const req = geminiStreamRequest('secret', 'gemini-3.8-flash', BODY, new AbortController().signal);
    expect(req.url).toBe(
      'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
    );
    expect(req.headers.get('x-goog-api-key')).toBe('secret');
    expect(req.redirect).toBe('manual');
    expect(() => geminiStreamRequest('k', '../models/x', BODY, new AbortController().signal)).toThrow();
  });
});

describe('Gemini stream parsing (T95)', () => {
  it('streams text across chunk boundaries and completes on STOP with the model version', async () => {
    const raw = chunk('আয় ') + chunk('বেড়েছে', 'STOP');
    const bytes = enc.encode(raw);
    const { outcome, deltas, fetcher } = await run(
      sse([bytes.slice(0, 37), bytes.slice(37, 120), bytes.slice(120)]),
    );
    expect(outcome).toEqual({ kind: 'completed', text: 'আয় বেড়েছে', actualModel: 'gemini-3.8-flash' });
    expect(deltas.join('')).toBe('আয় বেড়েছে');
    expect(fetcher).toHaveBeenCalledTimes(1);
  });

  it('treats MAX_TOKENS as a finished answer', async () => {
    const { outcome } = await run(sse([chunk('লম্বা উত্তর', 'MAX_TOKENS')]));
    expect(outcome.kind).toBe('completed');
  });

  it('skips thought parts', async () => {
    const thought = ev({
      candidates: [
        {
          content: { parts: [{ text: 'ভেতরের চিন্তা', thought: true }, { text: 'উত্তর' }] },
          finishReason: 'STOP',
        },
      ],
    });
    const { outcome } = await run(sse([thought]));
    expect(outcome).toMatchObject({ kind: 'completed', text: 'উত্তর' });
  });

  it.each(['SAFETY', 'RECITATION', 'BLOCKLIST', 'PROHIBITED_CONTENT', 'OTHER'])(
    'fails on finishReason %s',
    async (reason) => {
      const { outcome } = await run(sse([chunk('আংশিক'), chunk('', reason)]));
      expect(outcome).toMatchObject({ kind: 'failed', code: 'PROVIDER_ERROR', text: 'আংশিক' });
    },
  );

  it('fails when the prompt is blocked', async () => {
    const { outcome } = await run(sse([ev({ promptFeedback: { blockReason: 'SAFETY' } })]));
    expect(outcome).toMatchObject({ kind: 'failed', code: 'PROVIDER_ERROR' });
  });

  it('fails a stream that ends without a finish reason, and an empty answer', async () => {
    expect((await run(sse([chunk('অসম্পূর্ণ')]))).outcome).toMatchObject({
      kind: 'failed',
      code: 'PROVIDER_ERROR',
    });
    expect((await run(sse([chunk('', 'STOP')]))).outcome).toMatchObject({
      kind: 'failed',
      code: 'PROVIDER_EMPTY',
    });
  });

  it('maps HTTP errors and in-stream errors without exposing raw messages', async () => {
    const http = await run(
      new Response(
        JSON.stringify({ error: { code: 429, message: 'secret detail', status: 'RESOURCE_EXHAUSTED' } }),
        {
          status: 429,
        },
      ),
    );
    expect(http.outcome).toEqual({
      kind: 'failed',
      code: 'PROVIDER_RATE_LIMIT',
      text: '',
      actualModel: null,
      upstream: { status: 429, reason: 'RESOURCE_EXHAUSTED' },
    });
    expect(JSON.stringify(http.outcome)).not.toContain('secret detail');
    const ctx = await run(
      new Response(
        JSON.stringify({ error: { code: 400, message: 'input exceeds the maximum number of tokens' } }),
        {
          status: 400,
        },
      ),
    );
    expect(ctx.outcome).toMatchObject({ code: 'CONTEXT_LIMIT' });
    const inStream = await run(sse([chunk('ক'), ev({ error: { code: 503, message: 'overloaded' } })]));
    expect(inStream.outcome).toMatchObject({ kind: 'failed', code: 'PROVIDER_RATE_LIMIT', text: 'ক' });
  });

  it('keeps only safe diagnostics for logs: HTTP status and an enum reason, never message text', async () => {
    const badKey = await run(
      new Response(
        JSON.stringify({
          error: { code: 400, message: 'API key not valid. key=AIza-synthetic', status: 'INVALID_ARGUMENT' },
        }),
        { status: 400 },
      ),
    );
    expect(badKey.outcome).toMatchObject({
      code: 'PROVIDER_ERROR',
      upstream: { status: 400, reason: 'INVALID_ARGUMENT' },
    });
    expect(JSON.stringify(badKey.outcome)).not.toContain('AIza');
    const odd = await run(
      new Response(JSON.stringify({ error: { status: 'not an enum; DROP' } }), { status: 403 }),
    );
    expect(odd.outcome).toMatchObject({ upstream: { status: 403 } });
    expect(JSON.stringify(odd.outcome)).not.toContain('DROP');
    const safety = await run(sse([chunk('ক'), chunk('', 'SAFETY')]));
    expect(safety.outcome).toMatchObject({ upstream: { reason: 'SAFETY' } });
  });
});
