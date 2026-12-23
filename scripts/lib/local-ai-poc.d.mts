import type { EvalItem, EvalSet, ItemResult } from '../../shared/router/evals';

type FetchImpl = (url: string, init: RequestInit) => Promise<Response>;

export const ENGINE_ORIGIN: string;
export const MIN_OLLAMA_VERSION: string;
export const GIB: number;
export const CONTEXT_LADDER: number[];
export const MIN_CONTEXT: number;
export const MAX_OUTPUT_TOKENS: number;
export const FALLBACK_KV_BYTES_PER_TOKEN: number;
export const CANDIDATES: Readonly<Record<'L0' | 'L1' | 'L2' | 'L3' | 'L4', string[]>>;

export type Tier = 'L0' | 'L1' | 'L2' | 'L3' | 'L4';
export interface Hardware {
  platform: string;
  arch: string;
  totalRamBytes: number;
  gpuVramBytes: number | null;
}
export type EngineRefusal =
  'HOST_NOT_LOOPBACK' | 'EXTRA_ORIGINS' | 'CLOUD_NOT_DISABLED' | 'VERSION_UNKNOWN' | 'VERSION_TOO_OLD';

export function compareVersions(a: string, b: string): -1 | 0 | 1;
export function isLoopbackHost(value: string | undefined | null): boolean;
export function engineRefusals(o: {
  env: Record<string, string | undefined>;
  serverJson: { disable_ollama_cloud?: boolean } | null;
  version: string | null;
}): EngineRefusal[];
export function isRemoteModel(
  tag: string,
  show?: { remote_host?: string; remote_model?: string } | null,
): boolean;
export function fitBudget(hw: Hardware): { kind: 'gpu' | 'unified' | 'cpu'; budgetBytes: number };
export function suggestTier(hw: Hardware): Tier;
export function kvBytesPerToken(modelInfo: Record<string, unknown> | null | undefined): number | null;
export function planContext(o: {
  budgetBytes: number;
  modelBytes: number;
  kvBytes: number | null;
  freeDiskBytes?: number;
  downloaded: boolean;
}): { fits: boolean; reasons: ('MEMORY' | 'DISK')[]; numCtx: number | null; kvEstimated: boolean };

export interface EngineTiming {
  load_duration: number;
  prompt_eval_count: number;
  prompt_eval_duration: number;
  eval_count: number;
  eval_duration: number;
}
export function tokensPerSecond(r: Partial<EngineTiming> | null | undefined): number | null;
export function engineVersion(fetchImpl: FetchImpl): Promise<string | null>;
export function engineTags(fetchImpl: FetchImpl): Promise<{ name: string; model?: string; size: number }[]>;
export function engineShow(fetchImpl: FetchImpl, model: string): Promise<Record<string, unknown>>;
export function engineChat(
  fetchImpl: FetchImpl,
  o: { model: string; messages: { role: string; content: string }[]; numCtx: number; timeoutMs?: number },
): Promise<EngineTiming & { text: string }>;
export function engineFirstTokenMs(
  fetchImpl: FetchImpl,
  o: { model: string; prompt: string; numCtx: number; now: () => number; timeoutMs?: number },
): Promise<number | null>;
export const defaultFetch: FetchImpl;

export interface SetRow {
  version: string;
  score: number;
  scores: number[];
  p50_ms: number | null;
  p95_ms: number | null;
  failed_item_ids: string[];
  results: { id: string; passed: boolean | null }[];
}
export interface ModelRow {
  model: string;
  num_ctx: number;
  cold_load_ms: number | null;
  tokens_per_s: number | null;
  ttft_p95_ms: number | null;
  calls: number;
  errors: number;
  timeouts: number;
  sets: Partial<Record<'bangla_general' | 'technical', SetRow>>;
}
export function measureModel(o: {
  fetchImpl: FetchImpl;
  runEvaluation: (input: {
    set: EvalSet;
    provider_id: string;
    model_id: string;
    approval: unknown;
    now: () => number;
    dispatch: (item: EvalItem) => Promise<{ ok: boolean; text: string }>;
  }) => Promise<
    | {
        ok: true;
        results: ItemResult[];
        summary: { score: number; p50_ms: number | null; p95_ms: number | null; failedItemIds: string[] };
      }
    | { ok: false; refusal: string }
  >;
  sets: EvalSet[];
  model: string;
  numCtx: number;
  now: () => number;
  reps?: number;
  ttftItems?: number;
}): Promise<ModelRow>;

export interface Lines {
  bangla_quality: boolean | null;
  technical_quality: boolean | null;
  speed: boolean | null;
  first_token: boolean | null;
  cold_load: boolean | null;
  memory: boolean | null;
  stability: boolean | null;
}
export function passLines(
  row: ModelRow,
  o: {
    tier: Tier;
    baseline: Partial<Record<'bangla_general' | 'technical', number>> | null;
    freeRamAfterBytes: number | null;
  },
): Lines;
export function rankModels(
  rows: { model: string; lines: Lines; row: ModelRow }[],
): { rank: number; model: string; lines: Lines; row: ModelRow; passed: number; all_passed: boolean }[];
export function recommend(ranked: { model: string; lines: Lines; all_passed: boolean }[]): {
  code: 'a' | 'b' | 'c';
  model: string | null;
};
export function compareResults(
  a: { version: string; results: ItemResult[] },
  b: { version: string; results: ItemResult[] },
): {
  version: string;
  items: { id: string; a: boolean | null; b: boolean | null; a_ms: number; b_ms: number | null }[];
  passed_a: number;
  passed_b: number;
  only_a: string[];
  only_b: string[];
  winner: 'a' | 'b' | 'tie';
};
export function resultPathAllowed(
  outDir: string,
  repoRoot: string,
  resolve: (p: string) => string,
  sep: string,
): boolean;
