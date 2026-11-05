/** Strict member admin bodies (docs/04_TRD.md ADR11). Unknown fields are rejected. */
import type { MemberCreate, MemberDelete, MemberPatch, MemberStatus } from '../../../shared/contracts/admin';
import { LIMITS } from '../../../shared/limits';
import { nfc } from '../../../shared/validation/normalize';
import { normalizeEmail } from '../repositories/users';
import { hasOnlyKeys, isOneOf, isPlainObject, isRevision, type Parsed } from './common';
import { codePointLength, isSingleLine, isUuid } from './text';

const STATUSES: readonly MemberStatus[] = ['active', 'suspended'];

export function parseMemberName(value: unknown): Parsed<string> {
  if (typeof value !== 'string') return { ok: false };
  const name = nfc(value).trim();
  if (codePointLength(name) > LIMITS.memberNameMaxChars || !isSingleLine(name)) return { ok: false };
  return { ok: true, value: name };
}

function isDailyLimit(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= LIMITS.memberDailyLimitMax
  );
}

export function parseMemberCreate(body: unknown): Parsed<MemberCreate> {
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['id', 'email', 'display_name', 'daily_free_limit']))
    return { ok: false };
  if (!isUuid(body.id) || !isDailyLimit(body.daily_free_limit)) return { ok: false };
  const email = normalizeEmail(body.email);
  const name = parseMemberName(body.display_name ?? '');
  if (email === null || !name.ok) return { ok: false };
  return {
    ok: true,
    value: { id: body.id, email, display_name: name.value, daily_free_limit: body.daily_free_limit },
  };
}

export function parseMemberPatch(body: unknown): Parsed<MemberPatch> {
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['display_name', 'status', 'daily_free_limit', 'expected_revision']) ||
    !isRevision(body.expected_revision)
  )
    return { ok: false };
  const patch: MemberPatch = { expected_revision: body.expected_revision };
  if (body.display_name !== undefined) {
    const name = parseMemberName(body.display_name);
    if (!name.ok) return { ok: false };
    patch.display_name = name.value;
  }
  if (body.status !== undefined) {
    if (!isOneOf(body.status, STATUSES)) return { ok: false };
    patch.status = body.status;
  }
  if (body.daily_free_limit !== undefined) {
    if (!isDailyLimit(body.daily_free_limit)) return { ok: false };
    patch.daily_free_limit = body.daily_free_limit;
  }
  // An empty patch is not a change.
  if (Object.keys(patch).length === 1) return { ok: false };
  return { ok: true, value: patch };
}

export function parseMemberDelete(body: unknown): Parsed<MemberDelete> {
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['expected_revision', 'delete_data']) ||
    !isRevision(body.expected_revision) ||
    typeof body.delete_data !== 'boolean'
  )
    return { ok: false };
  return { ok: true, value: { expected_revision: body.expected_revision, delete_data: body.delete_data } };
}
