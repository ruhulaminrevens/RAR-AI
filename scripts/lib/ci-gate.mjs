/* global fetch, AbortSignal */
// Pre-deploy CI gate for safe-deploy (T130; audit finding RAR-P1-02, 2026-11-13).
// Fail closed: a commit may be deployed only when GitHub reports that every check run on it has
// finished, none failed, and the required CI job ("verify" in .github/workflows/ci.yml) succeeded.
// No check runs, a pending run, a failed or cancelled run, an unreadable answer, a rate limit or a
// network error all refuse the deploy. Reads the public REST API without a token (the repository
// is public); nothing secret is sent or printed. Pure logic plus one injected fetch.

export const REQUIRED_CHECKS = ['verify'];
export const CI_TIMEOUT_MS = 10_000;
export const CI_API_BASE = 'https://api.github.com';

const PASSING = new Set(['success', 'skipped', 'neutral']);

/**
 * Reads "owner/repo" from a GitHub remote URL (https or ssh form).
 * @param {string} url
 * @returns {string | null}
 */
export function repoFromRemote(url) {
  const m = /github\.com[/:]([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+?)(?:\.git)?\/?$/.exec(url.trim());
  return m ? `${m[1]}/${m[2]}` : null;
}

/**
 * @param {{total_count?: number, check_runs?: {name: string, status: string, conclusion: string | null}[]}} body
 * @returns {{ok: boolean, code: string, message: string}}
 */
export function classifyChecks(body) {
  const runs = Array.isArray(body?.check_runs) ? body.check_runs : null;
  if (!runs) return { ok: false, code: 'UNVERIFIED', message: 'GitHub returned no readable check-run list.' };
  if (typeof body.total_count === 'number' && body.total_count > runs.length) {
    return {
      ok: false,
      code: 'UNVERIFIED',
      message: `GitHub listed ${runs.length} of ${body.total_count} check runs; cannot judge a partial list.`,
    };
  }
  if (runs.length === 0) {
    return {
      ok: false,
      code: 'MISSING',
      message: 'no CI check runs exist for this commit. Push it and wait for CI.',
    };
  }
  const pending = runs.filter((r) => r.status !== 'completed').map((r) => r.name);
  if (pending.length > 0) {
    return {
      ok: false,
      code: 'PENDING',
      message: `CI is still running (${pending.join(', ')}). Wait for it to finish.`,
    };
  }
  const failed = runs
    .filter((r) => !PASSING.has(String(r.conclusion)))
    .map((r) => `${r.name}: ${r.conclusion}`);
  if (failed.length > 0) {
    return { ok: false, code: 'FAILED', message: `CI did not pass (${failed.join(', ')}).` };
  }
  for (const name of REQUIRED_CHECKS) {
    const hits = runs.filter((r) => r.name === name);
    if (hits.length === 0) {
      return {
        ok: false,
        code: 'MISSING',
        message: `the required CI job "${name}" has not run on this commit.`,
      };
    }
    if (!hits.every((r) => r.conclusion === 'success')) {
      return { ok: false, code: 'FAILED', message: `the required CI job "${name}" did not succeed.` };
    }
  }
  return {
    ok: true,
    code: 'CI_PASSED',
    message: `${runs.length} check run(s) passed, including ${REQUIRED_CHECKS.join(', ')}.`,
  };
}

/**
 * The API base can be pointed at a loopback test server only (process test); anything else is
 * ignored so the gate always asks GitHub itself.
 * @returns {string}
 */
export function apiBase() {
  const override = process.env.RAR_CI_GATE_TEST_API;
  return override && /^http:\/\/127\.0\.0\.1:\d+$/.test(override) ? override : CI_API_BASE;
}

/**
 * @param {{repo: string, sha: string, fetchImpl?: typeof fetch, timeoutMs?: number, base?: string}} o
 * @returns {Promise<{ok: boolean, code: string, message: string}>}
 */
export async function checkCi(o) {
  if (!/^[A-Za-z0-9-]+\/[A-Za-z0-9._-]+$/.test(o.repo) || !/^[0-9a-f]{40}$/.test(o.sha)) {
    return { ok: false, code: 'CONFIG', message: 'repository or commit id is not valid.' };
  }
  const fetchImpl = o.fetchImpl ?? fetch;
  const url = `${o.base ?? apiBase()}/repos/${o.repo}/commits/${o.sha}/check-runs?per_page=100`;
  let res;
  try {
    res = await fetchImpl(url, {
      headers: { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' },
      signal: AbortSignal.timeout(o.timeoutMs ?? CI_TIMEOUT_MS),
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : '';
    const why = name === 'TimeoutError' || name === 'AbortError' ? 'timed out' : 'network or DNS error';
    return { ok: false, code: 'UNVERIFIED', message: `could not reach GitHub (${why}).` };
  }
  if (res.status === 403 || res.status === 429) {
    return {
      ok: false,
      code: 'UNVERIFIED',
      message: `GitHub refused the request (HTTP ${res.status}, likely the hourly limit). Try again later.`,
    };
  }
  if (res.status === 404) {
    return { ok: false, code: 'MISSING', message: 'GitHub does not know this commit. Push it first.' };
  }
  if (res.status !== 200) {
    return { ok: false, code: 'UNVERIFIED', message: `GitHub answered HTTP ${res.status}.` };
  }
  let body;
  try {
    body = await res.json();
  } catch {
    return { ok: false, code: 'UNVERIFIED', message: 'GitHub answer was not readable JSON.' };
  }
  return classifyChecks(body);
}
