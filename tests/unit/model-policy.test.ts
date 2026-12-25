import { describe, expect, it, vi } from 'vitest';
import {
  ALL_FREE_TOKEN,
  allowsAllFree,
  buildRegistry,
  FREE_ROUTER_ID,
  isFreeModelId,
  isModelAllowed,
  isZeroPricing,
  parseAllowlist,
} from '../../worker/src/services/providers/model-policy';
import {
  buildCompletionBody,
  ModelRegistry,
  OPENROUTER_API_BASE,
  type ChatMessage,
} from '../../worker/src/services/providers/openrouter';

const ZERO = { prompt: '0', completion: '0' };
const TEXT = { modality: 'text->text', input_modalities: ['text'], output_modalities: ['text'] };

function model(id: string, extra: Record<string, unknown> = {}) {
  return { id, name: `Name of ${id}`, architecture: TEXT, pricing: ZERO, ...extra };
}

const PAYLOAD = {
  data: [
    model(FREE_ROUTER_ID, {
      name: 'Free Models Router',
      architecture: {
        modality: 'text+image->text',
        input_modalities: ['text', 'image'],
        output_modalities: ['text'],
      },
    }),
    model('vendor/good:free'),
    model('vendor/priced:free', { pricing: { prompt: '0', completion: '0.000002' } }),
    model('vendor/image-out:free', {
      architecture: { input_modalities: ['text'], output_modalities: ['image'] },
    }),
    model('vendor/paid', { pricing: { prompt: '0.000001', completion: '0.000002' } }),
    model('openrouter/auto', { pricing: { prompt: '-1', completion: '-1' } }),
  ],
  total_count: 6,
  links: { next: null },
};

describe('model policy (T09)', () => {
  it('accepts only the free router and :free IDs', () => {
    expect(isFreeModelId('openrouter/free')).toBe(true);
    expect(isFreeModelId('meta-llama/llama-3.3-70b-instruct:free')).toBe(true);
    for (const bad of [
      'openrouter/auto',
      'vendor/paid',
      'Vendor/Model:free',
      'vendor/model:free ',
      'vendor/model:FREE',
      'https://evil.example/model:free',
      'vendor/model:free:extra',
      'model:free',
      `v/${'a'.repeat(200)}:free`,
    ]) {
      expect(isFreeModelId(bad), bad).toBe(false);
    }
  });

  it('parses the operator allowlist, dropping paid IDs and duplicates', () => {
    expect(parseAllowlist(' openrouter/free , vendor/paid, vendor/good:free,openrouter/free,')).toEqual([
      'openrouter/free',
      'vendor/good:free',
    ]);
    expect(parseAllowlist(undefined)).toEqual([]);
    expect(parseAllowlist('')).toEqual([]);
  });

  it('requires every present price field to be a zero string', () => {
    expect(
      isZeroPricing({ prompt: '0', completion: '0.000000', request: '0', image: '0', discount: 0 }),
    ).toBe(true);
    expect(isZeroPricing({ ...ZERO, overrides: [] })).toBe(true);
    for (const bad of [
      { prompt: '0' },
      { completion: '0' },
      { prompt: 0, completion: 0 },
      { prompt: '0.0000001', completion: '0' },
      { prompt: '-1', completion: '-1' },
      { ...ZERO, request: '0.01' },
      { ...ZERO, web_search: '0.004' },
      { ...ZERO, internal_reasoning: '0.00001' },
      { ...ZERO, future_price: '1' },
      { ...ZERO, overrides: [{ when: 'x', prompt: '1' }] },
      { ...ZERO, overrides: {} },
      { ...ZERO, discount: 'x' },
      { ...ZERO, image: null },
      null,
      [],
      'free',
    ]) {
      expect(isZeroPricing(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('intersects the allowlist with verified-free, text-capable registry entries', () => {
    const allow = parseAllowlist(
      'openrouter/free,vendor/good:free,vendor/priced:free,vendor/image-out:free,vendor/missing:free,vendor/paid,openrouter/auto',
    );
    expect(buildRegistry(PAYLOAD, allow)).toEqual([
      {
        id: 'openrouter/free',
        label: 'Free Models Router',
        provider_id: 'openrouter',
        // Listed with image input at zero price (T81).
        input_modalities: ['text', 'image'],
        free: true,
      },
      {
        id: 'vendor/good:free',
        label: 'Name of vendor/good:free',
        provider_id: 'openrouter',
        input_modalities: ['text'],
        free: true,
      },
    ]);
  });

  it('T158: `*:free` adds every live zero-priced :free model after the listed ones, never paid or the router', () => {
    expect(allowsAllFree('vendor/good:free, *:free')).toBe(true);
    expect(allowsAllFree('vendor/good:free')).toBe(false);
    expect(allowsAllFree(undefined)).toBe(false);
    // The token itself is not a model ID.
    expect(parseAllowlist(`${ALL_FREE_TOKEN},vendor/good:free`)).toEqual(['vendor/good:free']);
    const payload = {
      data: [
        ...PAYLOAD.data,
        model('aaa/first:free', { name: 'A first' }),
        model('zzz/listed:free', { name: 'Z listed' }),
        model('~vendor/alias:free'),
      ],
    };
    const ids = (buildRegistry(payload, ['zzz/listed:free'], true) ?? []).map((m) => m.id);
    expect(ids).toEqual(['zzz/listed:free', 'aaa/first:free', 'vendor/good:free']);
    // Without the token nothing unlisted is added.
    expect((buildRegistry(payload, ['zzz/listed:free']) ?? []).map((m) => m.id)).toEqual(['zzz/listed:free']);
  });

  it('T158: caps the automatic free list', () => {
    const many = Array.from({ length: 40 }, (_, i) => model(`v/m${String(i).padStart(2, '0')}:free`));
    expect(buildRegistry({ data: many }, [], true)).toHaveLength(30);
  });

  it('never treats a malformed payload as "all allowed"', () => {
    expect(buildRegistry(null, [], true)).toBeNull();
    expect(buildRegistry(null, ['openrouter/free'])).toBeNull();
    expect(buildRegistry({ data: 'x' }, ['openrouter/free'])).toBeNull();
    expect(buildRegistry({ data: [{ id: 'openrouter/free' }] }, ['openrouter/free'])).toEqual([]);
  });

  it('sanitizes labels (controls stripped, bounded, fallback to ID)', () => {
    const [entry] =
      buildRegistry({ data: [model('vendor/good:free', { name: `\u0007Bad\u0000 ${'x'.repeat(200)}` })] }, [
        'vendor/good:free',
      ]) ?? [];
    expect(entry?.label.startsWith('Bad ')).toBe(true);
    expect(Array.from(entry?.label ?? '').length).toBe(100);
    const [fallback] =
      buildRegistry({ data: [model('vendor/good:free', { name: 42 })] }, ['vendor/good:free']) ?? [];
    expect(fallback?.label).toBe('vendor/good:free');
  });

  it('allows a model only from a fresh snapshot that lists it', () => {
    const snapshot = { models: buildRegistry(PAYLOAD, ['openrouter/free']) ?? [], fetchedAt: 1_000 };
    expect(isModelAllowed(snapshot, 'openrouter/free', 1_000 + 300_000)).toBe(true);
    expect(isModelAllowed(snapshot, 'openrouter/free', 1_000 + 300_001)).toBe(false);
    expect(isModelAllowed(snapshot, 'openrouter/free', 999)).toBe(false);
    expect(isModelAllowed(snapshot, 'vendor/paid', 1_000)).toBe(false);
    expect(isModelAllowed(null, 'openrouter/free', 1_000)).toBe(false);
  });
});

describe('model registry cache (T09)', () => {
  const env = {
    OPENROUTER_API_KEY: 'test-key-not-real',
    FREE_MODEL_ALLOWLIST: 'openrouter/free,vendor/good:free',
  };

  function okFetcher() {
    return vi.fn<(req: Request) => Promise<Response>>(
      async () => new Response(JSON.stringify(PAYLOAD), { status: 200 }),
    );
  }

  it('fetches only the fixed OpenRouter URL with bearer auth', async () => {
    const fetcher = okFetcher();
    const snapshot = await new ModelRegistry(fetcher).get(env, 5_000);
    expect(snapshot.models.map((m) => m.id)).toEqual(['openrouter/free', 'vendor/good:free']);
    const req = fetcher.mock.calls[0]?.[0];
    expect(req?.url).toBe(`${OPENROUTER_API_BASE}/models?output_modalities=text`);
    expect(new URL(req?.url ?? '').origin).toBe('https://openrouter.ai');
    expect(req?.headers.get('authorization')).toBe('Bearer test-key-not-real');
  });

  it('caches for at most 5 minutes and shares one in-flight fetch', async () => {
    const fetcher = okFetcher();
    const registry = new ModelRegistry(fetcher);
    await Promise.all([registry.get(env, 0), registry.get(env, 0), registry.get(env, 0)]);
    await registry.get(env, 300_000);
    expect(fetcher).toHaveBeenCalledTimes(1);
    await registry.get(env, 300_001);
    expect(fetcher).toHaveBeenCalledTimes(2);
  });

  it('fails closed on a cold cache, an expired cache, HTTP errors, malformed or oversized bodies', async () => {
    const failing = vi.fn(async () => new Response('nope', { status: 500 }));
    await expect(new ModelRegistry(failing).get(env, 0)).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });

    let ok = true;
    const flaky = vi.fn(async () =>
      ok ? new Response(JSON.stringify(PAYLOAD)) : Promise.reject(new Error('network down')),
    );
    const registry = new ModelRegistry(flaky);
    await registry.get(env, 0);
    ok = false;
    await expect(registry.get(env, 299_999)).resolves.toBeTruthy();
    await expect(registry.get(env, 300_001)).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });

    const malformed = vi.fn(async () => new Response('{"data":'));
    await expect(new ModelRegistry(malformed).get(env, 0)).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
    });

    const huge = vi.fn(async () => new Response('x'.repeat(8 * 1024 * 1024 + 1)));
    await expect(new ModelRegistry(huge).get(env, 0)).rejects.toMatchObject({ code: 'MODEL_UNAVAILABLE' });

    const redirect = vi.fn(
      async () => new Response(null, { status: 302, headers: { location: 'https://evil.example' } }),
    );
    await expect(new ModelRegistry(redirect).get(env, 0)).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
    });
  });

  it('fails closed without calling upstream when no API key is configured', async () => {
    const fetcher = okFetcher();
    await expect(
      new ModelRegistry(fetcher).get({ FREE_MODEL_ALLOWLIST: 'openrouter/free' }, 0),
    ).rejects.toMatchObject({
      code: 'MODEL_UNAVAILABLE',
    });
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('returns no models when the allowlist holds only paid IDs', async () => {
    const snapshot = await new ModelRegistry(okFetcher()).get(
      { ...env, FREE_MODEL_ALLOWLIST: 'vendor/paid,openrouter/auto' },
      0,
    );
    expect(snapshot.models).toEqual([]);
  });
});

describe('completion request body (T09)', () => {
  it('contains only model, messages, stream and max_tokens', () => {
    const smuggled = {
      model: 'openrouter/free',
      messages: [{ role: 'user', content: 'হ্যালো', name: 'x', tool_calls: [] } as ChatMessage],
      maxTokens: 99_999,
      models: ['vendor/paid'],
      plugins: [{ id: 'web' }],
      provider: { allow_fallbacks: true },
      tools: [{}],
      transforms: ['middle-out'],
      route: 'fallback',
    };
    const body = buildCompletionBody(smuggled);
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'stream']);
    expect(body).toEqual({
      model: 'openrouter/free',
      messages: [{ role: 'user', content: 'হ্যালো' }],
      stream: true,
      max_tokens: 2048,
    });
  });
});
