import { describe, expect, it } from 'vitest';
import { LIMITS } from '../../shared/limits';
import { assembleContext, chatSystemInstruction } from '../../worker/src/services/context';
import { AdapterRefusal, ADAPTERS, buildProviderBody } from '../../worker/src/services/providers/adapter';
import {
  cloudflareModels,
  cloudflareStreamRequest,
  isCloudflareModelAllowed,
  parseWorkersAiAllowlist,
  WORKERS_AI_CONTEXT_MAX_CHARS,
  WORKERS_AI_NEURON_BUDGET,
  workersAiDailyLimit,
  worstCaseNeurons,
} from '../../worker/src/services/providers/cloudflare';
import { streamCompletion } from '../../worker/src/services/providers/stream';

const ACCOUNT = '0123456789abcdef0123456789abcdef';
const SMALL = '@cf/openai/gpt-oss-20b';
const BIG = '@cf/meta/llama-3.3-70b-instruct-fp8-fast';
const env = (over: Record<string, string | undefined> = {}) => ({
  WORKERS_AI_API_TOKEN: 'test-token',
  WORKERS_AI_ACCOUNT_ID: ACCOUNT,
  WORKERS_AI_FREE_MODELS: `${SMALL},${BIG}`,
  ...over,
});

describe('Cloudflare Workers AI free provider (T96b)', () => {
  it('allows only @cf models with verified neuron prices, and only with token and a valid account', () => {
    expect(
      parseWorkersAiAllowlist(`${SMALL}, ${BIG}, @cf/unknown/model, gpt-oss-20b, ../x, ${SMALL}`),
    ).toEqual([SMALL, BIG]);
    expect(cloudflareModels(env()).map((m) => [m.id, m.provider_id, m.free, m.input_modalities])).toEqual([
      [SMALL, 'cloudflare', true, ['text']],
      [BIG, 'cloudflare', true, ['text']],
    ]);
    expect(cloudflareModels(env({ WORKERS_AI_API_TOKEN: undefined }))).toEqual([]);
    expect(cloudflareModels(env({ WORKERS_AI_ACCOUNT_ID: 'not-an-account' }))).toEqual([]);
    expect(isCloudflareModelAllowed(env(), SMALL)).toBe(true);
    expect(isCloudflareModelAllowed(env(), '@cf/unknown/model')).toBe(false);
  });

  it('keeps a whole day of worst-case calls below the 10,000-neuron free allocation', () => {
    // Every context character counted as one token, full output: the most expensive allowed model decides.
    expect(worstCaseNeurons(SMALL)).toBe(Math.ceil((24_000 * 18_182 + 2_048 * 27_273) / 1e6));
    expect(worstCaseNeurons(BIG)).toBe(Math.ceil((24_000 * 26_668 + 2_048 * 204_805) / 1e6));
    const both = workersAiDailyLimit({ ...env(), WORKERS_AI_DAILY_LIMIT: '500' });
    expect(both).toBe(Math.floor(WORKERS_AI_NEURON_BUDGET / worstCaseNeurons(BIG)));
    expect(both * worstCaseNeurons(BIG)).toBeLessThan(10_000);
    const small = workersAiDailyLimit({
      ...env({ WORKERS_AI_FREE_MODELS: SMALL }),
      WORKERS_AI_DAILY_LIMIT: '500',
    });
    expect(small * worstCaseNeurons(SMALL)).toBeLessThanOrEqual(WORKERS_AI_NEURON_BUDGET);
    expect(workersAiDailyLimit(env({ WORKERS_AI_FREE_MODELS: SMALL }))).toBe(
      Math.min(LIMITS.workersAiDailyAttemptDefault, Math.floor(9_000 / worstCaseNeurons(SMALL))),
    );
    expect(
      workersAiDailyLimit({ ...env({ WORKERS_AI_FREE_MODELS: SMALL }), WORKERS_AI_DAILY_LIMIT: '3' }),
    ).toBe(3);
    expect(workersAiDailyLimit(env({ WORKERS_AI_FREE_MODELS: '' }))).toBe(0);
  });

  it('the parts never trimmed (system, full memory, longest input) fit the context cap', () => {
    const memory = {
      profile: 'প'.repeat(LIMITS.memoryProfileMaxChars),
      notes: Array.from({ length: 13 }, () => 'ন'.repeat(LIMITS.memoryNoteMaxChars)).slice(0, 13),
    };
    // Fill memory to its total cap.
    const total = memory.profile.length + memory.notes.join('').length;
    expect(total).toBeLessThanOrEqual(LIMITS.memoryTotalMaxChars);
    const ctx = assembleContext(
      [{ input_text: 'x'.repeat(5_000), output_text: 'y'.repeat(5_000) }],
      'অ'.repeat(LIMITS.promptMaxChars),
      new Date(0),
      memory,
      [],
      'owner',
      WORKERS_AI_CONTEXT_MAX_CHARS,
    );
    const used = ctx.messages.reduce((n, m) => n + Array.from(m.content).length, 0);
    expect(used).toBeLessThanOrEqual(WORKERS_AI_CONTEXT_MAX_CHARS);
    expect(ctx.includedTurns).toBe(0);
    expect(chatSystemInstruction(new Date(0), 'owner', 'present').length).toBeLessThan(3_000);
  });

  it('builds one OpenAI-style body to the fixed origin with the account in the path; refuses images and paid', () => {
    const body = buildProviderBody(ADAPTERS.cloudflare, {
      modelId: SMALL,
      messages: [{ role: 'user', content: 'হ্যালো' }],
      maxTokens: 9_999,
    });
    expect(body).toEqual({
      model: SMALL,
      messages: [{ role: 'user', content: 'হ্যালো' }],
      stream: true,
      max_tokens: 2048,
    });
    const req = cloudflareStreamRequest(ACCOUNT, 'tok', body as never, new AbortController().signal);
    expect(req.url).toBe(`https://api.cloudflare.com/client/v4/accounts/${ACCOUNT}/ai/v1/chat/completions`);
    expect(req.headers.get('authorization')).toBe('Bearer tok');
    expect(req.redirect).toBe('manual');
    expect(() =>
      cloudflareStreamRequest('../evil', 'tok', body as never, new AbortController().signal),
    ).toThrow();
    expect(() =>
      buildProviderBody(ADAPTERS.cloudflare, {
        modelId: SMALL,
        messages: [],
        maxTokens: 10,
        image: { mime: 'image/jpeg', dataUrl: 'data:image/jpeg;base64,AA==' },
      }),
    ).toThrow(AdapterRefusal);
    expect(() =>
      buildProviderBody(ADAPTERS.cloudflare, {
        modelId: SMALL,
        messages: [],
        maxTokens: 10,
        maxPrice: { prompt: 1, completion: 1 },
      }),
    ).toThrow(AdapterRefusal);
  });

  const run = (res: Response) => {
    const deltas: string[] = [];
    return streamCompletion({
      fetcher: async () => res,
      apiKey: 'tok',
      accountId: ACCOUNT,
      provider: 'cloudflare',
      model: SMALL,
      body: { model: SMALL, messages: [], stream: true, max_tokens: 10 },
      onDelta: (d) => {
        deltas.push(d);
      },
    }).then((outcome) => ({ outcome, deltas }));
  };

  it('reads an OpenAI-style SSE stream', async () => {
    const sse =
      `data: ${JSON.stringify({ model: SMALL, choices: [{ delta: { content: 'ঠিক ' } }] })}\n\n` +
      `data: ${JSON.stringify({ choices: [{ delta: { content: 'আছে' }, finish_reason: 'stop' }], usage: { prompt_tokens: 5, completion_tokens: 2 } })}\n\n` +
      'data: [DONE]\n\n';
    const { outcome, deltas } = await run(
      new Response(sse, { headers: { 'content-type': 'text/event-stream' } }),
    );
    expect(outcome).toMatchObject({ kind: 'completed', text: 'ঠিক আছে' });
    expect(deltas).toEqual(['ঠিক ', 'আছে']);
  });

  it('accepts a single non-streamed chat completion as one delta; malformed or empty JSON fails', async () => {
    const json = (doc: unknown) =>
      new Response(JSON.stringify(doc), { headers: { 'content-type': 'application/json' } });
    const ok = await run(
      json({
        model: SMALL,
        choices: [{ message: { content: 'পুরো উত্তর' } }],
        usage: { prompt_tokens: 3, completion_tokens: 4 },
      }),
    );
    expect(ok.outcome).toMatchObject({
      kind: 'completed',
      text: 'পুরো উত্তর',
      tokens: { input: 3, output: 4 },
    });
    expect(ok.deltas).toEqual(['পুরো উত্তর']);
    expect((await run(json({ choices: [] }))).outcome).toMatchObject({
      kind: 'failed',
      code: 'PROVIDER_ERROR',
    });
    expect((await run(json({ choices: [{ message: { content: '  ' } }] }))).outcome).toMatchObject({
      kind: 'failed',
      code: 'PROVIDER_EMPTY',
    });
  });
});
