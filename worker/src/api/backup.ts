import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { parseBackup } from '../../../shared/validation/backup';
import { json } from '../http';
import { exportSnapshot, importBackup } from '../repositories/backup';
import { readJsonBody } from './guards';
import { utcDayLabel } from '../services/quota';
import type { RouteHandler } from './router';

/**
 * GET /api/v1/export -> the backup document itself (not wrapped in {data}) as a
 * JSON attachment, so the same file can be imported unchanged.
 */
export const getExport: RouteHandler = async ({ env, ownerId, now }) => {
  const t = now();
  const doc = await exportSnapshot(env.DB, ownerId, t);
  const bytes = new TextEncoder().encode(JSON.stringify(doc));
  if (bytes.byteLength > LIMITS.importMaxBytes) throw new ApiError('EXPORT_TOO_LARGE');
  return new Response(bytes, {
    status: 200,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="rar-ai-backup-${utcDayLabel(t)}.json"`,
    },
  });
};

/**
 * POST /api/v1/import -> {imported_conversations, imported_turns, settings_applied}.
 * All or nothing; never replaces history; makes no provider requests.
 */
export const postImport: RouteHandler = async ({ request, env, ownerId, now }) => {
  const t = now();
  const parsed = parseBackup(await readJsonBody(request, LIMITS.importMaxBytes), t);
  if (!parsed.ok) throw new ApiError('VALIDATION');
  return json(await importBackup(env.DB, ownerId, parsed.value, t));
};
