/**
 * T105 — evaluation results in real D1 (migration 0020): stored summaries without answers,
 * newest-first reads, and the quarantine rule taking a catalogued model out of routing.
 */
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { summarize, type EvalSet } from '../../shared/router/evals';
import { EVAL_SETS, evalSetSha256 } from '../../shared/router/evalSets';
import { readCatalogEntry, upsertCatalogEntry } from '../../worker/src/repositories/modelCatalog';
import { recentEvaluations, recordEvaluation } from '../../worker/src/repositories/modelEvaluations';
import { resetDb } from './helpers';

const NOW = Date.UTC(2026, 10, 8, 15);
const SET = EVAL_SETS['technical.v1'] as EvalSet;
const RUN = '33333333-3333-4333-8333-333333333333';

const results = (failed: number, errors = 0) =>
  SET.items.map((it, i) => ({
    id: it.id,
    passed: i < errors ? null : i < failed ? false : true,
    failedChecks: [],
    latencyMs: 100 + i * 10,
  }));

async function record(failed: number, errors: number, at: number) {
  return recordEvaluation(env.DB, {
    id: crypto.randomUUID(),
    providerId: 'openrouter',
    modelId: 'vendor/model:free',
    set: SET,
    setSha256: await evalSetSha256(SET),
    summary: summarize(SET, results(failed, errors)),
    approvalRunId: RUN,
    runAt: at,
  });
}

beforeEach(async () => {
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM model_evaluations'),
    env.DB.prepare('DELETE FROM model_catalog'),
  ]);
  await upsertCatalogEntry(
    env.DB,
    {
      provider_id: 'openrouter',
      model_id: 'vendor/model:free',
      capabilities: { text: true, vision: false, context_tokens: null, tools: false },
      prompt_price: 0,
      completion_price: 0,
      retention: null,
      checked_at: NOW - 1000,
      quarantined_at: null,
    },
    NOW - 1000,
  );
});

describe('model_evaluations (migration 0020)', () => {
  it('stores a dated, reproducible summary with item IDs only', async () => {
    expect(await record(3, 1, NOW)).toEqual({ quarantined: false });
    const [row] = await recentEvaluations(env.DB, 'openrouter', 'vendor/model:free', 'technical');
    expect(row).toMatchObject({
      task_class: 'technical',
      set_version: 'technical.v1',
      set_sha256: await evalSetSha256(SET),
      items: 20,
      score: 850,
      failures: 3,
      provider_errors: 1,
      approval_run_id: RUN,
      run_at: NOW,
    });
    expect(JSON.parse(row?.failed_item_ids_json ?? '[]')).toEqual(SET.items.slice(0, 3).map((i) => i.id));
    // No prompt or check text is stored.
    expect(JSON.stringify(row)).not.toMatch(/JSON object|SQL|Return only/);
  });

  it('two runs each failing a quarter quarantine the catalogued model', async () => {
    expect(await record(5, 0, NOW)).toEqual({ quarantined: false });
    expect((await readCatalogEntry(env.DB, 'openrouter', 'vendor/model:free'))?.quarantined_at).toBeNull();
    expect(await record(6, 0, NOW + 1000)).toEqual({ quarantined: true });
    expect((await readCatalogEntry(env.DB, 'openrouter', 'vendor/model:free'))?.quarantined_at).toBe(
      NOW + 1000,
    );
    const rows = await recentEvaluations(env.DB, 'openrouter', 'vendor/model:free', 'technical');
    expect(rows.map((r) => r.run_at)).toEqual([NOW + 1000, NOW]);
  });

  it('one run with half provider errors quarantines at once; a good run in between resets the pair', async () => {
    expect(await record(5, 0, NOW)).toEqual({ quarantined: false });
    expect(await record(1, 0, NOW + 1)).toEqual({ quarantined: false });
    expect(await record(5, 0, NOW + 2)).toEqual({ quarantined: false });
    expect(await record(10, 10, NOW + 3)).toEqual({ quarantined: true });
  });

  it('CHECKs refuse impossible rows', async () => {
    const insert = (over: Record<string, unknown>) => {
      const v = {
        id: crypto.randomUUID(),
        provider_id: 'openrouter',
        model_id: 'm',
        task_class: 'technical',
        set_version: 'technical.v1',
        set_sha256: 'a'.repeat(64),
        items: 20,
        score: 500,
        failures: 10,
        provider_errors: 2,
        p50_ms: 100,
        p95_ms: 200,
        failed_item_ids_json: '[]',
        approval_run_id: RUN,
        run_at: 1,
        ...over,
      };
      const cols = Object.keys(v);
      return env.DB.prepare(
        `INSERT INTO model_evaluations (${cols.join(',')}) VALUES (${cols.map((_, i) => `?${i + 1}`).join(',')})`,
      )
        .bind(...Object.values(v))
        .run();
    };
    await insert({}); // the valid baseline
    for (const bad of [
      { task_class: 'legal' },
      { score: 1001 },
      { failures: 21 },
      { provider_errors: 11 },
      { p95_ms: 50 },
      { set_sha256: 'not-a-hash' },
      { failed_item_ids_json: '{"a":1}' },
      { provider_id: 'grok' },
    ])
      await expect(insert(bad), JSON.stringify(bad)).rejects.toThrow();
  });
});
