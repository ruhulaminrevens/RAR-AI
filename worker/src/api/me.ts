import type { MeDto } from '../../../shared/contracts/settings';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { json } from '../http';
import { deletePhoto, photoVersion, readPhoto, savePhoto, setOwnName } from '../repositories/profile';
import { parseProfilePatch, parseProfilePhoto } from '../validation/profile';
import { readJsonBody } from './guards';
import type { RouteContext, RouteHandler } from './router';

/** base64 is 4/3 of the photo; the rest is the JSON around it. */
const PHOTO_BODY_MAX_BYTES = Math.ceil(LIMITS.profilePhotoMaxBytes / 3) * 4 + 256;

async function meDto({ env, ownerId, role }: RouteContext, name: string): Promise<MeDto> {
  const owner = role === 'owner';
  return {
    owner,
    role,
    display_name: name || (owner ? 'Owner' : ''),
    photo_version: await photoVersion(env.DB, ownerId),
  };
}

/** GET /api/v1/me — sanitized bootstrap; never returns the JWT, sub, email or internal IDs. */
export const getMe: RouteHandler = async (ctx) => json(await meDto(ctx, ctx.displayName));

/** PATCH /api/v1/me — the person changes their own name (T149). */
export const patchMe: RouteHandler = async (ctx) => {
  const parsed = parseProfilePatch(await readJsonBody(ctx.request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  await setOwnName(ctx.env.DB, ctx.ownerId, parsed.value.display_name);
  return json(await meDto(ctx, parsed.value.display_name));
};

/** GET /api/v1/me/photo — the person's own JPEG; `no-store` like every API response. */
export const getMyPhoto: RouteHandler = async ({ env, ownerId }) => {
  const jpeg = await readPhoto(env.DB, ownerId);
  if (!jpeg) throw new ApiError('NOT_FOUND');
  return new Response(jpeg, { headers: { 'content-type': 'image/jpeg' } });
};

/** PUT /api/v1/me/photo — replaces the photo. */
export const putMyPhoto: RouteHandler = async (ctx) => {
  const parsed = parseProfilePhoto(await readJsonBody(ctx.request, PHOTO_BODY_MAX_BYTES));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  await savePhoto(ctx.env.DB, ctx.ownerId, parsed.value, ctx.now());
  return json(await meDto(ctx, ctx.displayName));
};

/** DELETE /api/v1/me/photo — idempotent. */
export const removeMyPhoto: RouteHandler = async (ctx) => {
  await deletePhoto(ctx.env.DB, ctx.ownerId);
  return json(await meDto(ctx, ctx.displayName));
};
