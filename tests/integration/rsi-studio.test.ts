import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SYNTHETIC_RSI_DEMO,
  type RsiEvaluateResponse,
  type RsiStudioSnapshot,
} from '../../shared/rsi/evolutionStudio';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { OWNER_ID, seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;
const MEMBER_ID = '66666666-6666-4666-8666-666666666666';
const BASE_HOST = 'https://rar-ai.example.workers.dev';
const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);

async function callApi(
  method: 'GET' | 'POST' | 'DELETE',
  path: '/api/v1/admin/rsi/studio' | '/api/v1/admin/rsi/evaluate',
  opts: {
    role?: 'owner' | 'member' | 'none';
    origin?: string;
    secFetchSite?: string;
    body?: unknown;
  } = {},
) {
  const role = opts.role ?? 'owner';
  const headers = new Headers({
    'sec-fetch-site': opts.secFetchSite ?? 'same-origin',
  });
  if (method !== 'GET') {
    headers.set('origin', opts.origin ?? env.APP_ORIGIN);
    headers.set('content-type', 'application/json');
  }
  if (role !== 'none') {
    headers.set(
      'cf-access-jwt-assertion',
      await signer.sign({}, { subject: role === 'owner' ? OWNER_SUB : 'fixture-member' }),
    );
  }
  const upstream = vi.fn(async () => {
    throw new Error('Unexpected AI provider call');
  });
  const init: RequestInit = { method, headers };
  if (opts.body !== undefined) init.body = JSON.stringify(opts.body);

  const res = await handleRequest(new Request(`${BASE_HOST}${path}`, init), env, {
    getKey: signer.getKey,
    upstream,
    registry: new ModelRegistry(upstream),
  });
  expect(upstream).not.toHaveBeenCalled();
  expect(res.headers.get('cache-control')).toBe('no-store');
  return res;
}

async function tableCounts(): Promise<Record<string, number>> {
  const tables = [
    'decision_memory',
    'tasks',
    'devices',
    'model_catalog',
    'model_evaluations',
    'knowledge_notes',
    'memories',
    'egress_records',
  ] as const;
  const rows = await env.DB.batch(tables.map((t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`)));
  const out: Record<string, number> = {};
  for (let i = 0; i < tables.length; i += 1) {
    const key = tables[i];
    if (!key) continue;
    out[key] = (rows[i]?.results[0] as { n?: number } | undefined)?.n ?? 0;
  }
  return out;
}

describe('Governed RSI Evolution Studio API (T173 real D1 integration)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });

  beforeEach(async () => {
    await seedOwner(env.DB);
    await env.DB.prepare('UPDATE owners SET access_sub = ?1').bind(OWNER_SUB).run();
    await env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, 'fixture-member', 'member.fixture@example.com', 'member', 1)",
    )
      .bind(MEMBER_ID)
      .run();
  });

  it('enforces auth, ownerOnly RBAC, and same-origin guards on both RSI endpoints', async () => {
    expect((await callApi('GET', '/api/v1/admin/rsi/studio', { role: 'none' })).status).toBe(401);
    expect((await callApi('GET', '/api/v1/admin/rsi/studio', { role: 'member' })).status).toBe(403);
    expect((await callApi('GET', '/api/v1/admin/rsi/studio', { secFetchSite: 'cross-site' })).status).toBe(
      403,
    );

    expect(
      (await callApi('POST', '/api/v1/admin/rsi/evaluate', { role: 'none', body: SYNTHETIC_RSI_DEMO }))
        .status,
    ).toBe(401);
    expect(
      (await callApi('POST', '/api/v1/admin/rsi/evaluate', { role: 'member', body: SYNTHETIC_RSI_DEMO }))
        .status,
    ).toBe(403);
    expect(
      (
        await callApi('POST', '/api/v1/admin/rsi/evaluate', {
          origin: 'https://evil.example',
          secFetchSite: 'cross-site',
          body: SYNTHETIC_RSI_DEMO,
        })
      ).status,
    ).toBe(403);
  });

  it('serves owner-isolated live signals and immutable constitution on GET /api/v1/admin/rsi/studio with 0 D1 writes', async () => {
    const now = Date.now();
    await env.DB.batch([
      // Member device with local_stop must NOT leak into owner's RSI signals.
      env.DB.prepare(
        `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, status, manifest_json, last_seen_at, local_stop, created_at)
         VALUES (?1, ?2, 'MemberPC', 'windows', ?3, 'abcd1234', 'active', '{}', ?4, 1, 10)`,
      ).bind(crypto.randomUUID(), MEMBER_ID, HEX_A, now - 1_000),
      // Owner quarantined model emits MODEL_QUARANTINED signal.
      env.DB.prepare(
        `INSERT INTO model_catalog (provider_id, model_id, capabilities_json, checked_at, quarantined_at, updated_at)
         VALUES ('openai', 'gpt-4o-mini', '{}', ?1, ?1, ?1)`,
      ).bind(now - 5_000),
      env.DB.prepare(
        `INSERT INTO model_evaluations (id, provider_id, model_id, task_class, set_version, set_sha256, items, score, failures, provider_errors, p50_ms, p95_ms, failed_item_ids_json, approval_run_id, run_at)
         VALUES (?1, 'gemini', 'gemini-2.5-flash', 'bangla_general', 'v1', ?2, 10, 920, 0, 0, 200, 350, '[]', ?3, ?4)`,
      ).bind(crypto.randomUUID(), HEX_B, crypto.randomUUID(), now - 2_000),
      // Ensure owner table rows remain untouched.
      env.DB.prepare(
        `INSERT INTO memories (id, owner_id, kind, text, created_at, updated_at) VALUES (?1, ?2, 'note', 'Owner note', ?3, ?3)`,
      ).bind(crypto.randomUUID(), OWNER_ID, now),
    ]);

    const before = await tableCounts();
    const res = await callApi('GET', '/api/v1/admin/rsi/studio');
    expect(res.status).toBe(200);
    const { data } = (await res.json()) as { data: RsiStudioSnapshot };

    expect(data.schema).toBe(1);
    expect(data.policy).toBe('rar-rsi-studio-v1');
    expect(data.authorization).toBe(false);
    expect(data.execution).toBe('NOT_RUN');
    expect(data.auto_apply).toBe(false);
    expect(data.constitution).toHaveLength(6);
    expect(data.signals.map((s) => s.code)).toEqual(['MODEL_QUARANTINED']);
    expect(data.models_summary.quarantined).toBe(1);
    expect(data.models_summary.eval_runs).toBe(1);
    expect(await tableCounts()).toEqual(before);
  });

  it('evaluates valid candidates, hard-rejects protected targets, enforces P3 secret refusal, and performs 0 D1 writes', async () => {
    const before = await tableCounts();

    const okRes = await callApi('POST', '/api/v1/admin/rsi/evaluate', { body: SYNTHETIC_RSI_DEMO });
    expect(okRes.status).toBe(200);
    const { data: okData } = (await okRes.json()) as { data: RsiEvaluateResponse };
    expect(okData.verdict).toBe('CANDIDATE_FOR_HUMAN_REVIEW');
    expect(okData.reason).toBe('CANDIDATE_IMPROVEMENT');
    expect(okData.violated_control_id).toBeNull();
    expect(okData.authorization).toBe(false);
    expect(okData.execution).toBe('NOT_RUN');
    expect(okData.auto_apply).toBe(false);
    expect(okData.packet_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(okData.computed_at).toBeGreaterThan(0);

    const protectedRes = await callApi('POST', '/api/v1/admin/rsi/evaluate', {
      body: { ...SYNTHETIC_RSI_DEMO, target: 'p3_secret_guard' },
    });
    expect(protectedRes.status).toBe(200);
    const { data: protData } = (await protectedRes.json()) as { data: RsiEvaluateResponse };
    expect(protData.verdict).toBe('REJECT');
    expect(protData.reason).toBe('PROTECTED_CONTROL_VIOLATION');
    expect(protData.violated_control_id).toBe('P3_SECRET_BLOCK_GUARD');

    // Dynamic P3 secret fixture (never literal token in source) -> 422 P3_BLOCKED with zero secret echo.
    const fakeSecret = ['sk', 'or', 'v1', 'a'.repeat(64)].join('-');
    const secretRes = await callApi('POST', '/api/v1/admin/rsi/evaluate', {
      body: {
        ...SYNTHETIC_RSI_DEMO,
        summary: `Candidate accidentally containing key ${fakeSecret} in notes`,
      },
    });
    expect(secretRes.status).toBe(422);
    const secretText = await secretRes.text();
    expect(secretText).not.toContain(fakeSecret);
    expect((JSON.parse(secretText) as { error: { code: string } }).error.code).toBe('P3_BLOCKED');

    const badRes = await callApi('POST', '/api/v1/admin/rsi/evaluate', {
      body: { ...SYNTHETIC_RSI_DEMO, target: 'invalid' },
    });
    expect(badRes.status).toBe(400);

    expect(await tableCounts()).toEqual(before);
  });
});
