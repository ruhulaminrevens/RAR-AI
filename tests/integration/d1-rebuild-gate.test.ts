/**
 * T88 gate rehearsal (local D1 in workerd): how can the owners table lose its
 * singleton constraint without losing child rows? Runs on a scratch copy of the
 * same foreign-key shape (g_* tables) so the app schema is never touched.
 * Synthetic data only. The results feed the T89 migration design.
 */
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

const OWNER = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
const CONV = '00000000-0000-4000-8000-0000000000e1';
const TURN = '00000000-0000-4000-8000-0000000000e2';

const SCHEMA = [
  `CREATE TABLE g_owners (
     id TEXT PRIMARY KEY NOT NULL,
     access_sub TEXT NOT NULL UNIQUE,
     singleton_key INTEGER NOT NULL DEFAULT 1 UNIQUE CHECK (singleton_key = 1),
     created_at INTEGER NOT NULL)`,
  `CREATE TABLE g_settings (
     owner_id TEXT PRIMARY KEY NOT NULL REFERENCES g_owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
     theme TEXT NOT NULL DEFAULT 'system')`,
  `CREATE TABLE g_conversations (
     id TEXT PRIMARY KEY NOT NULL,
     owner_id TEXT NOT NULL REFERENCES g_owners (id) ON DELETE CASCADE ON UPDATE RESTRICT,
     title TEXT NOT NULL,
     UNIQUE (owner_id, id))`,
  `CREATE TABLE g_turns (
     id TEXT PRIMARY KEY NOT NULL,
     owner_id TEXT NOT NULL,
     conversation_id TEXT NOT NULL,
     retry_of TEXT DEFAULT NULL REFERENCES g_turns (id) ON DELETE SET NULL,
     FOREIGN KEY (owner_id, conversation_id) REFERENCES g_conversations (owner_id, id) ON DELETE CASCADE)`,
  `CREATE TABLE g_attachments (
     id TEXT PRIMARY KEY NOT NULL,
     turn_id TEXT NOT NULL REFERENCES g_turns (id) ON DELETE CASCADE,
     owner_id TEXT NOT NULL REFERENCES g_owners (id) ON DELETE CASCADE,
     text TEXT NOT NULL)`,
  'CREATE INDEX g_idx_turns_owner ON g_turns (owner_id)',
];
const LEAVES_FIRST = ['g_attachments', 'g_turns', 'g_conversations', 'g_settings', 'g_owners'];

const count = async (table: string) =>
  (await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>())?.n ?? -1;

async function counts() {
  return Object.fromEntries(await Promise.all(LEAVES_FIRST.map(async (t) => [t, await count(t)] as const)));
}

const FULL = { g_attachments: 1, g_turns: 1, g_conversations: 1, g_settings: 1, g_owners: 1 };

const NEW_OWNERS = (name: string) => `CREATE TABLE ${name} (
  id TEXT PRIMARY KEY NOT NULL,
  access_sub TEXT UNIQUE,
  role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'member')),
  created_at INTEGER NOT NULL)`;

async function dropScratch() {
  const names = (
    await env.DB.prepare(
      "SELECT name FROM sqlite_master WHERE type = 'table' AND name LIKE 'g\\_%' ESCAPE '\\'",
    ).all<{
      name: string;
    }>()
  ).results.map((r) => r.name);
  // Children first, so no drop cascades; any *_new/_old leftovers go too.
  const order = [...names].sort((a, b) => {
    const rank = (n: string) => LEAVES_FIRST.findIndex((t) => n.startsWith(t));
    return rank(a) - rank(b);
  });
  if (order.length > 0) {
    await env.DB.batch([
      env.DB.prepare('PRAGMA defer_foreign_keys = on'),
      ...order.map((n) => env.DB.prepare(`DROP TABLE IF EXISTS ${n}`)),
    ]);
  }
}

describe('T88 gate: D1 owners-table rebuild for members (rehearsal on a scratch copy)', () => {
  beforeEach(async () => {
    await dropScratch();
    await env.DB.batch(SCHEMA.map((q) => env.DB.prepare(q)));
    await env.DB.batch([
      env.DB.prepare("INSERT INTO g_owners (id, access_sub, created_at) VALUES (?1, 'sub-e', 1)").bind(OWNER),
      env.DB.prepare('INSERT INTO g_settings (owner_id) VALUES (?1)').bind(OWNER),
      env.DB.prepare("INSERT INTO g_conversations (id, owner_id, title) VALUES (?1, ?2, 'চ্যাট')").bind(
        CONV,
        OWNER,
      ),
      env.DB.prepare('INSERT INTO g_turns (id, owner_id, conversation_id) VALUES (?1, ?2, ?3)').bind(
        TURN,
        OWNER,
        CONV,
      ),
      env.DB.prepare(
        "INSERT INTO g_attachments (id, turn_id, owner_id, text) VALUES (?1, ?2, ?3, 'লেখা')",
      ).bind(crypto.randomUUID(), TURN, OWNER),
    ]);
  });
  afterEach(dropScratch);

  it('D1 keeps foreign keys on: PRAGMA foreign_keys = off has no effect', async () => {
    await env.DB.prepare('PRAGMA foreign_keys = off').run();
    expect((await env.DB.prepare('PRAGMA foreign_keys').first())?.foreign_keys).toBe(1);
  });

  it('dropping the singleton column in place is refused', async () => {
    await expect(env.DB.prepare('ALTER TABLE g_owners DROP COLUMN singleton_key').run()).rejects.toThrow();
    expect(await counts()).toEqual(FULL);
  });

  it('DANGER: create-copy-drop-rename of the parent alone deletes every child row, even with deferred keys', async () => {
    await env.DB.batch([
      env.DB.prepare('PRAGMA defer_foreign_keys = on'),
      env.DB.prepare(NEW_OWNERS('g_owners_new')),
      env.DB.prepare(
        "INSERT INTO g_owners_new (id, access_sub, role, created_at) SELECT id, access_sub, 'owner', created_at FROM g_owners",
      ),
      env.DB.prepare('DROP TABLE g_owners'),
      env.DB.prepare('ALTER TABLE g_owners_new RENAME TO g_owners'),
    ]);
    // DROP TABLE runs an implicit DELETE; its ON DELETE CASCADE actions are not deferred.
    expect(await counts()).toEqual({
      ...FULL,
      g_attachments: 0,
      g_turns: 0,
      g_conversations: 0,
      g_settings: 0,
    });
  });

  it('PRAGMA legacy_alter_table does not help: renaming the parent rewrites child references', async () => {
    const r = await env.DB.batch([
      env.DB.prepare('PRAGMA legacy_alter_table = on'),
      env.DB.prepare('ALTER TABLE g_owners RENAME TO g_owners_old'),
      env.DB.prepare("SELECT sql FROM sqlite_master WHERE name = 'g_settings'"),
      env.DB.prepare('ALTER TABLE g_owners_old RENAME TO g_owners'),
      env.DB.prepare('PRAGMA legacy_alter_table = off'),
    ]);
    expect((r[2]?.results[0] as { sql: string }).sql).toContain('"g_owners_old"');
    expect(await counts()).toEqual(FULL);
  });

  it('SAFE: rebuilding the parent and every dependent table in one batch keeps all rows, IDs, indexes and cascades', async () => {
    const tables = (
      await env.DB.prepare(
        "SELECT name, sql FROM sqlite_master WHERE type = 'table' AND name LIKE 'g\\_%' ESCAPE '\\'",
      ).all<{
        name: string;
        sql: string;
      }>()
    ).results;
    const indexes = (
      await env.DB.prepare(
        "SELECT sql FROM sqlite_master WHERE type = 'index' AND sql IS NOT NULL AND name LIKE 'g\\_%' ESCAPE '\\'",
      ).all<{ sql: string }>()
    ).results.map((r) => r.sql);
    const toNew = (sql: string) =>
      LEAVES_FIRST.reduce(
        (q, t) => q.replace(new RegExp(`REFERENCES\\s+"?${t}"?\\s*\\(`, 'g'), `REFERENCES ${t}_new (`),
        sql,
      );
    const statements: D1PreparedStatement[] = [env.DB.prepare('PRAGMA defer_foreign_keys = on')];
    // 1. New copies whose foreign keys point at the other new copies; owners gets the member shape.
    statements.push(
      env.DB.prepare(NEW_OWNERS('g_owners_new')),
      env.DB.prepare(
        "INSERT INTO g_owners_new (id, access_sub, role, created_at) SELECT id, access_sub, 'owner', created_at FROM g_owners",
      ),
    );
    for (const name of [...LEAVES_FIRST].reverse().filter((t) => t !== 'g_owners')) {
      const ddl = tables.find((t) => t.name === name)?.sql ?? '';
      statements.push(
        env.DB.prepare(
          toNew(ddl).replace(new RegExp(`^CREATE TABLE\\s+${name}`), `CREATE TABLE ${name}_new`),
        ),
        env.DB.prepare(`INSERT INTO ${name}_new SELECT * FROM ${name}`),
      );
    }
    // 2. Drop the old tables children first: no old child remains for an implicit DELETE to cascade into.
    for (const name of LEAVES_FIRST) statements.push(env.DB.prepare(`DROP TABLE ${name}`));
    // 3. Rename the new copies; SQLite rewrites references between them to the final names.
    for (const name of LEAVES_FIRST)
      statements.push(env.DB.prepare(`ALTER TABLE ${name}_new RENAME TO ${name}`));
    // 4. Recreate indexes (they were dropped with the old tables).
    for (const sql of indexes) statements.push(env.DB.prepare(sql));
    await env.DB.batch(statements);

    expect(await counts()).toEqual(FULL);
    expect((await env.DB.prepare('PRAGMA foreign_key_check').all()).results).toEqual([]);
    const ddl =
      (
        await env.DB.prepare(
          "SELECT group_concat(sql, ' ') AS s FROM sqlite_master WHERE name LIKE 'g\\_%' ESCAPE '\\'",
        ).first<{
          s: string;
        }>()
      )?.s ?? '';
    expect(ddl).not.toMatch(/_new\b/);
    expect(ddl).not.toContain('singleton_key');
    expect(ddl).toContain('CREATE INDEX g_idx_turns_owner');
    expect(
      await env.DB.prepare('SELECT owner_id FROM g_conversations WHERE id = ?1').bind(CONV).first(),
    ).toEqual({
      owner_id: OWNER,
    });
    // A second person can now exist, and deleting them cascades only into their own rows.
    const member = crypto.randomUUID();
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO g_owners (id, access_sub, role, created_at) VALUES (?1, NULL, 'member', 2)",
      ).bind(member),
      env.DB.prepare('INSERT INTO g_settings (owner_id) VALUES (?1)').bind(member),
    ]);
    expect(await count('g_owners')).toBe(2);
    await env.DB.prepare('DELETE FROM g_owners WHERE id = ?1').bind(member).run();
    expect(await counts()).toEqual(FULL);
    // The self-reference survived the rename.
    expect(ddl).toMatch(/retry_of TEXT DEFAULT NULL REFERENCES "?g_turns"? \(id\)/);
  });
});
