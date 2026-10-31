import type { MemoryProfileResult } from '../../../shared/contracts/memory';
import { ApiError } from '../errors';
import { json } from '../http';
import { createNote, deleteNote, listMemories, putProfile, updateNote } from '../repositories/memories';
import {
  parseExpectedRevision,
  parseNoteCreate,
  parseNoteUpdate,
  parseProfilePut,
} from '../validation/memory';
import { isUuid } from '../validation/text';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/** GET /api/v1/memories -> profile, notes (newest first), enabled flag and usage. */
export const getMemories: RouteHandler = async ({ env, ownerId }) =>
  json(await listMemories(env.DB, ownerId));

/** POST /api/v1/memories {id, text} -> 201 note; identical replay -> 200; caps -> 409 MEMORY_LIMIT. */
export const postMemory: RouteHandler = async ({ request, env, ownerId, now }) => {
  const parsed = parseNoteCreate(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const { note, created } = await createNote(env.DB, ownerId, parsed.value, now());
  return json(note, created ? 201 : 200);
};

/** PATCH /api/v1/memories/:id {text, expected_revision} -> note with revision + 1. */
export const patchMemory: RouteHandler = async ({ request, env, ownerId, params, now }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  const parsed = parseNoteUpdate(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  return json(await updateNote(env.DB, ownerId, params.id, parsed.value, now()));
};

/** DELETE /api/v1/memories/:id {expected_revision} -> {deleted: true}. */
export const removeMemory: RouteHandler = async ({ request, env, ownerId, params }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  const parsed = parseExpectedRevision(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  await deleteNote(env.DB, ownerId, params.id, parsed.value.expectedRevision);
  return json({ deleted: true });
};

/** PUT /api/v1/memories/profile {text, expected_revision} -> {profile}; empty text clears it. */
export const putMemoryProfile: RouteHandler = async ({ request, env, ownerId, now }) => {
  const parsed = parseProfilePut(await readJsonBody(request));
  if (!parsed.ok) throw new ApiError('VALIDATION');
  const body: MemoryProfileResult = { profile: await putProfile(env.DB, ownerId, parsed.value, now()) };
  return json(body);
};
