export const REQUIRED_CHECKS: string[];
export const CI_TIMEOUT_MS: number;
export const CI_API_BASE: string;
export interface CiVerdict {
  ok: boolean;
  code: string;
  message: string;
}
export function repoFromRemote(url: string): string | null;
export function classifyChecks(body: {
  total_count?: number;
  check_runs?: { name: string; status: string; conclusion: string | null }[];
}): CiVerdict;
export function apiBase(): string;
export function checkCi(o: {
  repo: string;
  sha: string;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  timeoutMs?: number;
  base?: string;
}): Promise<CiVerdict>;
