import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { apiBase, checkCi, classifyChecks, repoFromRemote } from '../../scripts/lib/ci-gate.mjs';

/** T130 — deploy only a commit whose GitHub CI passed (audit finding RAR-P1-02). Synthetic only. */

const SHA = 'a'.repeat(40);
const REPO = 'example-owner/example-repo';
type Run = { name: string; status: string; conclusion: string | null };
const run = (name: string, conclusion: string | null = 'success', status = 'completed'): Run => ({
  name,
  status,
  conclusion,
});
const body = (runs: Run[], total = runs.length) => ({ total_count: total, check_runs: runs });

describe('repoFromRemote', () => {
  it('reads owner/repo from https and ssh remotes and rejects others', () => {
    expect(repoFromRemote('https://github.com/example-owner/example-repo')).toBe(REPO);
    expect(repoFromRemote('https://github.com/example-owner/example-repo.git\n')).toBe(REPO);
    expect(repoFromRemote('git@github.com:example-owner/example-repo.git')).toBe(REPO);
    expect(repoFromRemote('https://gitlab.com/example-owner/example-repo')).toBeNull();
    expect(repoFromRemote('not a url')).toBeNull();
  });
});

describe('classifyChecks', () => {
  it('passes only when every run finished, none failed and verify succeeded', () => {
    expect(classifyChecks(body([run('verify')]))).toMatchObject({ ok: true, code: 'CI_PASSED' });
    expect(classifyChecks(body([run('verify'), run('lint-extra', 'skipped')]))).toMatchObject({ ok: true });
  });

  it('refuses every other state', () => {
    const cases: [string, ReturnType<typeof classifyChecks>, string][] = [
      ['no runs', classifyChecks(body([])), 'MISSING'],
      ['verify absent', classifyChecks(body([run('other')])), 'MISSING'],
      ['verify running', classifyChecks(body([run('verify', null, 'in_progress')])), 'PENDING'],
      ['verify queued', classifyChecks(body([run('verify', null, 'queued')])), 'PENDING'],
      ['verify failed', classifyChecks(body([run('verify', 'failure')])), 'FAILED'],
      ['verify cancelled', classifyChecks(body([run('verify', 'cancelled')])), 'FAILED'],
      ['verify timed out', classifyChecks(body([run('verify', 'timed_out')])), 'FAILED'],
      ['verify skipped', classifyChecks(body([run('verify', 'skipped')])), 'FAILED'],
      ['other job failed', classifyChecks(body([run('verify'), run('codeql', 'failure')])), 'FAILED'],
      ['action required', classifyChecks(body([run('verify', 'action_required')])), 'FAILED'],
      ['partial list', classifyChecks(body([run('verify')], 120)), 'UNVERIFIED'],
      ['garbage', classifyChecks({} as never), 'UNVERIFIED'],
    ];
    for (const [name, verdict, code] of cases) {
      expect(verdict.ok, name).toBe(false);
      expect(verdict.code, name).toBe(code);
    }
  });
});

describe('checkCi', () => {
  const json = (status: number, b: unknown) =>
    new Response(JSON.stringify(b), { status, headers: { 'content-type': 'application/json' } });

  it('asks the check-runs endpoint for the exact commit and passes on green CI', async () => {
    const seen: string[] = [];
    const r = await checkCi({
      repo: REPO,
      sha: SHA,
      base: 'https://api.example.test',
      fetchImpl: async (url) => {
        seen.push(url);
        return json(200, body([run('verify')]));
      },
    });
    expect(r).toMatchObject({ ok: true });
    expect(seen).toEqual([`https://api.example.test/repos/${REPO}/commits/${SHA}/check-runs?per_page=100`]);
  });

  it('fails closed on network errors, limits, unknown commits and unreadable answers', async () => {
    const cases: [Promise<Awaited<ReturnType<typeof checkCi>>>, string][] = [
      [
        checkCi({
          repo: REPO,
          sha: SHA,
          fetchImpl: async () => {
            throw new TypeError('fetch failed');
          },
        }),
        'UNVERIFIED',
      ],
      [
        checkCi({
          repo: REPO,
          sha: SHA,
          fetchImpl: async () => {
            throw Object.assign(new Error('timeout'), { name: 'TimeoutError' });
          },
        }),
        'UNVERIFIED',
      ],
      [checkCi({ repo: REPO, sha: SHA, fetchImpl: async () => json(403, {}) }), 'UNVERIFIED'],
      [checkCi({ repo: REPO, sha: SHA, fetchImpl: async () => json(429, {}) }), 'UNVERIFIED'],
      [checkCi({ repo: REPO, sha: SHA, fetchImpl: async () => json(500, {}) }), 'UNVERIFIED'],
      [checkCi({ repo: REPO, sha: SHA, fetchImpl: async () => json(404, {}) }), 'MISSING'],
      [
        checkCi({ repo: REPO, sha: SHA, fetchImpl: async () => new Response('<html>', { status: 200 }) }),
        'UNVERIFIED',
      ],
      [checkCi({ repo: REPO, sha: SHA, fetchImpl: async () => json(200, body([])) }), 'MISSING'],
      [
        checkCi({ repo: REPO, sha: 'abc', fetchImpl: async () => json(200, body([run('verify')])) }),
        'CONFIG',
      ],
      [
        checkCi({ repo: 'bad repo', sha: SHA, fetchImpl: async () => json(200, body([run('verify')])) }),
        'CONFIG',
      ],
    ];
    for (const [p, code] of cases) {
      const r = await p;
      expect(r.ok).toBe(false);
      expect(r.code).toBe(code);
    }
  });

  it('only a loopback test server may replace the GitHub API', () => {
    const prev = process.env.RAR_CI_GATE_TEST_API;
    try {
      process.env.RAR_CI_GATE_TEST_API = 'https://evil.example';
      expect(apiBase()).toBe('https://api.github.com');
      process.env.RAR_CI_GATE_TEST_API = 'http://127.0.0.1:4000';
      expect(apiBase()).toBe('http://127.0.0.1:4000');
    } finally {
      if (prev === undefined) delete process.env.RAR_CI_GATE_TEST_API;
      else process.env.RAR_CI_GATE_TEST_API = prev;
    }
  });
});

describe('safe-deploy --ci-only (the real script)', () => {
  const exec = promisify(execFile);
  const cfg = 'test-results/ci-gate.jsonc';

  async function runScript(answer: { status: number; body: unknown }) {
    const server = createServer((_req, res) => {
      res.writeHead(answer.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(answer.body));
    });
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const port = (server.address() as AddressInfo).port;
    mkdirSync('test-results', { recursive: true });
    writeFileSync(cfg, JSON.stringify({ vars: {} }));
    try {
      const out = await exec(process.execPath, ['scripts/safe-deploy.mjs', '--config', cfg, '--ci-only'], {
        encoding: 'utf8',
        env: { ...process.env, RAR_CI_GATE_TEST_API: `http://127.0.0.1:${port}` },
        timeout: 30_000,
      });
      return { status: 0, output: out.stdout + out.stderr };
    } catch (err) {
      const e = err as { code?: number; stdout?: string; stderr?: string };
      return { status: e.code ?? -1, output: `${e.stdout ?? ''}${e.stderr ?? ''}` };
    } finally {
      rmSync(cfg, { force: true });
      server.close();
    }
  }

  it('exits 0 only on green CI and 1 on red, pending or missing CI', async () => {
    const green = await runScript({ status: 200, body: body([run('verify')]) });
    expect(green.status).toBe(0);
    expect(green.output).toContain('CI passed');
    for (const b of [
      body([run('verify', 'failure')]),
      body([run('verify', null, 'in_progress')]),
      body([]),
    ]) {
      const r = await runScript({ status: 200, body: b });
      expect(r.status).toBe(1);
      expect(r.output).toContain('STOPPED — CI gate');
      expect(r.output).not.toContain('CI passed');
    }
  }, 60_000);
});
