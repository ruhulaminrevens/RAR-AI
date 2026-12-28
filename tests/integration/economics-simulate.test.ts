import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SYNTHETIC_ECONOMICS_DEMO,
  type EconomicsSimulateResponse,
} from '../../shared/business/economicsSimulator';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const URL_PATH = 'https://rar-ai.example.workers.dev/api/v1/admin/business/economics-simulate';

async function call(body: unknown, opts: { role?: 'owner' | 'member' | 'none'; origin?: string } = {}) {
  const role = opts.role ?? 'owner';
  const headers = new Headers();
  headers.set('content-type', 'application/json');
  headers.set('origin', opts.origin ?? env.APP_ORIGIN);
  headers.set('sec-fetch-site', 'same-origin');
  if (role !== 'none') {
    headers.set(
      'cf-access-jwt-assertion',
      await signer.sign({}, { subject: role === 'owner' ? OWNER_SUB : 'member-sub-172' }),
    );
  }
  const upstream = vi.fn(async () => {
    throw new Error('Economics simulator must never invoke upstream AI');
  });
  const res = await handleRequest(
    new Request(URL_PATH, { method: 'POST', headers, body: JSON.stringify(body) }),
    env,
    {
      getKey: signer.getKey,
      upstream,
      registry: new ModelRegistry(upstream),
    },
  );
  expect(upstream).not.toHaveBeenCalled();
  return res;
}

describe('POST /api/v1/admin/business/economics-simulate (T172 real D1 integration)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });

  beforeEach(async () => {
    await seedOwner(env.DB);
    await env.DB.prepare('UPDATE owners SET access_sub = ?1').bind(OWNER_SUB).run();
    await env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, 'member-sub-172', 'member172@example.com', 'member', 1)",
    )
      .bind(MEMBER_ID)
      .run();
  });

  it('simulates synthetic unit economics with SHA-256 binding, 0 D1 mutations, and 0 AI calls', async () => {
    const before = await env.DB.prepare('SELECT COUNT(*) AS n FROM owners').first<{ n: number }>();

    const res = await call(SYNTHETIC_ECONOMICS_DEMO);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { data } = (await res.json()) as { data: EconomicsSimulateResponse };

    expect(data.schema).toBe(1);
    expect(data.policy).toBe('rar-business-economics-v1');
    expect(data.simulation_only).toBe(true);
    expect(data.posting_locked).toBe(true);
    expect(data.authorization).toBe(false);
    expect(data.execution).toBe('NOT_RUN');
    expect(data.input_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(data.base.unit_cogs_paisa).toBe(21_630);
    expect(data.scenarios).toHaveLength(3);

    const after = await env.DB.prepare('SELECT COUNT(*) AS n FROM owners').first<{ n: number }>();
    expect(after?.n).toBe(before?.n);
  });

  it('blocks P3 secrets (422 P3_BLOCKED), members (403), unauthenticated (401), and cross-origin (403)', async () => {
    expect((await call(SYNTHETIC_ECONOMICS_DEMO, { role: 'member' })).status).toBe(403);
    expect((await call(SYNTHETIC_ECONOMICS_DEMO, { role: 'none' })).status).toBe(401);
    expect((await call(SYNTHETIC_ECONOMICS_DEMO, { origin: 'https://evil.example' })).status).toBe(403);

    const fakeKey = ['sk', 'or', 'v1', 'd'.repeat(48)].join('-');
    const p3Res = await call({ ...SYNTHETIC_ECONOMICS_DEMO, product_name: `SKU ${fakeKey}` });
    expect(p3Res.status).toBe(422);
    const body = await p3Res.text();
    expect(body).toContain('P3_BLOCKED');
    expect(body).not.toContain(fakeKey);
  });
});
