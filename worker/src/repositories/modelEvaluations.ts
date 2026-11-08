/**
 * Evaluation results (T105; 05_Schema.md revision8, migration 0020). Stores one summary per
 * run and applies the quarantine rule (shared/router/evals.ts) to the model's catalog row.
 * Nothing here calls a provider; runs are produced by runEvaluation with an owner approval.
 */
import {
  shouldQuarantine,
  type EvalSet,
  type EvalSummary,
  type TaskClass,
} from '../../../shared/router/evals';
import { ApiError } from '../errors';
import type { CatalogProvider } from '../services/providers/catalogPolicy';
import { quarantineCatalogEntry } from './modelCatalog';

export interface EvaluationRow {
  id: string;
  provider_id: CatalogProvider;
  model_id: string;
  task_class: TaskClass;
  set_version: string;
  set_sha256: string;
  items: number;
  score: number;
  failures: number;
  provider_errors: number;
  p50_ms: number | null;
  p95_ms: number | null;
  failed_item_ids_json: string;
  approval_run_id: string;
  run_at: number;
  evidence_ref: string | null;
}

export async function recordEvaluation(
  db: D1Database,
  input: {
    id: string;
    providerId: CatalogProvider;
    modelId: string;
    set: EvalSet;
    setSha256: string;
    summary: EvalSummary;
    approvalRunId: string;
    runAt: number;
    evidenceRef?: string | null;
  },
): Promise<{ quarantined: boolean }> {
  const s = input.summary;
  try {
    await db
      .prepare(
        `INSERT INTO model_evaluations (id, provider_id, model_id, task_class, set_version, set_sha256, items,
           score, failures, provider_errors, p50_ms, p95_ms, failed_item_ids_json, approval_run_id, run_at, evidence_ref)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)`,
      )
      .bind(
        input.id,
        input.providerId,
        input.modelId,
        input.set.task_class,
        input.set.version,
        input.setSha256,
        input.set.items.length,
        s.score,
        s.failures,
        s.providerErrors,
        s.p50_ms,
        s.p95_ms,
        JSON.stringify(s.failedItemIds),
        input.approvalRunId,
        input.runAt,
        input.evidenceRef ?? null,
      )
      .run();
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
  const recent = await recentEvaluations(db, input.providerId, input.modelId, input.set.task_class, 2);
  const quarantine = shouldQuarantine(
    recent.map((r) => ({ failures: r.failures, providerErrors: r.provider_errors, items: r.items })),
  );
  if (quarantine) await quarantineCatalogEntry(db, input.providerId, input.modelId, input.runAt);
  return { quarantined: quarantine };
}

/** Newest first. */
export async function recentEvaluations(
  db: D1Database,
  providerId: CatalogProvider,
  modelId: string,
  taskClass: TaskClass,
  limit = 10,
): Promise<EvaluationRow[]> {
  try {
    const res = await db
      .prepare(
        `SELECT * FROM model_evaluations WHERE provider_id = ?1 AND model_id = ?2 AND task_class = ?3
          ORDER BY run_at DESC, id DESC LIMIT ?4`,
      )
      .bind(providerId, modelId, taskClass, Math.min(Math.max(1, limit), 50))
      .all<EvaluationRow>();
    return res.results;
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE');
  }
}
