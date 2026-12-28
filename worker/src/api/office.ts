import { sha256Hex } from '../../../shared/crypto';
import {
  collectTallyRequestTexts,
  reconcileTallyAndCashBook,
  TALLY_BODY_MAX_BYTES,
  TallyValidationError,
  validateTallyReconcileRequest,
  type TallyReconcileResponse,
} from '../../../shared/office/tallyBridge';
import { detectAll } from '../../../shared/router/secretGuard';
import { ApiError } from '../errors';
import { json } from '../http';
import { readJsonBody } from './guards';
import type { RouteHandler } from './router';

/**
 * POST /api/v1/admin/office/tally-reconcile (T169):
 * Owner-only, same-origin, read-only Tally XML + Cash Book CSV reconciliation & BOM wastage audit.
 * - P3 secret guard runs BEFORE parsing or computing (422 P3_BLOCKED, never echoes matched text).
 * - SHA-256 source binding over raw XML, CSV, and canonical BOM inputs.
 * - Zero D1 queries/mutations, zero AI calls, posting locked.
 */
export const postTallyReconcile: RouteHandler = async ({ request, now }) => {
  const raw = await readJsonBody(request, TALLY_BODY_MAX_BYTES);
  const input = validateTallyReconcileRequest(raw);
  if (!input) throw new ApiError('VALIDATION');

  const findings = detectAll(collectTallyRequestTexts(input));
  if (findings.length > 0) {
    throw new ApiError('P3_BLOCKED');
  }

  let core;
  try {
    core = reconcileTallyAndCashBook(input);
  } catch (err) {
    if (err instanceof TallyValidationError) {
      throw new ApiError('VALIDATION');
    }
    throw err;
  }

  const bomCanonical = JSON.stringify(input.bom_rows ?? []);
  const [tallyXmlSha, cashbookCsvSha, bomSha] = await Promise.all([
    sha256Hex(input.tally_xml),
    sha256Hex(input.cashbook_csv),
    sha256Hex(bomCanonical),
  ]);
  const bundleSha = await sha256Hex(JSON.stringify([tallyXmlSha, cashbookCsvSha, bomSha]));

  const response: TallyReconcileResponse = {
    ...core,
    source_binding: {
      tally_xml_sha256: tallyXmlSha,
      cashbook_csv_sha256: cashbookCsvSha,
      bom_sha256: bomSha,
      bundle_sha256: bundleSha,
      computed_at: now(),
    },
  };

  return json(response);
};
