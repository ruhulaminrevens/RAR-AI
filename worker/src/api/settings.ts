import { ApiError } from '../errors';
import { json } from '../http';
import { getSettings, updateSettings } from '../repositories/settings';
import { parseSettingsPatch } from '../validation/settings';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/** GET /api/v1/settings -> {theme, locale, memory_enabled, revision}. */
export const readSettings: RouteHandler = async ({ env, ownerId }) => {
  return json(await getSettings(env.DB, ownerId));
};

/** PATCH /api/v1/settings -> same object with revision + 1, or 409 REVISION_CONFLICT. */
export const patchSettings: RouteHandler = async ({ request, env, ownerId, now }) => {
  const parsed = parseSettingsPatch(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const { theme, locale, memory_enabled, expected_revision } = parsed.value;
  return json(
    await updateSettings(
      env.DB,
      ownerId,
      {
        theme,
        locale,
        expectedRevision: expected_revision,
        ...(memory_enabled === undefined ? {} : { memoryEnabled: memory_enabled }),
      },
      now(),
    ),
  );
};
