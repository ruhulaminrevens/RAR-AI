import { describe, expect, it } from 'vitest';
import {
  ADAPTERS,
  AdapterRefusal,
  assertSingleModel,
  buildProviderBody,
  callProvider,
} from '../../worker/src/services/providers/adapter';
import { buildGeminiBody } from '../../worker/src/services/providers/gemini';
import { buildGroqBody } from '../../worker/src/services/providers/groq';
import { buildCompletionBody, buildPaidCompletionBody } from '../../worker/src/services/providers/openrouter';
import {
  CATALOG_MAX_AGE_MS,
  catalogRoutable,
  parseCatalogEntry,
  type CatalogEntry,
} from '../../worker/src/services/providers/catalogPolicy';

// T98: the normalized provider interface (one model per request, fixed origins, the
// provider's own usage) and the pure catalog gate. No network: a fake fetcher records requests.

const enc = new TextEncoder();
const ev = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
function sse(chunks: string[]) {
  return new Response(
    new ReadableStream<Uint8Array>({
      start(c) {
        for (const x of chunks) c.enqueue(enc.encode(x));
        c.close();
      },
    }),
    { status: 200, headers: { 'content-type': 'text/event-stream' } },
  );
}

const MESSAGES = [
  { role: 'system' as const, content: 'নিয়ম' },
  { role: 'user' as const, content: 'প্রশ্ন' },
];
const IMAGE = { mime: 'image/jpeg' as const, dataUrl: 'data:image/jpeg;base64,AAAA' };

describe('normalized provider interface', () => {
  it('has exactly the four verified chat providers, each with its fixed official base', () => {
    expect(Object.keys(ADAPTERS).sort()).toEqual(['cloudflare', 'gemini', 'groq', 'openrouter']);
    expect(ADAPTERS.cloudflare.base).toBe('https://api.cloudflare.com/client/v4/accounts');
    expect(ADAPTERS.openrouter.base).toBe('https://openrouter.ai/api/v1');
    expect(ADAPTERS.gemini.base).toBe('https://generativelanguage.googleapis.com/v1beta');
    expect(ADAPTERS.groq.base).toBe('https://api.groq.com/openai/v1');
    expect(Object.isFrozen(ADAPTERS)).toBe(true);
  });

  it('builds byte-for-byte the same bodies the providers had before T98', () => {
    const call = { modelId: 'vendor/model:free', messages: MESSAGES, maxTokens: 900, image: IMAGE };
    expect(buildProviderBody(ADAPTERS.openrouter, call)).toEqual(
      buildCompletionBody({ model: call.modelId, messages: MESSAGES, maxTokens: 900, image: IMAGE }),
    );
    expect(buildProviderBody(ADAPTERS.gemini, { ...call, modelId: 'gemini-3.8-flash' })).toEqual(
      buildGeminiBody({ model: 'gemini-3.8-flash', messages: MESSAGES, maxTokens: 900, image: IMAGE }),
    );
    expect(
      buildProviderBody(ADAPTERS.groq, {
        modelId: 'openai/gpt-oss-120b',
        messages: MESSAGES,
        maxTokens: 900,
      }),
    ).toEqual(buildGroqBody({ model: 'openai/gpt-oss-120b', messages: MESSAGES, maxTokens: 900 }));
    const maxPrice = { prompt: 1_000_000, completion: 2_000_000 };
    expect(
      buildProviderBody(ADAPTERS.openrouter, {
        modelId: 'a/b',
        messages: MESSAGES,
        maxTokens: 900,
        maxPrice,
      }),
    ).toEqual(buildPaidCompletionBody({ model: 'a/b', messages: MESSAGES, maxTokens: 900, maxPrice }));
  });

  it('refuses what an adapter cannot do instead of silently dropping it', () => {
    const paid = { modelId: 'x', messages: MESSAGES, maxTokens: 10, maxPrice: { prompt: 1, completion: 1 } };
    expect(() => buildProviderBody(ADAPTERS.gemini, { ...paid, modelId: 'gemini-3.8-flash' })).toThrow(
      AdapterRefusal,
    );
    expect(() => buildProviderBody(ADAPTERS.groq, paid)).toThrow(AdapterRefusal);
    expect(() =>
      buildProviderBody(ADAPTERS.groq, {
        modelId: 'openai/gpt-oss-120b',
        messages: MESSAGES,
        maxTokens: 10,
        image: IMAGE,
      }),
    ).toThrow(AdapterRefusal);
    expect(() => buildProviderBody(ADAPTERS.openrouter, { ...paid, image: IMAGE })).toThrow(AdapterRefusal);
  });

  it('rejects any body that could reach another model, a tool or a route', () => {
    const a = ADAPTERS.openrouter;
    for (const extra of [
      { models: ['a', 'b'] },
      { route: 'fallback' },
      { plugins: [{ id: 'web' }] },
      { tools: [] },
      { tool_choice: 'auto' },
      { transforms: ['middle-out'] },
      { provider: { order: ['x'] } },
      { provider: { allow_fallbacks: true } },
    ])
      expect(() => assertSingleModel(a, { model: 'm', ...extra }, 'm'), JSON.stringify(extra)).toThrow(
        AdapterRefusal,
      );
    expect(() => assertSingleModel(a, { model: 'other' }, 'm')).toThrow(AdapterRefusal);
    expect(() => assertSingleModel(a, { model: 'm', provider: { max_price: {} } }, 'm')).not.toThrow();
  });

  it('sends one request to the fixed origin and returns the usage the provider reported', async () => {
    const cases = [
      {
        adapter: ADAPTERS.openrouter,
        modelId: 'vendor/model:free',
        url: 'https://openrouter.ai/api/v1/chat/completions',
        chunks: [
          ev({ model: 'vendor/model', choices: [{ delta: { content: 'হ্যাঁ' } }] }),
          ev({
            choices: [{ delta: {}, finish_reason: 'stop' }],
            usage: { prompt_tokens: 12, completion_tokens: 3, cost: 0 },
          }),
          'data: [DONE]\n\n',
        ],
        tokens: { input: 12, output: 3 },
      },
      {
        adapter: ADAPTERS.groq,
        modelId: 'openai/gpt-oss-120b',
        url: 'https://api.groq.com/openai/v1/chat/completions',
        chunks: [
          ev({ choices: [{ delta: { content: 'হ্যাঁ' } }] }),
          ev({
            choices: [{ delta: {}, finish_reason: 'stop' }],
            x_groq: { usage: { prompt_tokens: 20, completion_tokens: 5 } },
          }),
          'data: [DONE]\n\n',
        ],
        tokens: { input: 20, output: 5 },
      },
      {
        adapter: ADAPTERS.gemini,
        modelId: 'gemini-3.8-flash',
        url: 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.8-flash:streamGenerateContent?alt=sse',
        chunks: [
          ev({
            candidates: [{ content: { parts: [{ text: 'হ্যাঁ' }] }, finishReason: 'STOP' }],
            usageMetadata: { promptTokenCount: 30, candidatesTokenCount: 7 },
          }),
        ],
        tokens: { input: 30, output: 7 },
      },
    ];
    for (const c of cases) {
      const seen: Request[] = [];
      const outcome = await callProvider(
        c.adapter,
        { modelId: c.modelId, messages: MESSAGES, maxTokens: 100 },
        {
          apiKey: 'test-key',
          fetcher: async (req) => {
            seen.push(req);
            return sse(c.chunks);
          },
        },
      );
      expect(
        seen.map((r) => r.url),
        c.adapter.id,
      ).toEqual([c.url]);
      expect(seen[0]?.redirect).toBe('manual');
      expect(outcome).toMatchObject({ kind: 'completed', text: 'হ্যাঁ', tokens: c.tokens });
    }
  });

  it('reports no usage when the provider sent none (never an estimate)', async () => {
    const outcome = await callProvider(
      ADAPTERS.openrouter,
      { modelId: 'vendor/model:free', messages: MESSAGES, maxTokens: 100 },
      {
        apiKey: 'k',
        fetcher: async () =>
          sse([ev({ choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }] }), 'data: [DONE]\n\n']),
      },
    );
    expect(outcome.kind).toBe('completed');
    expect(outcome.tokens).toBeUndefined();
    expect(outcome.cost).toBeUndefined();
    // Malformed counts are ignored rather than trusted.
    const bad = await callProvider(
      ADAPTERS.groq,
      { modelId: 'openai/gpt-oss-120b', messages: MESSAGES, maxTokens: 100 },
      {
        apiKey: 'k',
        fetcher: async () =>
          sse([
            ev({
              choices: [{ delta: { content: 'ok' }, finish_reason: 'stop' }],
              usage: { prompt_tokens: -1, completion_tokens: 2.5 },
            }),
            'data: [DONE]\n\n',
          ]),
      },
    );
    expect(bad.tokens).toBeUndefined();
  });
});

const NOW = Date.UTC(2026, 10, 8);
const DAY = 24 * 60 * 60 * 1000;
function entry(over: Partial<CatalogEntry> = {}): CatalogEntry {
  return {
    provider_id: 'anthropic',
    model_id: 'claude-sonnet-5-5',
    capabilities: { text: true, vision: true, context_tokens: 200_000, tools: false },
    prompt_price: 2_000_000,
    completion_price: 10_000_000,
    retention: {
      source_url: 'https://platform.claude.com/docs/en/manage-claude/api-and-data-retention',
      checked_at: NOW - DAY,
      classes_allowed: ['P0', 'P1', 'P2'],
      zdr: false,
      safety_retention: false,
    },
    checked_at: NOW - DAY,
    quarantined_at: null,
    ...over,
  };
}

describe('model catalog gate (fail closed)', () => {
  const paid = (dataClass: 'P0' | 'P1' | 'P2' | 'P3', e = entry()) =>
    catalogRoutable(e, { kind: 'paid', dataClass, now: NOW });

  it('lets a fresh, priced, policy-recorded model through for P0-P2', () => {
    for (const c of ['P0', 'P1', 'P2'] as const) expect(paid(c)).toEqual({ ok: true });
  });

  it('never routes secrets or quarantined models', () => {
    expect(paid('P3')).toEqual({ ok: false, reason: 'secret_class' });
    expect(paid('P0', entry({ quarantined_at: NOW - 1 }))).toEqual({ ok: false, reason: 'quarantined' });
  });

  it('refuses unknown prices and stale rows for paid use', () => {
    expect(paid('P0', entry({ prompt_price: null }))).toEqual({ ok: false, reason: 'unpriced' });
    expect(paid('P0', entry({ completion_price: null }))).toEqual({ ok: false, reason: 'unpriced' });
    expect(paid('P0', entry({ checked_at: NOW - CATALOG_MAX_AGE_MS - 1 }))).toEqual({
      ok: false,
      reason: 'stale',
    });
    expect(paid('P0', entry({ checked_at: NOW - CATALOG_MAX_AGE_MS }))).toEqual({ ok: true }); // exactly 30 days
    expect(paid('P0', entry({ checked_at: NOW + DAY }))).toEqual({ ok: false, reason: 'stale' }); // future date
  });

  it('needs a recorded, fresh policy that allows P2 before P2 data leaves', () => {
    expect(paid('P2', entry({ retention: null }))).toEqual({ ok: false, reason: 'no_retention_policy' });
    const old = entry().retention as NonNullable<CatalogEntry['retention']>;
    expect(paid('P2', entry({ retention: { ...old, checked_at: NOW - CATALOG_MAX_AGE_MS - 1 } }))).toEqual({
      ok: false,
      reason: 'stale_retention_policy',
    });
    expect(paid('P2', entry({ retention: { ...old, classes_allowed: ['P0', 'P1'] } }))).toEqual({
      ok: false,
      reason: 'class_not_allowed',
    });
    expect(paid('P1', entry({ retention: { ...old, classes_allowed: ['P0'] } }))).toEqual({
      ok: false,
      reason: 'class_not_allowed',
    });
  });

  it('a free call needs both prices known to be zero', () => {
    const free = (e: CatalogEntry) => catalogRoutable(e, { kind: 'free', dataClass: 'P1', now: NOW });
    expect(free(entry({ prompt_price: 0, completion_price: 0 }))).toEqual({ ok: true });
    expect(free(entry({ prompt_price: null, completion_price: 0 }))).toEqual({
      ok: false,
      reason: 'not_free',
    });
    expect(free(entry())).toEqual({ ok: false, reason: 'not_free' });
    // A free model with no recorded policy stays usable for P1 but never for P2.
    expect(free(entry({ prompt_price: 0, completion_price: 0, retention: null }))).toEqual({ ok: true });
    expect(
      catalogRoutable(entry({ prompt_price: 0, completion_price: 0, retention: null }), {
        kind: 'free',
        dataClass: 'P2',
        now: NOW,
      }),
    ).toEqual({ ok: false, reason: 'no_retention_policy' });
  });

  it('parses entries strictly', () => {
    expect(parseCatalogEntry(entry())).toEqual(entry());
    const bad = [
      { ...entry(), extra: 1 },
      { ...entry(), provider_id: 'grok' },
      { ...entry(), model_id: '../x' },
      { ...entry(), prompt_price: -1 },
      { ...entry(), prompt_price: 1.5 },
      { ...entry(), capabilities: { text: true } },
      { ...entry(), retention: { ...entry().retention, classes_allowed: ['P3'] } },
      { ...entry(), retention: { ...entry().retention, source_url: 'http://example.org' } },
      { ...entry(), retention: { ...entry().retention, classes_allowed: ['P1', 'P1'] } },
    ];
    for (const b of bad) expect(parseCatalogEntry(b), JSON.stringify(b).slice(0, 80)).toBeNull();
  });
});
