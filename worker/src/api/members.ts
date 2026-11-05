/**
 * Owner-only member admin API (docs/04_TRD.md ADR11, R33). The router rejects
 * members with 403 before these handlers run. Responses carry email, name,
 * status, limits, counts and dates only — never anybody's conversations,
 * memories or attachments.
 */
import type { MemberList } from '../../../shared/contracts/admin';
import { LIMITS } from '../../../shared/limits';
import { ApiError } from '../errors';
import { json } from '../http';
import {
  assignedLimits,
  createMember,
  listMembers,
  removeMember as deleteMember,
  updateMember,
} from '../repositories/members';
import { dailyLimit } from '../services/quota';
import { isUuid } from '../validation/text';
import { parseMemberCreate, parseMemberDelete, parseMemberPatch } from '../validation/members';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/**
 * Account free pool per UTC day. Until T90 adds the owner-adjustable account
 * setting this is the configured OpenRouter day cap (DAILY_ATTEMPT_LIMIT ≤ 45).
 */
function freePool(env: { DAILY_ATTEMPT_LIMIT: string }): number {
  return dailyLimit(env.DAILY_ATTEMPT_LIMIT);
}

function memberParam(value: string | undefined): string {
  if (!isUuid(value)) throw new ApiError('NOT_FOUND');
  return value;
}

/** GET /api/v1/admin/members -> {members, pool}. */
export const getMembers: RouteHandler = async ({ env, now }) => {
  const pool = freePool(env);
  const [members, assigned] = [await listMembers(env.DB, now()), await assignedLimits(env.DB)];
  const body: MemberList = {
    members,
    pool: {
      daily_pool: pool,
      assigned,
      owner_reserve: Math.max(0, pool - assigned),
      max_members: LIMITS.maxMembers,
    },
  };
  return json(body);
};

/** POST /api/v1/admin/members {id, email, display_name, daily_free_limit} -> 201 member (200 on an identical retry). */
export const postMember: RouteHandler = async ({ request, env, now }) => {
  const parsed = parseMemberCreate(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const { member, created } = await createMember(env.DB, parsed.value, freePool(env), now());
  return json(member, created ? 201 : 200);
};

/** PATCH /api/v1/admin/members/:id {display_name?, status?, daily_free_limit?, expected_revision}. */
export const patchMember: RouteHandler = async ({ request, env, params, now }) => {
  const id = memberParam(params.id);
  const parsed = parseMemberPatch(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  return json(await updateMember(env.DB, id, parsed.value, freePool(env), now()));
};

/** DELETE /api/v1/admin/members/:id {expected_revision, delete_data} -> {deleted: true} or the suspended member. */
export const removeMember: RouteHandler = async ({ request, env, params, now }) => {
  const id = memberParam(params.id);
  const parsed = parseMemberDelete(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const result = await deleteMember(
    env.DB,
    id,
    parsed.value.expected_revision,
    parsed.value.delete_data,
    now(),
  );
  return json('deleted' in result ? result : result.member);
};
