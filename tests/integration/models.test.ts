import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER_ID = '99999999-9999-4999-8999-999999999999';
let signer: TestSigner;

const PAYLOAD = {
  data: [
    {
      id: 'openrouter/free',
      name: 'Free Models Router',
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      pricing: { prompt: '0', completion: '0' },
    },
    {
      id: 'vendor/paid',
      name: 'Paid',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0.001', completion: '0.002' },
    },
  ],
};

async function getModels(registry: ModelRegistry, token: string | null, testEnv: typeof env = env) {
  const headers = new Headers();
  if (token) headers.set('cf-access-jwt-assertion', token);
  const res = await handleRequest(
    new Request('https://rar-ai.example.workers.dev/api/v1/models', { headers }),
    testEnv,
    {
      getKey: signer.getKey,
      registry,
    },
  );
  return { status: res.status, body: (await res.json()) as Record<string, unknown> };
}

describe('GET /api/v1/models (T09)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await resetDb(env.DB);
    await env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)")
      .bind(OWNER_ID, OWNER_SUB)
      .run();
  });

  it('returns only the verified-free subset with checked_at (mock upstream, no real key)', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(PAYLOAD)));
    const testEnv = {
      ...env,
      OPENROUTER_API_KEY: 'mock-key',
      FREE_MODEL_ALLOWLIST: 'openrouter/free,vendor/paid',
    };
    const res = await getModels(new ModelRegistry(fetcher), await signer.sign({}), testEnv);
    expect(res.status).toBe(200);
    const data = res.body.data as { models: { id: string }[]; checked_at: number };
    expect(data.models).toEqual([
      {
        id: 'openrouter/free',
        label: 'Free Models Router',
        provider_id: 'openrouter',
        // The registry lists image input at zero price, so the router is image-capable (T81).
        input_modalities: ['text', 'image'],
        free: true,
        // T32: the free router is never Agent-eligible.
        modes: ['chat'],
      },
    ]);
    expect(typeof data.checked_at).toBe('number');
  });

  it('fails closed with 503 MODEL_UNAVAILABLE when the registry is unreachable', async () => {
    const fetcher = vi.fn(async () => Promise.reject(new Error('down')));
    const testEnv = { ...env, OPENROUTER_API_KEY: 'mock-key' };
    const res = await getModels(new ModelRegistry(fetcher), await signer.sign({}), testEnv);
    expect(res.status).toBe(503);
    expect((res.body.error as { code: string }).code).toBe('MODEL_UNAVAILABLE');
  });

  it('fails closed without a configured key and never calls upstream', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(PAYLOAD)));
    const res = await getModels(new ModelRegistry(fetcher), await signer.sign({}));
    expect(res.status).toBe(503);
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('authenticates before touching the registry', async () => {
    const fetcher = vi.fn(async () => new Response(JSON.stringify(PAYLOAD)));
    const res = await getModels(new ModelRegistry(fetcher), null, { ...env, OPENROUTER_API_KEY: 'mock-key' });
    expect(res.status).toBe(401);
    expect(fetcher).not.toHaveBeenCalled();
  });
});
