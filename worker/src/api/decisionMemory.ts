import {
  DECISION_OUTCOMES,
  MAX_FEEDBACK,
  normalizeDecisionText,
  prepareDecision,
} from '../../../shared/decision/workspace';
import { detectSecrets } from '../../../shared/router/dataClass';
import { ApiError } from '../errors';
import { json } from '../http';
import { deleteDecision, listDecisions, saveDecision, updateDecision } from '../repositories/decisionMemory';
import { isPlainObject, hasOnlyKeys, isOneOf, isRevision } from '../validation/common';
import { isUuid } from '../validation/text';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

export const getDecisionMemory: RouteHandler = async ({ env, ownerId }) =>
  json(await listDecisions(env.DB, ownerId));
export const postDecisionMemory: RouteHandler = async ({ env, ownerId, request, now }) => {
  const body = await readJsonBody(request);
  if (!isPlainObject(body) || !hasOnlyKeys(body, ['id', 'draft']) || !isUuid(body.id))
    throw new ApiError('VALIDATION');
  const parsed = prepareDecision(body.draft);
  if (!parsed.ok) throw new ApiError(parsed.code);
  const saved = await saveDecision(env.DB, ownerId, body.id, parsed.draft, parsed.result, now());
  return json(saved.record, saved.created ? 201 : 200);
};
export const patchDecisionMemory: RouteHandler = async ({ env, ownerId, request, params, now }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  const body = await readJsonBody(request);
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['outcome', 'feedback', 'expected_revision']) ||
    !isOneOf(body.outcome, DECISION_OUTCOMES) ||
    !isRevision(body.expected_revision)
  )
    throw new ApiError('VALIDATION');
  const feedback = normalizeDecisionText(body.feedback, MAX_FEEDBACK, true);
  if (feedback === null) throw new ApiError('VALIDATION');
  if (detectSecrets(feedback).length) throw new ApiError('MEMORY_SECRET');
  return json(
    await updateDecision(
      env.DB,
      ownerId,
      params.id,
      { outcome: body.outcome, feedback, expected_revision: body.expected_revision },
      now(),
    ),
  );
};
export const removeDecisionMemory: RouteHandler = async ({ env, ownerId, request, params }) => {
  if (!isUuid(params.id)) throw new ApiError('NOT_FOUND');
  const body = await readJsonBody(request);
  if (
    !isPlainObject(body) ||
    !hasOnlyKeys(body, ['expected_revision']) ||
    !isRevision(body.expected_revision)
  )
    throw new ApiError('VALIDATION');
  return json(await deleteDecision(env.DB, ownerId, params.id, body.expected_revision));
};
