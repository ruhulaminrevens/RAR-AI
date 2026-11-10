/**
 * T96b: migration 0022 rebuilds turns, turn_attachments, usage_buckets and
 * account_usage_buckets to add 'cloudflare' to the provider CHECK. On a
 * populated pre-0022 database every row and value must survive, foreign keys
 * must stay valid (self-references and the attachment cascade included) and
 * indexes must be back. Synthetic data only.
 */
import { applyD1Migrations } from 'cloudflare:test';
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { resetDb } from './helpers';

const OWNER = 'a0220000-0000-4000-8000-000000000001';
const MEMBER = 'a0220000-0000-4000-8000-000000000002';
const C1 = 'c0220000-0000-4000-8000-000000000001';
const T = [
  'd0220000-0000-4000-8000-000000000001',
  'd0220000-0000-4000-8000-000000000002',
  'd0220000-0000-4000-8000-000000000003',
];
const A1 = 'e0220000-0000-4000-8000-000000000001';
const REBUILT = ['turns', 'turn_attachments', 'usage_buckets', 'account_usage_buckets'];

async function rows(table: string) {
  return (await env.DB.prepare(`SELECT * FROM ${table} ORDER BY 1, 2`).all()).results;
}

describe('migration 0022 (T96b) on a populated database', () => {
  it('keeps every row and reference, restores indexes, and admits cloudflare only', async () => {
    await resetDb(env.DB);
    const tables = (
      await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name NOT LIKE '_cf_%'",
      ).all<{ name: string }>()
    ).results.map((r) => r.name);
    // Children before parents (a dropped parent breaks a later DROP of its child).
    const parents = new Map<string, string[]>();
    for (const t of tables) {
      const fks = (await env.DB.prepare(`PRAGMA foreign_key_list(${t})`).all<{ table: string }>()).results;
      parents.set(t, [...new Set(fks.map((f) => f.table).filter((p) => p !== t))]);
    }
    const order: string[] = [];
    const left = new Set(tables);
    while (left.size > 0) {
      const leaf = [...left].find(
        (t) => ![...left].some((o) => o !== t && (parents.get(o) ?? []).includes(t)),
      );
      if (!leaf) throw new Error('foreign key cycle');
      order.push(leaf);
      left.delete(leaf);
    }
    await env.DB.batch([
      env.DB.prepare('PRAGMA defer_foreign_keys = on'),
      ...order.map((t) => env.DB.prepare(`DROP TABLE IF EXISTS ${t}`)),
    ]);
    const all = env.TEST_MIGRATIONS;
    const idx = all.findIndex((m) => m.name === '0022_cloudflare_provider.sql');
    expect(idx).toBeGreaterThan(0);
    await applyD1Migrations(env.DB, all.slice(0, idx));
    expect(
      (await env.DB.prepare("SELECT sql FROM sqlite_master WHERE name = 'turns'").first<{ sql: string }>())
        ?.sql,
    ).not.toContain('cloudflare');

    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, 'sub-0022', 'owner', 1)",
      ).bind(OWNER),
      env.DB.prepare(
        "INSERT INTO owners (id, email, role, daily_free_limit, created_at) VALUES (?1, 'm0022@example.com', 'member', 5, 1)",
      ).bind(MEMBER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, revision, created_at, updated_at) VALUES (?1, ?2, 'হিসাব', 4, 1, 9)",
      ).bind(C1, OWNER),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, requested_model, status, error_code, created_at, finished_at, provider_id)
         VALUES (?1, ?2, ?3, ?4, 1, 'প্রশ্ন', 'gemini-3.1-flash-lite', 'failed', 'PROVIDER_TIMEOUT', 2, 3, 'gemini')`,
      ).bind(T[0], crypto.randomUUID(), OWNER, C1),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, actual_model, status, retry_of, created_at, finished_at, provider_id)
         VALUES (?1, ?2, ?3, ?4, 2, 'প্রশ্ন', 'উত্তর', 'openai/gpt-oss-120b', 'openai/gpt-oss-120b', 'completed', ?5, 4, 5, 'groq')`,
      ).bind(T[1], crypto.randomUUID(), OWNER, C1, T[0]),
      env.DB.prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, status, retry_of, created_at, finished_at, billing_mode, estimate_micro_usd, actual_micro_usd, paid_attempt_of)
         VALUES (?1, ?2, ?3, ?4, 3, 'প্রশ্ন', 'উত্তর', 'anthropic/claude-sonnet-5.5', 'completed', ?5, 6, 7, 'paid', 100, 42, ?6)`,
      ).bind(T[2], crypto.randomUUID(), OWNER, C1, T[0], T[1]),
      env.DB.prepare(
        `INSERT INTO turn_attachments (id, turn_id, owner_id, ordinal, kind, name, mime, bytes, sha256, chars, text, stored)
         VALUES (?1, ?2, ?3, 0, 'text', 'হিসাব.txt', 'text/plain', 5, ?4, 5, 'hello', 1)`,
      ).bind(A1, T[1], OWNER, 'a'.repeat(64)),
      env.DB.prepare(
        "INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'gemini', 'day', 0, 3, 1)",
      ).bind(OWNER),
      env.DB.prepare(
        "INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'openrouter', 'minute', 60000, 1, 60000)",
      ).bind(MEMBER),
      env.DB.prepare(
        "INSERT INTO account_usage_buckets (provider_id, kind, bucket_start, attempts, updated_at) VALUES ('groq', 'day', 0, 2, 1)",
      ),
    ]);
    const before = Object.fromEntries(
      await Promise.all(REBUILT.map(async (t) => [t, await rows(t)] as const)),
    );
    const others = await rows('conversations');

    await applyD1Migrations(env.DB, all.slice(idx, idx + 1));

    for (const t of REBUILT) expect([t, await rows(t)]).toEqual([t, before[t]]);
    expect(await rows('conversations')).toEqual(others);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    const indexes = (
      await env.DB.prepare(
        "SELECT name FROM sqlite_master WHERE type = 'index' AND name IN ('idx_turns_owner_status_created', 'ux_turns_one_active_per_owner', 'idx_turn_attachments_owner')",
      ).all<{ name: string }>()
    ).results.map((r) => r.name);
    expect(indexes.sort()).toEqual([
      'idx_turn_attachments_owner',
      'idx_turns_owner_status_created',
      'ux_turns_one_active_per_owner',
    ]);

    // cloudflare is admitted; anything else is still refused.
    await env.DB.prepare(
      "INSERT INTO usage_buckets (owner_id, provider_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'cloudflare', 'day', 0, 1, 1)",
    )
      .bind(OWNER)
      .run();
    await expect(
      env.DB.prepare(
        "INSERT INTO account_usage_buckets (provider_id, kind, bucket_start, attempts, updated_at) VALUES ('evil', 'day', 0, 1, 1)",
      ).run(),
    ).rejects.toThrow(/CHECK/);
    // The one-active-turn index still holds, and the attachment cascade and self-references still work.
    await env.DB.prepare('DELETE FROM turns WHERE id = ?1').bind(T[1]).run();
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM turn_attachments').first<{ n: number }>()).toEqual(
      { n: 0 },
    );
    expect(
      await env.DB.prepare('SELECT retry_of, paid_attempt_of FROM turns WHERE id = ?1').bind(T[2]).first(),
    ).toEqual({ retry_of: T[0], paid_attempt_of: null });
  });
});
