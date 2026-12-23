import type { ProfilePatch } from '../../../shared/contracts/settings';
import { LIMITS } from '../../../shared/limits';
import { decodeJpegDataUrl } from './attachments';
import { hasOnlyKeys, isPlainObject, type Parsed } from './common';
import { parseMemberName } from './members';

/** PATCH /api/v1/me body: a one-line name of 1–60 characters. Role, email and limits are never accepted. */
export function parseProfilePatch(body: unknown): Parsed<ProfilePatch> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['display_name'])) return { ok: false };
  const name = parseMemberName(body.display_name);
  if (!name.ok || name.value === '') return { ok: false };
  return { ok: true, value: { display_name: name.value } };
}

/** PUT /api/v1/me/photo body: one JPEG data URL of at most 64 KiB (the browser sends a 256px square). */
export function parseProfilePhoto(body: unknown): Parsed<Uint8Array> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['data_url']) || typeof body.data_url !== 'string')
    return { ok: false };
  const jpeg = decodeJpegDataUrl(body.data_url);
  if (!jpeg || jpeg.length > LIMITS.profilePhotoMaxBytes) return { ok: false };
  return { ok: true, value: jpeg };
}
