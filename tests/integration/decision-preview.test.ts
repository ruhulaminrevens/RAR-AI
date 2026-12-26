import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import fixtures from '../fixtures/decision-v1.json';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;
const origin = 'http://localhost:8787';
const path = 'https://rar-ai.example.workers.dev/api/v1/admin/decision-preview';

describe('owner decision metadata preview', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await seedOwner(env.DB);
    await env.DB.prepare('UPDATE owners SET access_sub = ?1').bind(OWNER_SUB).run();
  });
  async function call(input: unknown, token?: string, requestOrigin = origin) {
    const headers = new Headers({ 'content-type': 'application/json', origin: requestOrigin });
    if (token) headers.set('cf-access-jwt-assertion', token);
    const upstream = vi.fn(async () => {
      throw new Error('Unexpected provider request');
    });
    const response = await handleRequest(
      new Request(path, {
        method: 'POST',
        headers,
        body: JSON.stringify(input),
      }),
      env,
      { getKey: signer.getKey, upstream, registry: new ModelRegistry(upstream) },
    );
    expect(upstream).not.toHaveBeenCalled();
    return response;
  }
  it('rejects unauthenticated and cross-origin requests', async () => {
    expect((await call(fixtures[0]?.input)).status).toBe(401);
    expect(
      (
        await call(
          fixtures[0]?.input,
          await signer.sign({}, { subject: OWNER_SUB }),
          'https://foreign.example',
        )
      ).status,
    ).toBe(403);
  });
  it('rejects an invited member', async () => {
    await env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, ?2, 'member.fixture@example.com', 'member', 1)",
    )
      .bind('22222222-2222-4222-8222-222222222222', 'fixture-member')
      .run();
    expect(
      (await call(fixtures[0]?.input, await signer.sign({}, { subject: 'fixture-member' }))).status,
    ).toBe(403);
  });
  it('evaluates the contract without provider dispatch and rejects malformed data', async () => {
    const token = await signer.sign({}, { subject: OWNER_SUB });
    for (const item of fixtures) {
      const response = await call(item.input, token);
      expect(response.status, item.name).toBe(item.expected ? 200 : 400);
      expect(response.headers.get('cache-control')).toBe('no-store');
      if (item.expected) expect(await response.json()).toEqual({ data: item.expected });
    }
  });
});
