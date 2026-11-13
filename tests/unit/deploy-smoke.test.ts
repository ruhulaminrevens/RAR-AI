import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { classifySmoke, runSmoke } from '../../scripts/lib/deploy-smoke.mjs';

/** T129 — the post-deploy smoke check fails closed (audit finding RAR-P1-01). Synthetic only. */

const TEAM = 'https://example-team.cloudflareaccess.com';
const ORIGIN = 'https://rar-ai.example.workers.dev';
const login = `${TEAM}/cdn-cgi/access/login/rar-ai.example.workers.dev?kid=abc`;
const c = (status: number, location: string | null = null, body = '') =>
  classifySmoke({ status, location, body }, { teamDomain: TEAM });

describe('classifySmoke', () => {
  it('passes only a redirect to the configured Access team domain', () => {
    for (const status of [302, 303, 307])
      expect(c(status, login)).toMatchObject({ ok: true, code: 'ACCESS_REDIRECT' });
  });

  it('rejects every other answer', () => {
    const cases: [string, ReturnType<typeof c>, string][] = [
      ['200 with API data', c(200, null, '{"data":{"owner":true}}'), 'API_OPEN'],
      ['200 HTML page', c(200, null, '<!doctype html><title>RAR-AI</title>'), 'UNEXPECTED_200'],
      ['200 empty', c(200), 'UNEXPECTED_200'],
      ['401 from the Worker', c(401, null), 'NO_ACCESS_REDIRECT'],
      ['403', c(403, null), 'NO_ACCESS_REDIRECT'],
      ['404', c(404), 'UNEXPECTED_STATUS'],
      ['429', c(429), 'UNEXPECTED_STATUS'],
      ['500', c(500), 'SERVER_ERROR'],
      ['503', c(503), 'SERVER_ERROR'],
      ['redirect to another host', c(302, 'https://evil.example/login'), 'REDIRECT_ELSEWHERE'],
      [
        'redirect to a look-alike host',
        c(302, 'https://example-team.cloudflareaccess.com.evil.example/x'),
        'REDIRECT_ELSEWHERE',
      ],
      [
        'redirect to another team',
        c(302, 'https://other-team.cloudflareaccess.com/cdn-cgi/access/login'),
        'REDIRECT_ELSEWHERE',
      ],
      ['http redirect', c(302, login.replace('https:', 'http:')), 'REDIRECT_ELSEWHERE'],
      ['redirect without Location', c(302, null), 'REDIRECT_INVALID'],
      ['relative Location', c(302, '/login'), 'REDIRECT_INVALID'],
    ];
    for (const [name, verdict, code] of cases) {
      expect(verdict.ok, name).toBe(false);
      expect(verdict.code, name).toBe(code);
    }
    expect(
      classifySmoke({ status: 302, location: login, body: '' }, { teamDomain: 'not a url' }),
    ).toMatchObject({
      ok: false,
      code: 'CONFIG',
    });
  });
});

const res = (status: number, headers: Record<string, string> = {}, body = '') =>
  new Response(status === 204 || (status >= 300 && status < 400) ? null : body, { status, headers });

describe('runSmoke', () => {
  const base = { origin: ORIGIN, teamDomain: TEAM, sleep: async () => undefined };

  it('asks for /api/v1/me without following redirects and passes on the Access redirect', async () => {
    const seen: { url: string; redirect: unknown }[] = [];
    const r = await runSmoke({
      ...base,
      fetchImpl: async (url, init) => {
        seen.push({ url, redirect: init.redirect });
        return res(302, { location: login });
      },
    });
    expect(r).toMatchObject({ ok: true, attempts: 1 });
    expect(seen).toEqual([{ url: `${ORIGIN}/api/v1/me`, redirect: 'manual' }]);
  });

  it('timeouts and DNS errors end as UNVERIFIED after the retries, never as OK', async () => {
    let calls = 0;
    const timeout = await runSmoke({
      ...base,
      fetchImpl: async () => {
        calls += 1;
        throw Object.assign(new Error('The operation timed out'), { name: 'TimeoutError' });
      },
    });
    expect(timeout).toMatchObject({ ok: false, code: 'UNVERIFIED', attempts: 3 });
    expect(timeout.message).toContain('timed out');
    expect(calls).toBe(3);
    const dns = await runSmoke({
      ...base,
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    expect(dns).toMatchObject({ ok: false, code: 'UNVERIFIED' });
    expect(dns.message).toContain('network or DNS');
  });

  it('a network error followed by the right answer passes; a leak is never retried into a pass', async () => {
    let n = 0;
    const recovered = await runSmoke({
      ...base,
      fetchImpl: async () => {
        n += 1;
        if (n === 1) throw new TypeError('fetch failed');
        return res(302, { location: login });
      },
    });
    expect(recovered).toMatchObject({ ok: true, attempts: 2 });
    let m = 0;
    const leak = await runSmoke({
      ...base,
      fetchImpl: async () => {
        m += 1;
        return m === 1 ? res(200, {}, '{"data":{}}') : res(302, { location: login });
      },
    });
    expect(leak).toMatchObject({ ok: false, code: 'API_OPEN', attempts: 1 });
  });

  it('a 5xx is retried and stays a failure if it persists', async () => {
    let n = 0;
    const r = await runSmoke({
      ...base,
      fetchImpl: async () => {
        n += 1;
        return res(503);
      },
    });
    expect(r).toMatchObject({ ok: false, code: 'SERVER_ERROR', attempts: 3 });
    expect(n).toBe(3);
  });
});

describe('safe-deploy --smoke-only (the real script)', () => {
  it('exits 1 with UNVERIFIED when the host cannot be reached, and changes nothing', () => {
    mkdirSync('test-results', { recursive: true });
    const cfg = 'test-results/smoke-unreachable.jsonc';
    writeFileSync(
      cfg,
      JSON.stringify({ vars: { APP_ORIGIN: 'https://rar-ai-smoke-test.invalid', ACCESS_TEAM_DOMAIN: TEAM } }),
    );
    let status = 0;
    let output = '';
    try {
      execFileSync(process.execPath, ['scripts/safe-deploy.mjs', '--config', cfg, '--smoke-only'], {
        encoding: 'utf8',
        stdio: 'pipe',
        timeout: 60_000,
      });
    } catch (err) {
      const e = err as { status?: number; stderr?: string; stdout?: string };
      status = e.status ?? -1;
      output = `${e.stdout ?? ''}${e.stderr ?? ''}`;
    } finally {
      rmSync(cfg, { force: true });
    }
    expect(status).toBe(1);
    expect(output).toContain('smoke UNVERIFIED');
    expect(output).not.toContain('smoke OK');
  }, 70_000);

  it('refuses a config without the Access team domain', () => {
    mkdirSync('test-results', { recursive: true });
    const cfg = 'test-results/smoke-noteam.jsonc';
    writeFileSync(cfg, JSON.stringify({ vars: { APP_ORIGIN: 'https://rar-ai-smoke-test.invalid' } }));
    let status = 0;
    try {
      execFileSync(process.execPath, ['scripts/safe-deploy.mjs', '--config', cfg, '--smoke-only'], {
        stdio: 'pipe',
      });
    } catch (err) {
      status = (err as { status?: number }).status ?? -1;
    } finally {
      rmSync(cfg, { force: true });
    }
    expect(status).toBe(1);
  });
});
