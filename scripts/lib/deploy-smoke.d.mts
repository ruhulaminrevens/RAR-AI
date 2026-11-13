export const SMOKE_PATH: string;
export const SMOKE_TIMEOUT_MS: number;
export const SMOKE_ATTEMPTS: number;
export interface SmokeVerdict {
  ok: boolean;
  code: string;
  message: string;
}
export function classifySmoke(
  res: { status: number; location: string | null; body: string },
  expect: { teamDomain: string },
): SmokeVerdict;
export function runSmoke(o: {
  origin: string;
  teamDomain: string;
  fetchImpl?: (url: string, init: RequestInit) => Promise<Response>;
  attempts?: number;
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
}): Promise<SmokeVerdict & { attempts: number }>;
