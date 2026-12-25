import { describe, expect, it } from 'vitest';
import {
  confirmationKey,
  issueConfirmation,
  readConfirmation,
} from '../../worker/src/services/paid/confirmation';
import {
  approvablePrice,
  buildPaidPrices,
  isPaidModelId,
  PAID_SHORTLIST_MAX,
  paidPeriods,
  paidShortlist,
  priceToMicroUsdPerMillion,
  reportedCostMicroUsd,
  worstCaseEstimate,
} from '../../worker/src/services/paid/pricing';
import { isDefinitiveFreeFailure } from '../../worker/src/services/paid/switchRule';
import { buildPaidCompletionBody } from '../../worker/src/services/providers/openrouter';
import { streamCompletion } from '../../worker/src/services/providers/stream';

const KEK = btoa(String.fromCharCode(...Array.from({ length: 32 }, (_, i) => i)));

describe('paid prices (T85)', () => {
  it('converts USD-per-token strings to micro-USD per million tokens, rounding up', () => {
    expect(priceToMicroUsdPerMillion('0.000003')).toBe(3_000_000);
    expect(priceToMicroUsdPerMillion('0')).toBe(0);
    expect(priceToMicroUsdPerMillion('0.00000000000001')).toBe(1); // below the scale: rounded up, never 0
    expect(priceToMicroUsdPerMillion('0.0000000000010000')).toBe(1);
    for (const bad of ['-1', '1e-6', '', 'abc', ' ', '0x10', '99999999999']) {
      expect(priceToMicroUsdPerMillion(bad)).toBeNull();
    }
    expect(priceToMicroUsdPerMillion(0.000003)).toBeNull();
  });

  it('approves only text models priced by prompt and completion alone', () => {
    expect(approvablePrice({ prompt: '0.000001', completion: '0.000002', request: '0' })).toEqual({
      prompt: 1_000_000,
      completion: 2_000_000,
    });
    expect(approvablePrice({ prompt: '0', completion: '0' })).toBeNull();
    expect(approvablePrice({ prompt: '0.000001', completion: '0.000002', web_search: '0.01' })).toBeNull();
    expect(approvablePrice({ prompt: '0.000001', completion: '0.000002', image: '0.001' })).toBeNull();
    expect(approvablePrice({ prompt: '0.000001', completion: '0.000002', overrides: [{}] })).toBeNull();
    expect(approvablePrice({ prompt: '-1', completion: '-1' })).toBeNull();
    expect(approvablePrice({ prompt: '0.000001' })).toBeNull();
  });

  it('keeps free IDs and routers out of the paid list', () => {
    expect(isPaidModelId('anthropic/claude-haiku-5.5')).toBe(true);
    // T87: no ':' variants at all (:online adds web-search cost, :batch is not for chat).
    for (const id of [
      'openrouter/free',
      'openrouter/auto',
      'vendor/model:free',
      'vendor/model:online',
      'vendor/model:batch',
      'vendor/model:nitro',
      'NoSlash',
      'a/b c',
    ]) {
      expect(isPaidModelId(id)).toBe(false);
    }
    const prices = buildPaidPrices({
      data: [
        {
          id: 'vendor/ok',
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          pricing: { prompt: '0.000001', completion: '0.000002' },
        },
        {
          id: 'vendor/image-out',
          architecture: { input_modalities: ['text'], output_modalities: ['image'] },
          pricing: { prompt: '0.000001', completion: '0.000002' },
        },
        {
          id: 'openrouter/auto',
          architecture: { input_modalities: ['text'], output_modalities: ['text'] },
          pricing: { prompt: '-1', completion: '-1' },
        },
      ],
    });
    expect([...prices.keys()]).toEqual(['vendor/ok']);
  });

  it('estimates the worst case from the whole input budget plus max output', () => {
    // 48,000 input tokens at $3/M + 2,048 output tokens at $15/M = $0.144 + $0.03072.
    expect(worstCaseEstimate({ prompt: 3_000_000, completion: 15_000_000 })).toBe(174_720);
    expect(reportedCostMicroUsd(0.004321)).toBe(4321);
    expect(reportedCostMicroUsd(0.000123)).toBe(123);
    for (const bad of [-1, Number.NaN, Infinity, '0.1', null, 20_000])
      expect(reportedCostMicroUsd(bad)).toBeNull();
    expect(paidPeriods(Date.UTC(2026, 10, 1, 0, 30))).toEqual({
      month: 'month:2026-11',
      day: 'day:2026-11-01',
    });
  });

  it('sends exactly one model with the approved price ceiling', () => {
    const body = buildPaidCompletionBody({
      model: 'vendor/ok',
      messages: [{ role: 'user', content: 'হ্যালো' }],
      maxTokens: 9_999,
      maxPrice: { prompt: 1_000_000, completion: 2_500_000 },
    });
    expect(body).toEqual({
      model: 'vendor/ok',
      messages: [{ role: 'user', content: 'হ্যালো' }],
      stream: true,
      max_tokens: 2048,
      provider: { max_price: { prompt: 1, completion: 2.5 } },
    });
  });

  it('switches only on definitive free failures before any output', () => {
    expect(isDefinitiveFreeFailure({ kind: 'failed', text: '', code: 'PROVIDER_RATE_LIMIT' })).toBe(true);
    expect(isDefinitiveFreeFailure({ kind: 'failed', text: '', code: 'UPSTREAM_ACCOUNT_REQUIRED' })).toBe(
      true,
    );
    expect(isDefinitiveFreeFailure({ kind: 'failed', text: '', code: 'MODEL_UNAVAILABLE' })).toBe(true);
    expect(
      isDefinitiveFreeFailure({
        kind: 'failed',
        text: '',
        code: 'PROVIDER_ERROR',
        upstream: { status: 503 },
      }),
    ).toBe(true);
    expect(isDefinitiveFreeFailure({ kind: 'failed', text: '', code: 'PROVIDER_TIMEOUT' })).toBe(false);
    expect(isDefinitiveFreeFailure({ kind: 'failed', text: 'x', code: 'PROVIDER_RATE_LIMIT' })).toBe(false);
    expect(isDefinitiveFreeFailure({ kind: 'failed', text: '', code: 'PROVIDER_ERROR' })).toBe(false);
    expect(isDefinitiveFreeFailure({ kind: 'aborted', text: '' })).toBe(false);
  });
});

describe('confirmation tokens (T85)', () => {
  const claims = {
    requestId: '11111111-1111-4111-8111-111111111111',
    conversationId: '22222222-2222-4222-8222-222222222222',
    revision: 3,
    modelId: 'vendor/ok',
    estimate: 174_720,
    expiresAt: 2_000_000_000_000,
  };

  it('round-trips and rejects tampering or another vault secret', async () => {
    const key = await confirmationKey(KEK);
    const token = await issueConfirmation(key, claims);
    expect(await readConfirmation(key, token)).toEqual(claims);
    const [v, payload, mac] = token.split('.');
    const forgedPayload = btoa(JSON.stringify({ ...claims, e: 1 }))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '');
    expect(await readConfirmation(key, `${v}.${forgedPayload}.${mac}`)).toBeNull();
    expect(await readConfirmation(key, `${v}.${payload}`)).toBeNull();
    expect(await readConfirmation(key, `v2.${payload}.${mac}`)).toBeNull();
    expect(await readConfirmation(key, 'x'.repeat(2_000))).toBeNull();
    const other = await confirmationKey(btoa(String.fromCharCode(...new Uint8Array(32).fill(7))));
    expect(await readConfirmation(other, token)).toBeNull();
    // Two tokens for the same claims differ (random nonce).
    expect(await issueConfirmation(key, claims)).not.toBe(token);
  });

  it('fails closed without a valid vault secret', async () => {
    await expect(confirmationKey(undefined)).rejects.toMatchObject({ code: 'PAID_UNAVAILABLE' });
    await expect(confirmationKey(btoa('short'))).rejects.toMatchObject({ code: 'PAID_UNAVAILABLE' });
  });
});

describe('stream usage cost (T85)', () => {
  const enc = new TextEncoder();
  const stream = (chunks: string[]) => async () =>
    new Response(
      new ReadableStream({
        start(c) {
          for (const x of chunks) c.enqueue(enc.encode(x));
          c.close();
        },
      }),
    );

  it('reads usage.cost from the final chunk and ignores malformed values', async () => {
    const ok = await streamCompletion({
      fetcher: stream([
        'data: {"model":"vendor/ok","choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}]}\n\n',
        'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":1,"cost":0.00042}}\n\n',
        'data: [DONE]\n\n',
      ]),
      apiKey: 'k',
      body: {},
    });
    expect(ok).toMatchObject({ kind: 'completed', text: 'hi', cost: 0.00042 });
    const bad = await streamCompletion({
      fetcher: stream([
        'data: {"choices":[{"delta":{"content":"hi"},"finish_reason":"stop"}],"usage":{"cost":"9"}}\n\n',
        'data: [DONE]\n\n',
      ]),
      apiKey: 'k',
      body: {},
    });
    expect(bad).not.toHaveProperty('cost');
  });
});

describe('paid short list (T158)', () => {
  const e = (id: string, created: number, prompt: number, completion: number, label = id) => ({
    id,
    label,
    created,
    prompt,
    completion,
  });

  it('offers the newest, then the cheapest other model per maker, well-known makers first, at most 15', () => {
    const list = paidShortlist([
      e('openai/old', 1, 5, 5),
      e('openai/new', 3, 9, 9),
      e('openai/mid', 2, 1, 1),
      e('aaa-labs/x', 9, 1, 1),
      e('mistralai/nemo', 1, 1, 1),
    ]).map((m) => m.id);
    expect(list).toEqual(['openai/new', 'mistralai/nemo', 'openai/mid', 'aaa-labs/x']);

    const many = Array.from({ length: 40 }, (_, i) => e(`maker${i}/m`, i, 1, 1));
    expect(paidShortlist(many)).toHaveLength(PAID_SHORTLIST_MAX);
    expect(PAID_SHORTLIST_MAX).toBeLessThanOrEqual(15);
  });

  it('never offers uncensored or role-play models', () => {
    const list = paidShortlist([
      e('cognitivecomputations/dolphin-mistral-24b-venice-edition', 5, 1, 1, 'Venice: Uncensored'),
      e('aion-labs/aion-rp-llama-3.1-8b', 5, 1, 1, 'AionLabs: Aion-RP 1.0 (8B)'),
      e('vendor/plain', 1, 1, 1, 'Something Uncensored'),
      e('amazon/nova-micro-v1', 1, 1, 1, 'Amazon: Nova Micro 1.0'),
    ]).map((m) => m.id);
    expect(list).toEqual(['amazon/nova-micro-v1']);
  });
});
