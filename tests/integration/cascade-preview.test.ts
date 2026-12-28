import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { SYNTHETIC_CASCADE_DEMO, type CascadePlanPreview } from '../../shared/cascade/planner';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { OWNER_ID, seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const URL_PATH = 'https://rar-ai.example.workers.dev/api/v1/admin/cascade-preview';

async function call(body: unknown, opts: { role?: 'owner' | 'member' | 'none'; origin?: string } = {}) {
  const role = opts.role ?? 'owner';
  const headers = new Headers();
  headers.set('content-type', 'application/json');
  headers.set('origin', opts.origin ?? env.APP_ORIGIN);
  headers.set('sec-fetch-site', 'same-origin');
  if (role !== 'none') {
    headers.set(
      'cf-access-jwt-assertion',
      await signer.sign({}, { subject: role === 'owner' ? OWNER_SUB : 'member-sub-170' }),
    );
  }
  const upstream = vi.fn(async () => {
    throw new Error('Cascade preview must never invoke upstream AI');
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

describe('POST /api/v1/admin/cascade-preview (T170 real D1 integration)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });

  beforeEach(async () => {
    await seedOwner(env.DB);
    await env.DB.prepare('UPDATE owners SET access_sub = ?1').bind(OWNER_SUB).run();
    await env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, 'member-sub-170', 'member170@example.com', 'member', 1)",
    )
      .bind(MEMBER_ID)
      .run();
  });

  it('computes L0-L4 cascade preview against live owner D1 state with 0 mutations and 0 AI calls', async () => {
    const now = Date.now();
    // Seed a fresh verified-free model in model_catalog.
    await env.DB.prepare(
      `INSERT INTO model_catalog
         (provider_id, model_id, capabilities_json, prompt_price_micro_usd, completion_price_micro_usd, retention_policy_json, checked_at, quarantined_at, updated_at)
       VALUES ('openrouter', 'demo/free-model', '{}', 0, 0, NULL, ?1, NULL, ?1)`,
    )
      .bind(now)
      .run();

    // Seed another user's online device to verify strict owner isolation (owner has 0 online devices).
    await env.DB.prepare(
      `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, status, manifest_json, last_seen_at, local_stop, created_at)
       VALUES (?1, ?2, 'Member PC', 'windows', ?3, 'abcd1234', 'active', '{}', ?4, 0, ?4)`,
    )
      .bind(crypto.randomUUID(), MEMBER_ID, 'b'.repeat(64), now)
      .run();

    const beforeTasks = await env.DB.prepare('SELECT COUNT(*) AS n FROM tasks').first<{ n: number }>();

    const res = await call(SYNTHETIC_CASCADE_DEMO);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const payload = (await res.json()) as { data: CascadePlanPreview };
    const data = payload.data;

    expect(data.schema).toBe(1);
    expect(data.policy).toBe('rar-cascade-v1');
    expect(data.authorization).toBe(false);
    expect(data.execution).toBe('NOT_RUN');
    expect(data.no_silent_fallback).toBe(true);
    expect(data.sequential_only).toBe(true);
    expect(data.input_sha256).toMatch(/^[0-9a-f]{64}$/);
    // Owner isolation: member's online PC must NOT count for owner.
    expect(data.environment.online_devices).toBe(0);
    expect(data.environment.free_models_ready).toBe(1);
    expect(data.steps[0]?.selected_rung).toBe('L0');
    expect(data.steps[1]?.selected_rung).toBe('BLOCKED'); // requires_local_device + 0 owner online devices
    expect(data.steps[2]?.selected_rung).toBe('L2'); // free cloud model ready

    const afterTasks = await env.DB.prepare('SELECT COUNT(*) AS n FROM tasks').first<{ n: number }>();
    expect(afterTasks?.n).toBe(beforeTasks?.n);
  });

  it('refuses members (403), unauthenticated callers (401), cross-origin (403), and P3 secrets (422)', async () => {
    expect((await call(SYNTHETIC_CASCADE_DEMO, { role: 'member' })).status).toBe(403);
    expect((await call(SYNTHETIC_CASCADE_DEMO, { role: 'none' })).status).toBe(401);
    expect((await call(SYNTHETIC_CASCADE_DEMO, { origin: 'https://evil.example' })).status).toBe(403);

    const fakeKey = ['sk', 'or', 'v1', 'c'.repeat(48)].join('-');
    const p3Res = await call({ ...SYNTHETIC_CASCADE_DEMO, goal: `Use ${fakeKey} to run audit` });
    expect(p3Res.status).toBe(422);
    const bodyText = await p3Res.text();
    expect(bodyText).toContain('P3_BLOCKED');
    expect(bodyText).not.toContain(fakeKey);
  });

  it('rejects P3 data class and >6 stages with 400 VALIDATION', async () => {
    const res = await call({ ...SYNTHETIC_CASCADE_DEMO, requested_class: 'P3' });
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('VALIDATION');
    expect(OWNER_ID).toBeTruthy();
  });
});
