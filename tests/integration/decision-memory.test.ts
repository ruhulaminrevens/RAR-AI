import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { OWNER_ID, seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';
import {
  MAX_DECISIONS,
  prepareDecision,
  type DecisionDraft,
  type DecisionRecord,
  type DecisionList,
} from '../../shared/decision/workspace';
import { saveDecision } from '../../worker/src/repositories/decisionMemory';

let signer: TestSigner;
const member = '22222222-2222-4222-8222-222222222222';
const path = 'https://rar-ai.example.workers.dev/api/v1/admin/decision-memory';
const draft: DecisionDraft = {
  question: 'Which documentation task?',
  domain: 'planning',
  options: [
    { id: 1, label: 'Write guide', benefit: 90, effort: 20, evidence: 85, risk: 'low', reversible: true },
    { id: 2, label: 'Format guide', benefit: 60, effort: 30, evidence: 80, risk: 'low', reversible: true },
  ],
};
async function call(
  method: string,
  suffix = '',
  body?: unknown,
  role: 'owner' | 'member' | 'none' = 'owner',
  origin = 'http://localhost:8787',
) {
  const headers = new Headers({ 'content-type': 'application/json', origin });
  if (role !== 'none')
    headers.set(
      'cf-access-jwt-assertion',
      await signer.sign({}, { subject: role === 'owner' ? OWNER_SUB : 'fixture-member' }),
    );
  const upstream = vi.fn(async () => {
    throw new Error('Unexpected provider request');
  });
  const res = await handleRequest(
    new Request(path + suffix, {
      method,
      headers,
      ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
    }),
    env,
    { getKey: signer.getKey, upstream, registry: new ModelRegistry(upstream) },
  );
  expect(upstream).not.toHaveBeenCalled();
  expect(res.headers.get('cache-control')).toBe('no-store');
  return res;
}
async function data<T>(r: Response) {
  return ((await r.json()) as { data: T }).data;
}
describe('Decision Memory: authenticated private snapshots and feedback', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await seedOwner(env.DB);
    await env.DB.prepare('UPDATE owners SET access_sub=?1').bind(OWNER_SUB).run();
    await env.DB.prepare(
      "INSERT INTO owners(id,access_sub,email,role,created_at) VALUES(?1,'fixture-member','member.fixture@example.com','member',1)",
    )
      .bind(member)
      .run();
  });
  it('requires owner session and same-origin, and isolates every record', async () => {
    const id = crypto.randomUUID();
    expect((await call('GET', '', undefined, 'none')).status).toBe(401);
    expect((await call('GET', '', undefined, 'member')).status).toBe(403);
    expect((await call('POST', '', { id, draft }, 'owner', 'https://foreign.example')).status).toBe(403);
    const parsed = prepareDecision(draft);
    if (!parsed.ok) throw new Error('fixture');
    await saveDecision(env.DB, member, id, parsed.draft, parsed.result, 1);
    expect((await data<DecisionList>(await call('GET'))).items).toEqual([]);
    expect(
      (await call('PATCH', '/' + id, { outcome: 'helpful', feedback: '', expected_revision: 0 })).status,
    ).toBe(404);
    expect((await call('DELETE', '/' + id, { expected_revision: 0 })).status).toBe(404);
    expect((await call('POST', '', { id, draft })).status).toBe(409);
    expect((await call('POST', '', { id: crypto.randomUUID(), draft }, 'member')).status).toBe(403);
  });
  it('saves computed snapshots, confirms idempotent replay, and rejects client authorization/results', async () => {
    const id = crypto.randomUUID(),
      payload = { id, draft };
    const added = await call('POST', '', payload);
    expect(added.status).toBe(201);
    const item = await data<DecisionRecord>(added);
    expect(item.result).toMatchObject({ selected: 1, authorization: false, execution: 'NOT_RUN' });
    expect(item.outcome).toBe('pending');
    const retry = await call('POST', '', payload);
    expect(retry.status).toBe(200);
    expect(await data(retry)).toEqual(item);
    expect((await call('POST', '', { id, draft: { ...draft, question: 'Other task?' } })).status).toBe(409);
    expect(
      (await call('POST', '', { id: crypto.randomUUID(), draft, result: { authorization: true } })).status,
    ).toBe(400);
    const listed = await data<DecisionList>(await call('GET'));
    expect(listed.items).toEqual([item]);
  });
  it('retains high-risk review, rejects secrets and does not spend quota', async () => {
    const bad = await call('POST', '', {
      id: crypto.randomUUID(),
      draft: { ...draft, question: 'password: Synthetic123!' },
    });
    expect(bad.status).toBe(422);
    const saved = await call('POST', '', { id: crypto.randomUUID(), draft: { ...draft, domain: 'finance' } });
    expect(saved.status).toBe(201);
    const record = await data<DecisionRecord>(saved);
    expect(record.result).toMatchObject({ status: 'REVIEW_REQUIRED', selected: null, authorization: false });
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM turns').first<{ n: number }>())?.n).toBe(0);
    expect((await env.DB.prepare('SELECT COUNT(*) AS n FROM usage_buckets').first<{ n: number }>())?.n).toBe(
      0,
    );
    expect((await data<DecisionList>(await call('GET'))).items.length).toBe(1);
  });
  it('stores owner feedback with CAS and deletes only the reviewed revision', async () => {
    const id = crypto.randomUUID();
    await call('POST', '', { id, draft });
    const change = { outcome: 'helpful', feedback: 'Draft reviewed.', expected_revision: 0 };
    const saved = await call('PATCH', '/' + id, change);
    expect(saved.status).toBe(200);
    const updated = await data<DecisionRecord>(saved);
    expect(updated).toMatchObject({
      outcome: 'helpful',
      feedback: 'Draft reviewed.',
      revision: 1,
      draft,
      result: { selected: 1, authorization: false },
    });
    expect((await call('PATCH', '/' + id, change)).status).toBe(409);
    expect(
      (
        await call('PATCH', '/' + id, {
          ...change,
          expected_revision: 1,
          feedback: 'password: Synthetic123!',
        })
      ).status,
    ).toBe(422);
    expect((await call('DELETE', '/' + id, { expected_revision: 0 })).status).toBe(409);
    expect((await call('DELETE', '/' + id, { expected_revision: 1 })).status).toBe(200);
    expect((await data<DecisionList>(await call('GET'))).items).toEqual([]);
  });
  it('enforces the record cap under concurrent writes', async () => {
    const parsed = prepareDecision(draft);
    if (!parsed.ok) throw new Error('fixture');
    const stmts = Array.from({ length: MAX_DECISIONS - 1 }, () =>
      env.DB.prepare(
        'INSERT INTO decision_memory(id,owner_id,draft_json,result_json,created_at,updated_at) VALUES(?1,?2,?3,?4,1,1)',
      ).bind(crypto.randomUUID(), OWNER_ID, JSON.stringify(parsed.draft), JSON.stringify(parsed.result)),
    );
    await env.DB.batch(stmts);
    const results = await Promise.all([
      call('POST', '', { id: crypto.randomUUID(), draft }),
      call('POST', '', { id: crypto.randomUUID(), draft }),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await data<DecisionList>(await call('GET'))).items.length).toBe(MAX_DECISIONS);
  });
});
