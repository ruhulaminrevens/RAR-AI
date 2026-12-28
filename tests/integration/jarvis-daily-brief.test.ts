import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { DHAKA_OFFSET_MS, type DailyBriefResponse } from '../../shared/jarvis/dailyBrief';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { OWNER_ID, seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const BASE_URL = 'https://rar-ai.example.workers.dev/api/v1/admin/jarvis/daily-brief';

async function call(query = '', opts: { role?: 'owner' | 'member' | 'none'; secFetchSite?: string } = {}) {
  const role = opts.role ?? 'owner';
  const headers = new Headers();
  headers.set('sec-fetch-site', opts.secFetchSite ?? 'same-origin');
  if (role !== 'none') {
    headers.set(
      'cf-access-jwt-assertion',
      await signer.sign({}, { subject: role === 'owner' ? OWNER_SUB : 'member-sub-171' }),
    );
  }
  const upstream = vi.fn(async () => {
    throw new Error('Daily brief must never invoke upstream AI');
  });
  const res = await handleRequest(new Request(`${BASE_URL}${query}`, { method: 'GET', headers }), env, {
    getKey: signer.getKey,
    upstream,
    registry: new ModelRegistry(upstream),
  });
  expect(upstream).not.toHaveBeenCalled();
  return res;
}

describe('GET /api/v1/admin/jarvis/daily-brief (T171 real D1 integration)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });

  beforeEach(async () => {
    await seedOwner(env.DB);
    await env.DB.prepare('UPDATE owners SET access_sub = ?1').bind(OWNER_SUB).run();
    await env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, 'member-sub-171', 'member171@example.com', 'member', 1)",
    )
      .bind(MEMBER_ID)
      .run();
  });

  it('builds owner-isolated Asia/Dhaka daily brief with SHA-256 dedup_key, 0 writes, and 0 AI calls', async () => {
    // 2026-12-28 08:00 Asia/Dhaka = 2026-12-28 02:00 UTC.
    const inDayMs = Date.UTC(2026, 11, 28, 2, 0, 0);
    // 2026-12-27 17:59 UTC = 2026-12-27 23:59 Asia/Dhaka (outside 2026-12-28!).
    const prevDayMs = Date.UTC(2026, 11, 28) - DHAKA_OFFSET_MS - 60_000;

    await env.DB.batch([
      // Owner conversation inside 2026-12-28 Dhaka day
      env.DB.prepare(
        `INSERT INTO conversations (id, owner_id, title, created_at, updated_at, revision)
           VALUES (?1, ?2, 'Owner Dhaka Chat', ?3, ?3, 0)`,
      ).bind(crypto.randomUUID(), OWNER_ID, inDayMs),
      // Owner conversation on previous Dhaka day (must NOT count for 2026-12-28)
      env.DB.prepare(
        `INSERT INTO conversations (id, owner_id, title, created_at, updated_at, revision)
           VALUES (?1, ?2, 'Yesterday Chat', ?3, ?3, 0)`,
      ).bind(crypto.randomUUID(), OWNER_ID, prevDayMs),
      // Member conversation on 2026-12-28 (strict owner isolation: must NOT count for owner!)
      env.DB.prepare(
        `INSERT INTO conversations (id, owner_id, title, created_at, updated_at, revision)
           VALUES (?1, ?2, 'Member Private Chat', ?3, ?3, 0)`,
      ).bind(crypto.randomUUID(), MEMBER_ID, inDayMs),
    ]);

    const res = await call('?date=2026-12-28');
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    const { data } = (await res.json()) as { data: DailyBriefResponse };

    expect(data.schema).toBe(1);
    expect(data.policy).toBe('rar-jarvis-brief-v1');
    expect(data.date).toBe('2026-12-28');
    expect(data.timezone).toBe('Asia/Dhaka');
    expect(data.bangla_date_en).toBe('13 Poush 1433');
    expect(data.auto_send).toBe(false);
    expect(data.authorization).toBe(false);
    expect(data.execution).toBe('NOT_RUN');
    expect(data.dedup_key).toMatch(/^[0-9a-f]{64}$/);
    expect(data.withheld_totals_notice).toBe(true);

    const convGroup = data.routine_completions.find((g) => g.id === 'conversations_active');
    expect(convGroup?.count).toBe(1);
    // Raw conversation titles must NEVER leak into brief markdown or JSON.
    expect(JSON.stringify(data)).not.toContain('Member Private Chat');
    expect(JSON.stringify(data)).not.toContain('Owner Dhaka Chat');

    // Second request produces identical dedup_key.
    const res2 = await call('?date=2026-12-28');
    const { data: data2 } = (await res2.json()) as { data: DailyBriefResponse };
    expect(data2.dedup_key).toBe(data.dedup_key);
  });

  it('rejects invalid dates (400), members (403), unauthenticated (401), and cross-site (403)', async () => {
    expect((await call('?date=2026-02-30')).status).toBe(400);
    expect((await call('?date=invalid')).status).toBe(400);
    expect((await call('', { role: 'member' })).status).toBe(403);
    expect((await call('', { role: 'none' })).status).toBe(401);
    expect((await call('', { secFetchSite: 'cross-site' })).status).toBe(403);
  });
});
