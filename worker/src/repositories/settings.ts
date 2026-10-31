import type { Locale, SettingsDto, Theme } from '../../../shared/contracts/settings';
import { ApiError } from '../errors';

interface SettingsRow {
  theme: Theme;
  locale: Locale;
  memory_enabled: number;
  revision: number;
}

function toDto(row: SettingsRow): SettingsDto {
  return {
    theme: row.theme,
    locale: row.locale,
    memory_enabled: row.memory_enabled === 1,
    revision: row.revision,
  };
}

async function guarded<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof ApiError) throw err;
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}

/** Reads the owner's settings. The row is created by provisioning, so absence is a storage fault. */
export function getSettings(db: D1Database, ownerId: string): Promise<SettingsDto> {
  return guarded(async () => {
    const row = await db
      .prepare('SELECT theme, locale, memory_enabled, revision FROM settings WHERE owner_id = ?1')
      .bind(ownerId)
      .first<SettingsRow>();
    if (!row) throw new ApiError('STORAGE_UNAVAILABLE');
    return toDto(row);
  });
}

/**
 * Revision compare-and-set (docs/05_Schema.md). Exactly one of two concurrent
 * writers with the same expected revision wins; the loser gets REVISION_CONFLICT
 * and nothing is written.
 */
export function updateSettings(
  db: D1Database,
  ownerId: string,
  patch: { theme: Theme; locale: Locale; memoryEnabled?: boolean; expectedRevision: number },
  now: number,
): Promise<SettingsDto> {
  return guarded(async () => {
    const row = await db
      .prepare(
        `UPDATE settings SET theme = ?2, locale = ?3, memory_enabled = COALESCE(?6, memory_enabled),
                revision = revision + 1, updated_at = ?4
          WHERE owner_id = ?1 AND revision = ?5
          RETURNING theme, locale, memory_enabled, revision`,
      )
      .bind(
        ownerId,
        patch.theme,
        patch.locale,
        now,
        patch.expectedRevision,
        patch.memoryEnabled === undefined ? null : patch.memoryEnabled ? 1 : 0,
      )
      .first<SettingsRow>();
    if (row) return toDto(row);
    // Zero rows: either a stale revision or a missing row (never public signup/creation here).
    await getSettings(db, ownerId);
    throw new ApiError('REVISION_CONFLICT');
  });
}
