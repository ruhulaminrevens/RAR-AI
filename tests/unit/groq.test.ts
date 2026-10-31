import { describe, expect, it, vi } from 'vitest';
import {
  buildGroqBody,
  groqModels,
  groqStreamRequest,
  isGroqModelAllowed,
  parseGroqAllowlist,
} from '../../worker/src/services/providers/groq';
import { streamCompletion } from '../../worker/src/services/providers/stream';
import { groqDailyLimit, providerDailyLimit } from '../../worker/src/services/quota';

const enc = new TextEncoder();
const ev = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;

function sse(chunks: string[], status = 200) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const x of chunks) c.enqueue(enc.encode(x));
        c.close();
      },
    }),
    { status, headers: { 'content-type': 'text/event-stream' } },
  );
}

const BODY = buildGroqBody({
  model: 'openai/gpt-oss-120b',
  messages: [
    { role: 'system', content: 'নিয়ম' },
    { role: 'user', content: 'প্রশ্ন' },
  ],
  maxTokens: 50_000,
});

describe('Groq model policy and request (T96)', () => {
  it('keeps only Groq-shaped IDs and lists them only with the secret', () => {
    expect(
      parseGroqAllowlist('openai/gpt-oss-120b, llama-3.3-70b-versatile, ../x, a/b/c, https://evil.example'),
    ).toEqual(['openai/gpt-oss-120b', 'llama-3.3-70b-versatile']);
    expect(groqModels({ GROQ_FREE_MODELS: 'openai/gpt-oss-120b' })).toEqual([]);
    expect(groqModels({ GROQ_API_KEY: 'k', GROQ_FREE_MODELS: 'openai/gpt-oss-120b' })[0]).toMatchObject({
      id: 'openai/gpt-oss-120b',
      provider_id: 'groq',
      free: true,
    });
    expect(
      isGroqModelAllowed(
        { GROQ_API_KEY: 'k', GROQ_FREE_MODELS: 'openai/gpt-oss-120b' },
        'openai/gpt-oss-20b',
      ),
    ).toBe(false);
  });

  it('caps the Groq daily limit (default 50, max 1,000)', () => {
    expect(groqDailyLimit(undefined)).toBe(50);
    expect(groqDailyLimit('300')).toBe(300);
    expect(groqDailyLimit('99999')).toBe(1000);
    expect(providerDailyLimit({ DAILY_ATTEMPT_LIMIT: '45', GROQ_DAILY_LIMIT: '7' }, 'groq')).toBe(7);
  });

  it('sends only model, messages, stream and max_completion_tokens to the fixed endpoint', () => {
    expect(BODY).toEqual({
      model: 'openai/gpt-oss-120b',
      messages: [
        { role: 'system', content: 'নিয়ম' },
        { role: 'user', content: 'প্রশ্ন' },
      ],
      stream: true,
      max_completion_tokens: 2048,
    });
    const req = groqStreamRequest('secret', BODY, new AbortController().signal);
    expect(req.url).toBe('https://api.groq.com/openai/v1/chat/completions');
    expect(req.headers.get('authorization')).toBe('Bearer secret');
    expect(req.redirect).toBe('manual');
    expect(() => groqStreamRequest('k', { ...BODY, model: '../x' }, new AbortController().signal)).toThrow();
  });
});

describe('Groq stream parsing (T96)', () => {
  async function run(response: Response) {
    const fetcher = vi.fn<(r: Request) => Promise<Response>>(async () => response);
    const outcome = await streamCompletion({ fetcher, apiKey: 'k', provider: 'groq', body: BODY });
    return { outcome, fetcher };
  }

  it('streams OpenAI-style deltas until [DONE]', async () => {
    const { outcome, fetcher } = await run(
      sse([
        ev({ model: 'openai/gpt-oss-120b', choices: [{ delta: { content: 'আয় ' } }] }),
        ev({
          model: 'openai/gpt-oss-120b',
          choices: [{ delta: { content: 'বেড়েছে' }, finish_reason: 'stop' }],
        }),
        'data: [DONE]\n\n',
      ]),
    );
    expect(outcome).toEqual({ kind: 'completed', text: 'আয় বেড়েছে', actualModel: 'openai/gpt-oss-120b' });
    expect(fetcher).toHaveBeenCalledTimes(1);
    expect((fetcher.mock.calls[0]?.[0] as Request).url).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
  });

  it('maps a 429 to PROVIDER_RATE_LIMIT without retry', async () => {
    const { outcome, fetcher } = await run(
      new Response(JSON.stringify({ error: { message: 'Rate limit reached', type: 'tokens' } }), {
        status: 429,
      }),
    );
    expect(outcome).toMatchObject({ kind: 'failed', code: 'PROVIDER_RATE_LIMIT' });
    expect(fetcher).toHaveBeenCalledTimes(1);
  });
});
