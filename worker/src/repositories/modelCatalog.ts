/**
 * Dated model catalog storage (T98; 05_Schema.md revision8, migration 0018). The rules live in
 * services/providers/catalogPolicy.ts; this file only stores and reads rows and applies them.
 */
import { ApiError } from '../errors';
import {
  catalogRoutable,
  parseCatalogEntry,
  type CatalogEntry,
  type CatalogProvider,
  type DataClass,
  type RoutableRefusal,
} from '../services/providers/catalogPolicy';

export {
  CATALOG_MAX_AGE_MS,
  CATALOG_PROVIDERS,
  catalogRoutable,
  parseCatalogEntry,
  type CatalogEntry,
  type CatalogProvider,
  type DataClass,
} from '../services/providers/catalogPolicy';

interface Row {
  provider_id: CatalogProvider;
  model_id: string;
  capabilities_json: string;
  prompt_price_micro_usd: number | null;
  completion_price_micro_usd: number | null;
  retention_policy_json: string | null;
  checked_at: number;
  quarantined_at: number | null;
}

function toEntry(r: Row): CatalogEntry | null {
  try {
    return parseCatalogEntry({
      provider_id: r.provider_id,
      model_id: r.model_id,
      capabilities: JSON.parse(r.capabilities_json),
      prompt_price: r.prompt_price_micro_usd,
      completion_price: r.completion_price_micro_usd,
      retention: r.retention_policy_json === null ? null : JSON.parse(r.retention_policy_json),
      checked_at: r.checked_at,
      quarantined_at: r.quarantined_at,
    });
  } catch {
    return null; // a row that no longer parses is treated as absent (fail closed)
  }
}

export async function upsertCatalogEntry(db: D1Database, entry: CatalogEntry, now: number): Promise<void> {
  if (!parseCatalogEntry(entry)) throw new ApiError('VALIDATION');
  try {
    await db
      .prepare(
        `INSERT INTO model_catalog (provider_id, model_id, capabilities_json, prompt_price_micro_usd,
           completion_price_micro_usd, retention_policy_json, checked_at, quarantined_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)
         ON CONFLICT (provider_id, model_id) DO UPDATE SET
           capabilities_json = excluded.capabilities_json,
           prompt_price_micro_usd = excluded.prompt_price_micro_usd,
           completion_price_micro_usd = excluded.completion_price_micro_usd,
           retention_policy_json = excluded.retention_policy_json,
           checked_at = excluded.checked_at,
           quarantined_at = excluded.quarantined_at,
           updated_at = excluded.updated_at`,
      )
      .bind(
        entry.provider_id,
        entry.model_id,
        JSON.stringify(entry.capabilities),
        entry.prompt_price,
        entry.completion_price,
        entry.retention === null ? null : JSON.stringify(entry.retention),
        entry.checked_at,
        entry.quarantined_at,
        now,
      )
      .run();
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

export async function readCatalogEntry(
  db: D1Database,
  providerId: CatalogProvider,
  modelId: string,
): Promise<CatalogEntry | null> {
  let row: Row | null;
  try {
    row = await db
      .prepare('SELECT * FROM model_catalog WHERE provider_id = ?1 AND model_id = ?2')
      .bind(providerId, modelId)
      .first<Row>();
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  return row ? toEntry(row) : null;
}

/** Takes a model out of routing at once (for example after a provider changes its terms). */
export async function quarantineCatalogEntry(
  db: D1Database,
  providerId: CatalogProvider,
  modelId: string,
  now: number,
): Promise<boolean> {
  try {
    const res = await db
      .prepare(
        `UPDATE model_catalog SET quarantined_at = ?3, updated_at = ?3
          WHERE provider_id = ?1 AND model_id = ?2 AND quarantined_at IS NULL`,
      )
      .bind(providerId, modelId, now)
      .run();
    return (res.meta.changes ?? 0) > 0;
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/** A missing or unreadable row is refused like an unknown one. */
export async function routableFromCatalog(
  db: D1Database,
  providerId: CatalogProvider,
  modelId: string,
  intent: { kind: 'free' | 'paid'; dataClass: DataClass; now: number },
): Promise<{ ok: true; entry: CatalogEntry } | { ok: false; reason: RoutableRefusal | 'not_in_catalog' }> {
  const entry = await readCatalogEntry(db, providerId, modelId);
  if (!entry) return { ok: false, reason: 'not_in_catalog' };
  const r = catalogRoutable(entry, intent);
  return r.ok ? { ok: true, entry } : r;
}
