/**
 * T98 — the dated model catalog in real D1 (migration 0018): constraints, upsert and read,
 * quarantine and the fail-closed routing gate over stored rows. Synthetic data only.
 */
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  CATALOG_MAX_AGE_MS,
  quarantineCatalogEntry,
  readCatalogEntry,
  routableFromCatalog,
  upsertCatalogEntry,
  type CatalogEntry,
} from '../../worker/src/repositories/modelCatalog';
import { resetDb } from './helpers';

const NOW = Date.UTC(2026, 10, 8);
const DAY = 86_400_000;

const ENTRY: CatalogEntry = {
  provider_id: 'openai',
  model_id: 'gpt-5-nano',
  capabilities: { text: true, vision: false, context_tokens: 400_000, tools: false },
  prompt_price: 50_000,
  completion_price: 400_000,
  retention: {
    source_url: 'https://developers.openai.com/api/docs/guides/your-data',
    checked_at: NOW - DAY,
    classes_allowed: ['P0', 'P1'],
    zdr: false,
    safety_retention: true,
  },
  checked_at: NOW - DAY,
  quarantined_at: null,
};

beforeEach(async () => {
  await resetDb(env.DB);
  await env.DB.prepare('DELETE FROM model_catalog').run();
});

describe('model_catalog (migration 0018)', () => {
  it('stores and reads back an entry; an upsert replaces it and keeps one row', async () => {
    await upsertCatalogEntry(env.DB, ENTRY, NOW);
    expect(await readCatalogEntry(env.DB, 'openai', 'gpt-5-nano')).toEqual(ENTRY);
    await upsertCatalogEntry(env.DB, { ...ENTRY, prompt_price: 60_000, checked_at: NOW }, NOW + 1);
    const again = await readCatalogEntry(env.DB, 'openai', 'gpt-5-nano');
    expect(again?.prompt_price).toBe(60_000);
    const rows = await env.DB.prepare(
      'SELECT COUNT(*) AS n, MAX(updated_at) AS u FROM model_catalog',
    ).first();
    expect(rows).toEqual({ n: 1, u: NOW + 1 });
    expect(await readCatalogEntry(env.DB, 'openai', 'missing')).toBeNull();
  });

  it('refuses invalid entries before SQL and invalid rows in SQL', async () => {
    await expect(upsertCatalogEntry(env.DB, { ...ENTRY, prompt_price: -5 }, NOW)).rejects.toMatchObject({
      code: 'VALIDATION',
    });
    const raw = (sql: string) => env.DB.prepare(sql).run();
    const cols = `(provider_id, model_id, capabilities_json, checked_at, updated_at)`;
    for (const sql of [
      `INSERT INTO model_catalog ${cols} VALUES ('grok', 'm', '{}', 1, 1)`,
      `INSERT INTO model_catalog ${cols} VALUES ('openai', '', '{}', 1, 1)`,
      `INSERT INTO model_catalog ${cols} VALUES ('openai', 'm', 'not json', 1, 1)`,
      `INSERT INTO model_catalog ${cols} VALUES ('openai', 'm', '[]', 1, 1)`,
      `INSERT INTO model_catalog (provider_id, model_id, capabilities_json, prompt_price_micro_usd, checked_at, updated_at) VALUES ('openai', 'm', '{}', -1, 1, 1)`,
      `INSERT INTO model_catalog (provider_id, model_id, capabilities_json, retention_policy_json, checked_at, updated_at) VALUES ('openai', 'm', '{}', '[1]', 1, 1)`,
    ])
      await expect(raw(sql), sql).rejects.toThrow();
  });

  it('quarantine takes a model out of routing at once and only once', async () => {
    await upsertCatalogEntry(env.DB, ENTRY, NOW);
    const intent = { kind: 'paid' as const, dataClass: 'P1' as const, now: NOW };
    expect(await routableFromCatalog(env.DB, 'openai', 'gpt-5-nano', intent)).toMatchObject({ ok: true });
    expect(await quarantineCatalogEntry(env.DB, 'openai', 'gpt-5-nano', NOW)).toBe(true);
    expect(await quarantineCatalogEntry(env.DB, 'openai', 'gpt-5-nano', NOW + 1)).toBe(false);
    expect(await routableFromCatalog(env.DB, 'openai', 'gpt-5-nano', intent)).toEqual({
      ok: false,
      reason: 'quarantined',
    });
  });

  it('routing over stored rows fails closed: missing, stale, unpriced, P2 not allowed, P3', async () => {
    const intent = (dataClass: 'P0' | 'P1' | 'P2' | 'P3', now = NOW) => ({
      kind: 'paid' as const,
      dataClass,
      now,
    });
    expect(await routableFromCatalog(env.DB, 'openai', 'gpt-5-nano', intent('P0'))).toEqual({
      ok: false,
      reason: 'not_in_catalog',
    });
    await upsertCatalogEntry(env.DB, ENTRY, NOW);
    expect(await routableFromCatalog(env.DB, 'openai', 'gpt-5-nano', intent('P2'))).toEqual({
      ok: false,
      reason: 'class_not_allowed',
    });
    expect(await routableFromCatalog(env.DB, 'openai', 'gpt-5-nano', intent('P3'))).toEqual({
      ok: false,
      reason: 'secret_class',
    });
    expect(
      await routableFromCatalog(env.DB, 'openai', 'gpt-5-nano', intent('P1', NOW + CATALOG_MAX_AGE_MS)),
    ).toEqual({ ok: false, reason: 'stale' });
    await upsertCatalogEntry(env.DB, { ...ENTRY, model_id: 'unpriced', completion_price: null }, NOW);
    expect(await routableFromCatalog(env.DB, 'openai', 'unpriced', intent('P1'))).toEqual({
      ok: false,
      reason: 'unpriced',
    });
  });

  it('a stored row that no longer parses is treated as absent', async () => {
    await env.DB.prepare(
      `INSERT INTO model_catalog (provider_id, model_id, capabilities_json, prompt_price_micro_usd,
         completion_price_micro_usd, checked_at, updated_at)
       VALUES ('anthropic', 'odd', '{"text":true}', 1, 1, ?1, ?1)`,
    )
      .bind(NOW)
      .run();
    expect(await readCatalogEntry(env.DB, 'anthropic', 'odd')).toBeNull();
    expect(
      await routableFromCatalog(env.DB, 'anthropic', 'odd', { kind: 'paid', dataClass: 'P0', now: NOW }),
    ).toEqual({ ok: false, reason: 'not_in_catalog' });
  });
});
