import { claimLease, leaseHeldBy } from '../../worker/src/repositories/leases';

export const OWNER_ID = '11111111-1111-4111-8111-111111111111';
export const CONV_ID = '22222222-2222-4222-8222-222222222222';

export function uuid(): string {
  return crypto.randomUUID();
}

/** Clears all rows (children first) so each test starts from the migrated empty schema. */
export async function resetDb(db: D1Database): Promise<void> {
  await db.batch(
    [
      // Agent tables (T29), children first.
      'task_model_calls',
      'task_reports',
      'task_events',
      'approvals',
      'step_attempts',
      'task_steps',
      'tasks',
      'device_policies',
      'pairing_requests',
      'devices',
      // Router / evaluation / egress tables (0018–0021): egress_records and paid_family_usage reference owners.
      'model_evaluations',
      'model_catalog',
      'egress_records',
      'paid_confirmations',
      'account_usage_buckets',
      'paid_family_usage',
      'paid_usage_buckets',
      'paid_policy',
      'provider_keys',
      'turn_attachments',
      'memories',
      'decision_memory',
      'knowledge_notes',
      'child_spend',
      'child_usage',
      'children',
      'turns',
      'conversations',
      'usage_buckets',
      'settings',
      'profile_photos',
      'owners',
    ]
      .map((t) => db.prepare(`DELETE FROM ${t}`))
      .concat(
        // The account singleton (T90) is restored to its migrated defaults.
        db.prepare(
          'INSERT OR REPLACE INTO account_settings (id, free_daily_pool, max_concurrent_generations, revision, updated_at) VALUES (1, 45, 3, 0, 0)',
        ),
      ),
  );
}

/** Synthetic fixture owner. Real provisioning is the operator script (T04). */
export async function seedOwner(db: D1Database, now = 1_000): Promise<void> {
  await resetDb(db);
  await db.batch([
    db
      .prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', ?3)")
      .bind(OWNER_ID, 'fixture-sub', now),
    db.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, ?2)').bind(OWNER_ID, now),
  ]);
}

export async function seedConversation(db: D1Database, id = CONV_ID, now = 1_000): Promise<void> {
  await db
    .prepare('INSERT INTO conversations (id, owner_id, created_at, updated_at) VALUES (?1, ?2, ?3, ?3)')
    .bind(id, OWNER_ID, now)
    .run();
}

/**
 * Minimal acceptance-shaped batch used to prove the T03 primitives:
 * claim lease -> insert turn (only if lease won) -> bump revision (only if won).
 * The full acceptance service (quota, stale recovery, idempotent replay) is T10.
 */
export function acceptanceLikeBatch(
  db: D1Database,
  opts: {
    requestId: string;
    turnId?: string;
    ordinal: number;
    now: number;
    ttlMs?: number;
    expectedRevision: number;
  },
): D1PreparedStatement[] {
  const turnId = opts.turnId ?? uuid();
  return [
    claimLease(db, OWNER_ID, opts.requestId, opts.now, opts.ttlMs ?? 120_000),
    db
      .prepare(
        `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, requested_model, created_at)
         SELECT ?3, ?2, ?1, ?4, ?5, 'প্রশ্ন / question', 'openrouter/free', ?6
          WHERE ${leaseHeldBy(1, 2)}
            AND EXISTS (SELECT 1 FROM conversations WHERE id = ?4 AND owner_id = ?1 AND revision = ?7)`,
      )
      .bind(OWNER_ID, opts.requestId, turnId, CONV_ID, opts.ordinal, opts.now, opts.expectedRevision),
    db
      .prepare(
        `UPDATE conversations SET revision = revision + 1, updated_at = ?3
          WHERE id = ?4 AND owner_id = ?1 AND revision = ?5 AND ${leaseHeldBy(1, 2)}`,
      )
      .bind(OWNER_ID, opts.requestId, opts.now, CONV_ID, opts.expectedRevision),
  ];
}
