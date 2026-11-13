/* global fetch, AbortSignal, setTimeout */
// Post-deploy smoke check for safe-deploy (T129; audit finding RAR-P1-01, 2026-11-13).
// Fail closed: the only answer that passes is the one the chosen topology produces — Cloudflare
// Access in front of the Worker redirecting an anonymous request for /api/v1/me to the
// configured team domain. Everything else (API data, a page, the Worker's own 401, 404, 5xx,
// a redirect elsewhere, a timeout or a DNS failure) is a failure or UNVERIFIED, never "OK".
// Pure logic plus one injected fetch, so the whole status matrix is unit-tested.

export const SMOKE_PATH = '/api/v1/me';
export const SMOKE_TIMEOUT_MS = 10_000;
export const SMOKE_ATTEMPTS = 3;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);

/**
 * @param {{status: number, location: string | null, body: string}} res
 * @param {{teamDomain: string}} expect  e.g. https://team.cloudflareaccess.com
 * @returns {{ok: boolean, code: string, message: string}}
 */
export function classifySmoke(res, expect) {
  let team;
  try {
    team = new URL(expect.teamDomain);
  } catch {
    return { ok: false, code: 'CONFIG', message: 'ACCESS_TEAM_DOMAIN in the config is not a valid address.' };
  }
  const { status } = res;
  if (REDIRECTS.has(status)) {
    let target;
    try {
      target = new URL(res.location ?? '');
    } catch {
      return {
        ok: false,
        code: 'REDIRECT_INVALID',
        message: `HTTP ${status} without a usable Location header.`,
      };
    }
    if (target.protocol === 'https:' && target.host === team.host) {
      return {
        ok: true,
        code: 'ACCESS_REDIRECT',
        message: `HTTP ${status} → Access sign-in at ${team.host}.`,
      };
    }
    return {
      ok: false,
      code: 'REDIRECT_ELSEWHERE',
      message: `HTTP ${status} redirects to ${target.host}, not to the Access team domain ${team.host}.`,
    };
  }
  if (status === 200) {
    return res.body.includes('"data"')
      ? {
          ok: false,
          code: 'API_OPEN',
          message: 'HTTP 200 with API data and no session — check the Access application NOW.',
        }
      : {
          ok: false,
          code: 'UNEXPECTED_200',
          message:
            'HTTP 200 without a session (a page or other content) — Access is not in front of the API.',
        };
  }
  if (status === 401 || status === 403) {
    return {
      ok: false,
      code: 'NO_ACCESS_REDIRECT',
      message: `HTTP ${status} instead of the Access sign-in redirect — the request may have reached the Worker without Access in front; check the Access application.`,
    };
  }
  if (status >= 500) {
    return {
      ok: false,
      code: 'SERVER_ERROR',
      message: `HTTP ${status} — the deployment is not answering correctly.`,
    };
  }
  return { ok: false, code: 'UNEXPECTED_STATUS', message: `HTTP ${status} is not an expected answer.` };
}

/**
 * Probes origin + SMOKE_PATH without a session. Network failures are retried, then reported as
 * UNVERIFIED (ok: false). A received HTTP answer is never retried into a pass.
 * @param {{origin: string, teamDomain: string, fetchImpl?: typeof fetch, attempts?: number,
 *          timeoutMs?: number, sleep?: (ms: number) => Promise<void>}} o
 * @returns {Promise<{ok: boolean, code: string, message: string, attempts: number}>}
 */
export async function runSmoke(o) {
  const fetchImpl = o.fetchImpl ?? fetch;
  const attempts = o.attempts ?? SMOKE_ATTEMPTS;
  const sleep = o.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  let last = 'no attempt made';
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const res = await fetchImpl(`${o.origin}${SMOKE_PATH}`, {
        redirect: 'manual',
        signal: AbortSignal.timeout(o.timeoutMs ?? SMOKE_TIMEOUT_MS),
      });
      const body = res.status === 200 ? (await res.text()).slice(0, 4096) : '';
      const verdict = classifySmoke(
        { status: res.status, location: res.headers.get('location'), body },
        { teamDomain: o.teamDomain },
      );
      // A 5xx right after a deploy can be transient: retry it, but it can only end as a failure
      // or as a real pass on a later attempt.
      if (!verdict.ok && verdict.code === 'SERVER_ERROR' && i < attempts) {
        last = verdict.message;
        await sleep(2000 * i);
        continue;
      }
      return { ...verdict, attempts: i };
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      last = name === 'TimeoutError' || name === 'AbortError' ? 'timed out' : 'network or DNS error';
      if (i < attempts) await sleep(2000 * i);
    }
  }
  return {
    ok: false,
    code: 'UNVERIFIED',
    message: `could not get an answer after ${attempts} attempts (${last}). The deployment is UNVERIFIED.`,
    attempts,
  };
}
