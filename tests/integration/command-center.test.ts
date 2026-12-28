import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CommandCenterSummary } from '../../shared/commandCenter/summary';
import { prepareDecision, type DecisionDraft } from '../../shared/decision/workspace';
import { handleRequest } from '../../worker/src/index';
import { saveDecision } from '../../worker/src/repositories/decisionMemory';
import { utcMonthStart } from '../../worker/src/services/childAi';
import { CATALOG_MAX_AGE_MS } from '../../worker/src/services/providers/catalogPolicy';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { utcDayStart } from '../../worker/src/services/quota';
import { OWNER_ID, seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const URL_PATH = 'https://rar-ai.example.workers.dev/api/v1/admin/command-center';
const HEX_A = 'a'.repeat(64);
const HEX_B = 'b'.repeat(64);
const HEX_C = 'c'.repeat(64);
const HEX_D = 'd'.repeat(64);

const safeDraft: DecisionDraft = {
  question: 'Which backup schedule should be documented?',
  domain: 'planning',
  options: [
    { id: 1, label: 'Nightly', benefit: 90, effort: 20, evidence: 90, risk: 'low', reversible: true },
    { id: 2, label: 'Weekly', benefit: 60, effort: 15, evidence: 80, risk: 'low', reversible: true },
  ],
};

const riskyDraft: DecisionDraft = {
  question: 'Should we alter production firewall rules directly?',
  domain: 'security',
  options: [
    { id: 1, label: 'Edit directly', benefit: 70, effort: 20, evidence: 70, risk: 'high', reversible: false },
    { id: 2, label: 'Stage change', benefit: 80, effort: 40, evidence: 85, risk: 'low', reversible: true },
  ],
};

async function call(
  method = 'GET',
  opts: {
    role?: 'owner' | 'member' | 'none';
    secFetchSite?: string;
  } = {},
) {
  const role = opts.role ?? 'owner';
  const headers = new Headers();
  if (opts.secFetchSite) {
    headers.set('sec-fetch-site', opts.secFetchSite);
  } else {
    headers.set('sec-fetch-site', 'same-origin');
  }
  if (role !== 'none') {
    headers.set(
      'cf-access-jwt-assertion',
      await signer.sign({}, { subject: role === 'owner' ? OWNER_SUB : 'fixture-member' }),
    );
  }
  const upstream = vi.fn(async () => {
    throw new Error('Unexpected provider request');
  });
  const res = await handleRequest(new Request(URL_PATH, { method, headers }), env, {
    getKey: signer.getKey,
    upstream,
    registry: new ModelRegistry(upstream),
  });
  expect(upstream).not.toHaveBeenCalled();
  expect(res.headers.get('cache-control')).toBe('no-store');
  return res;
}

async function countTables(): Promise<Record<string, number>> {
  const tables = [
    'decision_memory',
    'tasks',
    'task_steps',
    'approvals',
    'devices',
    'children',
    'child_usage',
    'child_spend',
    'knowledge_notes',
    'memories',
    'model_catalog',
    'model_evaluations',
    'turns',
    'egress_records',
  ] as const;
  const results = await env.DB.batch(tables.map((t) => env.DB.prepare(`SELECT COUNT(*) AS n FROM ${t}`)));
  const counts: Record<string, number> = {};
  for (let i = 0; i < tables.length; i += 1) {
    const key = tables[i];
    if (!key) continue;
    const row = results[i]?.results[0] as { n?: number } | undefined;
    counts[key] = row?.n ?? 0;
  }
  return counts;
}

describe('GET /api/v1/admin/command-center (T168 real D1 integration)', () => {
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

  it('enforces auth, ownerOnly RBAC, same-origin guard, and read-only method routing', async () => {
    expect((await call('GET', { role: 'none' })).status).toBe(401);
    const memberRes = await call('GET', { role: 'member' });
    expect(memberRes.status).toBe(403);
    expect(((await memberRes.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

    const crossSiteRes = await call('GET', { role: 'owner', secFetchSite: 'cross-site' });
    expect(crossSiteRes.status).toBe(403);
    expect(((await crossSiteRes.json()) as { error: { code: string } }).error.code).toBe('FORBIDDEN');

    expect((await call('POST')).status).toBe(404);
    expect((await call('DELETE')).status).toBe(404);
  });

  it('returns honest baseline telemetry on empty D1 with immutable safety boundary and 0 mutations', async () => {
    const before = await countTables();
    const beforeMs = Date.now();
    const res = await call('GET');
    const afterMs = Date.now();
    expect(res.status).toBe(200);
    const body = (await res.json()) as { data: CommandCenterSummary };
    const summary = body.data;

    expect(summary.schema).toBe(1);
    expect(summary.policy).toBe('rar-command-center-v1');
    expect(summary.generated_at).toBeGreaterThanOrEqual(beforeMs);
    expect(summary.generated_at).toBeLessThanOrEqual(afterMs);
    expect(summary.safety_boundary).toEqual({
      authorization: false,
      execution: 'NOT_RUN',
      zero_ai_calls: true,
      read_only: true,
      p3_egress_blocked: true,
      owner_only: true,
      max_sequential_roles: 4,
      auto_policy_mutation: false,
      auto_deploy: false,
    });
    expect(summary.signals).toEqual([]);
    expect(summary.telemetry.decisions.total).toBe(0);
    expect(summary.telemetry.tasks.total).toBe(0);
    expect(summary.telemetry.devices.total).toBe(0);
    expect(summary.telemetry.children.total).toBe(4);
    expect(summary.telemetry.children.enabled).toBe(0);
    expect(summary.telemetry.knowledge.total).toBe(0);
    expect(summary.telemetry.memories.has_profile).toBe(false);
    expect(summary.telemetry.models.catalog_total).toBe(0);
    expect(summary.telemetry.models.eval_runs).toBe(0);

    const statusMap = Object.fromEntries(summary.workspaces.map((w) => [w.id, w.status]));
    expect(statusMap).toEqual({
      decisions: 'idle',
      agent: 'not_configured',
      children: 'idle',
      memory_knowledge: 'idle',
      model_governance: 'not_configured',
    });

    expect(await countTables()).toEqual(before);
  });

  it('strictly isolates all per-user tables so member rows never leak into owner telemetry', async () => {
    const parsedRisky = prepareDecision(riskyDraft);
    if (!parsedRisky.ok) throw new Error('fixture');
    const memberDecisionId = crypto.randomUUID();
    await saveDecision(env.DB, MEMBER_ID, memberDecisionId, parsedRisky.draft, parsedRisky.result, 100);
    await env.DB.prepare(
      "UPDATE decision_memory SET outcome = 'not_helpful', feedback = 'MEMBER_SECRET_FEEDBACK' WHERE id = ?1",
    )
      .bind(memberDecisionId)
      .run();

    const now = Date.now();
    const memberDeviceId = crypto.randomUUID();
    const memberTaskId = crypto.randomUUID();
    const memberStepId = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, status, manifest_json, last_seen_at, local_stop, pending_manifest_json, created_at)
         VALUES (?1, ?2, 'MemberPC', 'windows', ?3, 'abcd1234', 'active', '{}', ?4, 1, '{"v":2}', 10)`,
      ).bind(memberDeviceId, MEMBER_ID, HEX_A, now - 1_000),
      env.DB.prepare(
        `INSERT INTO tasks (id, owner_id, device_id, request_id, request_hash, command, workspace_id, provider_id, model_id, scope_json, title, status, phase, plan_revision, policy_revision, fence, lease_expires_at, reconciliation_required, created_at, updated_at, started_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'member command', 'ws-1', 'openrouter', 'm-1', '{}', 'Member Task', 'running', 'executing', 1, 0, 1, ?6, 1, 10, 20, 15)`,
      ).bind(memberTaskId, MEMBER_ID, memberDeviceId, crypto.randomUUID(), HEX_B, now + 60_000),
      env.DB.prepare(
        `INSERT INTO task_steps (id, task_id, plan_revision, ordinal, tool_id, args_json, action_hash, checks_json, status, created_at, updated_at)
         VALUES (?1, ?2, 1, 1, 'files.list', '{}', ?3, '[]', 'proposed', 10, 20)`,
      ).bind(memberStepId, memberTaskId, HEX_C),
      env.DB.prepare(
        `INSERT INTO knowledge_notes (id, owner_id, title, body, updated_at, shared)
         VALUES (?1, ?2, 'Member Private Note', 'MEMBER_PRIVATE_CONTENT', 50, 1)`,
      ).bind(crypto.randomUUID(), MEMBER_ID),
      env.DB.prepare(
        `INSERT INTO memories (id, owner_id, kind, text, created_at, updated_at)
         VALUES (?1, ?2, 'profile', 'MEMBER_PROFILE_PRIVATE', 50, 50)`,
      ).bind(crypto.randomUUID(), MEMBER_ID),
    ]);

    const res = await call('GET');
    expect(res.status).toBe(200);
    const rawText = await res.text();
    expect(rawText).not.toContain('MEMBER_SECRET_FEEDBACK');
    expect(rawText).not.toContain('MEMBER_PRIVATE_CONTENT');
    expect(rawText).not.toContain('MEMBER_PROFILE_PRIVATE');
    expect(rawText).not.toContain(HEX_A);

    const { data: summary } = JSON.parse(rawText) as { data: CommandCenterSummary };
    expect(summary.telemetry.decisions.total).toBe(0);
    expect(summary.telemetry.tasks.total).toBe(0);
    expect(summary.telemetry.tasks.waiting_approvals).toBe(0);
    expect(summary.telemetry.devices.total).toBe(0);
    expect(summary.telemetry.knowledge.total).toBe(0);
    expect(summary.telemetry.memories.has_profile).toBe(false);
    expect(summary.telemetry.memories.note_count).toBe(0);
    expect(summary.signals).toEqual([]);
  });

  it('aggregates all 8 tables accurately, excludes approved/rejected steps from waiting_approvals, and emits sorted L0 signals with 0 D1 writes', async () => {
    // 1. Decisions: 2 risky (REVIEW_REQUIRED, one not_helpful) + 1 safe (helpful)
    const pRisky = prepareDecision(riskyDraft);
    const pSafe = prepareDecision(safeDraft);
    if (!pRisky.ok || !pSafe.ok) throw new Error('fixture');
    const dec1 = crypto.randomUUID();
    const dec2 = crypto.randomUUID();
    const dec3 = crypto.randomUUID();
    await saveDecision(env.DB, OWNER_ID, dec1, pRisky.draft, pRisky.result, 100);
    await saveDecision(env.DB, OWNER_ID, dec2, pRisky.draft, pRisky.result, 200);
    await saveDecision(env.DB, OWNER_ID, dec3, pSafe.draft, pSafe.result, 300);
    await env.DB.batch([
      env.DB.prepare("UPDATE decision_memory SET outcome = 'not_helpful' WHERE id = ?1").bind(dec1),
      env.DB.prepare("UPDATE decision_memory SET outcome = 'helpful' WHERE id = ?1").bind(dec3),
    ]);

    // 2. Devices: 1 active online with local_stop + pending_manifest, 1 revoked with local_stop (must NOT count!)
    const activeDevId = crypto.randomUUID();
    const revokedDevId = crypto.randomUUID();
    // 3. Tasks + task_steps + approvals:
    //    - step1: proposed, NO approval -> counts as waiting_approval (1)
    //    - step2: proposed, unexpired unconsumed approved -> NOT waiting
    //    - step3: proposed, rejected -> NOT waiting
    const now = Date.now();
    const taskId = crypto.randomUUID();
    const step1 = crypto.randomUUID();
    const step2 = crypto.randomUUID();
    const step3 = crypto.randomUUID();
    const dayStart = utcDayStart(now);
    const monthStart = utcMonthStart(now);

    await env.DB.batch([
      env.DB.prepare(
        `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, status, manifest_json, last_seen_at, local_stop, pending_manifest_json, created_at)
         VALUES (?1, ?2, 'OwnerPC', 'windows', ?3, '12345678', 'active', '{}', ?4, 1, '{"tools":[]}', 100)`,
      ).bind(activeDevId, OWNER_ID, HEX_A, now - 10_000),
      env.DB.prepare(
        `INSERT INTO devices (id, owner_id, name, platform, credential_hash, credential_prefix, status, manifest_json, last_seen_at, local_stop, pending_manifest_json, created_at, revoked_at)
         VALUES (?1, ?2, 'OldPC', 'windows', ?3, '87654321', 'revoked', '{}', ?4, 1, '{"tools":[]}', 100, 200)`,
      ).bind(revokedDevId, OWNER_ID, HEX_B, now - 10_000),
      env.DB.prepare(
        `INSERT INTO tasks (id, owner_id, device_id, request_id, request_hash, command, workspace_id, provider_id, model_id, scope_json, title, status, phase, plan_revision, policy_revision, fence, lease_expires_at, reconciliation_required, created_at, updated_at, started_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 'check files', 'ws-1', 'openrouter', 'm-1', '{}', 'Audit Files', 'running', 'executing', 1, 0, 1, ?6, 1, 100, 200, 150)`,
      ).bind(taskId, OWNER_ID, activeDevId, crypto.randomUUID(), HEX_C, now + 30_000),
      env.DB.prepare(
        `INSERT INTO task_steps (id, task_id, plan_revision, ordinal, tool_id, args_json, action_hash, checks_json, status, created_at, updated_at)
         VALUES (?1, ?2, 1, 1, 'files.list', '{}', ?3, '[]', 'proposed', 100, 100)`,
      ).bind(step1, taskId, HEX_A),
      env.DB.prepare(
        `INSERT INTO task_steps (id, task_id, plan_revision, ordinal, tool_id, args_json, action_hash, checks_json, status, created_at, updated_at)
         VALUES (?1, ?2, 1, 2, 'files.read_text', '{}', ?3, '[]', 'proposed', 100, 100)`,
      ).bind(step2, taskId, HEX_B),
      env.DB.prepare(
        `INSERT INTO task_steps (id, task_id, plan_revision, ordinal, tool_id, args_json, action_hash, checks_json, status, created_at, updated_at)
         VALUES (?1, ?2, 1, 3, 'files.write_new', '{}', ?3, '[]', 'proposed', 100, 100)`,
      ).bind(step3, taskId, HEX_C),
      env.DB.prepare(
        `INSERT INTO approvals (id, task_id, step_id, device_id, action_hash, plan_revision, policy_revision, decision, created_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, 'approved', ?6, ?7)`,
      ).bind(crypto.randomUUID(), taskId, step2, activeDevId, HEX_B, now - 1_000, now + 300_000),
      env.DB.prepare(
        `INSERT INTO approvals (id, task_id, step_id, device_id, action_hash, plan_revision, policy_revision, decision, created_at, expires_at)
         VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, 'rejected', ?6, ?7)`,
      ).bind(crypto.randomUUID(), taskId, step3, activeDevId, HEX_C, now - 1_000, now + 300_000),
      // 4. Children + usage + monthly spend
      env.DB.prepare(
        `INSERT INTO children (id, enabled, daily_limit, revision, updated_at) VALUES ('finance', 1, 30, 1, ?1)`,
      ).bind(now),
      env.DB.prepare(`INSERT INTO child_usage (child_id, day, attempts) VALUES ('finance', ?1, 7)`).bind(
        dayStart,
      ),
      env.DB.prepare(
        `INSERT INTO child_spend (month, reserved_micro_usd, updated_at) VALUES (?1, 12500, ?2)`,
      ).bind(monthStart, now),
      // 5. Knowledge notes
      env.DB.prepare(
        `INSERT INTO knowledge_notes (id, owner_id, title, body, updated_at, shared) VALUES (?1, ?2, 'Policy', 'Owner body', ?3, 1)`,
      ).bind(crypto.randomUUID(), OWNER_ID, now),
      // 6. Memories
      env.DB.prepare(
        `INSERT INTO memories (id, owner_id, kind, text, created_at, updated_at) VALUES (?1, ?2, 'profile', 'Owner profile', ?3, ?3)`,
      ).bind(crypto.randomUUID(), OWNER_ID, now),
      env.DB.prepare(
        `INSERT INTO memories (id, owner_id, kind, text, created_at, updated_at) VALUES (?1, ?2, 'note', 'Owner note', ?3, ?3)`,
      ).bind(crypto.randomUUID(), OWNER_ID, now),
      // 7. Model catalog: 1 quarantined & fresh, 1 stale
      env.DB.prepare(
        `INSERT INTO model_catalog (provider_id, model_id, capabilities_json, checked_at, quarantined_at, updated_at)
         VALUES ('openai', 'gpt-4o-mini', '{}', ?1, ?1, ?1)`,
      ).bind(now - 5_000),
      env.DB.prepare(
        `INSERT INTO model_catalog (provider_id, model_id, capabilities_json, checked_at, quarantined_at, updated_at)
         VALUES ('deepseek', 'deepseek-chat', '{}', ?1, NULL, ?2)`,
      ).bind(now - CATALOG_MAX_AGE_MS - 1_000, now),
      // 8. Model evaluations: 1 fast (400ms, 0 failures), 1 slow (520ms, 2 failures, 1 provider_error)
      env.DB.prepare(
        `INSERT INTO model_evaluations (id, provider_id, model_id, task_class, set_version, set_sha256, items, score, failures, provider_errors, p50_ms, p95_ms, failed_item_ids_json, approval_run_id, run_at)
         VALUES (?1, 'gemini', 'gemini-2.5-flash', 'bangla_general', 'v1', ?2, 10, 950, 0, 0, 200, 400, '[]', ?3, ?4)`,
      ).bind(crypto.randomUUID(), HEX_D, crypto.randomUUID(), now - 10_000),
      env.DB.prepare(
        `INSERT INTO model_evaluations (id, provider_id, model_id, task_class, set_version, set_sha256, items, score, failures, provider_errors, p50_ms, p95_ms, failed_item_ids_json, approval_run_id, run_at)
         VALUES (?1, 'openai', 'gpt-4o-mini', 'technical', 'v1', ?2, 10, 720, 2, 1, 250, 520, '["t1","t2"]', ?3, ?4)`,
      ).bind(crypto.randomUUID(), HEX_D, crypto.randomUUID(), now - 2_000),
    ]);

    const before = await countTables();
    const res = await call('GET');
    expect(res.status).toBe(200);
    const rawText = await res.text();
    // Never leaks credential_hash or private content
    expect(rawText).not.toContain(HEX_A);
    expect(rawText).not.toContain('Owner body');
    expect(rawText).not.toContain('Owner profile');

    const { data: summary } = JSON.parse(rawText) as { data: CommandCenterSummary };
    expect(summary.telemetry.decisions.total).toBe(3);
    expect(summary.telemetry.decisions.review_required).toBe(2);
    expect(summary.telemetry.decisions.not_helpful).toBe(1);
    expect(summary.telemetry.decisions.helpful).toBe(1);

    expect(summary.telemetry.tasks.total).toBe(1);
    expect(summary.telemetry.tasks.active).toBe(1);
    expect(summary.telemetry.tasks.reconciliation_required).toBe(1);
    expect(summary.telemetry.tasks.waiting_approvals).toBe(1);

    expect(summary.telemetry.devices.total).toBe(2);
    expect(summary.telemetry.devices.active).toBe(1);
    expect(summary.telemetry.devices.revoked).toBe(1);
    expect(summary.telemetry.devices.online).toBe(1);
    expect(summary.telemetry.devices.local_stop_active).toBe(1);
    expect(summary.telemetry.devices.pending_manifest).toBe(1);

    expect(summary.telemetry.children.enabled).toBe(1);
    expect(summary.telemetry.children.used_today).toBe(7);
    expect(summary.telemetry.children.monthly_reserved_micro_usd).toBe(12500);

    expect(summary.telemetry.knowledge.total).toBe(1);
    expect(summary.telemetry.knowledge.shared).toBe(1);
    expect(summary.telemetry.memories.has_profile).toBe(true);
    expect(summary.telemetry.memories.note_count).toBe(1);

    expect(summary.telemetry.models.catalog_total).toBe(2);
    expect(summary.telemetry.models.quarantined).toBe(1);
    expect(summary.telemetry.models.stale_count).toBe(1);
    expect(summary.telemetry.models.eval_runs).toBe(2);
    expect(summary.telemetry.models.eval_failures_total).toBe(2);
    expect(summary.telemetry.models.eval_provider_errors_total).toBe(1);
    expect(summary.telemetry.models.slow_p95_count).toBe(1);
    expect(summary.telemetry.models.max_p95_ms).toBe(520);
    expect(summary.telemetry.models.latest_evals.map((e) => e.model_id)).toEqual([
      'gpt-4o-mini',
      'gemini-2.5-flash',
    ]);

    expect(summary.signals.map((s) => s.code)).toEqual([
      'DEVICE_LOCAL_STOP',
      'TASK_RECONCILIATION_REQUIRED',
      'WAITING_APPROVALS',
      'MODEL_QUARANTINED',
      'EVAL_LATENCY_P95_HIGH',
      'EVAL_FAILURES_PRESENT',
      'DECISION_HOTSPOT',
      'DEVICE_PENDING_MANIFEST',
      'MODEL_CATALOG_STALE',
    ]);

    expect(await countTables()).toEqual(before);
  });
});
