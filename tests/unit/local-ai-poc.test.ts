import { describe, expect, it } from 'vitest';
import {
  CONTEXT_LADDER,
  ENGINE_ORIGIN,
  FALLBACK_KV_BYTES_PER_TOKEN,
  GIB,
  compareResults,
  compareVersions,
  engineChat,
  engineRefusals,
  fitBudget,
  isLoopbackHost,
  isRemoteModel,
  kvBytesPerToken,
  measureModel,
  passLines,
  planContext,
  rankModels,
  recommend,
  resultPathAllowed,
  suggestTier,
  tokensPerSecond,
  type ModelRow,
} from '../../scripts/lib/local-ai-poc.mjs';
import { runEvaluation, type EvalSet } from '../../shared/router/evals';
import { EVAL_SETS } from '../../shared/router/evalSets';
import { posix } from 'node:path';

// AAB-005: the local AI PoC harness with a fake engine. No model runs in CI and nothing leaves the process.

const BN = EVAL_SETS['bangla_general.v1'] as EvalSet;
const TE = EVAL_SETS['technical.v1'] as EvalSet;
const LLAMA_8B_INFO = {
  'general.architecture': 'llama',
  'llama.block_count': 32,
  'llama.attention.head_count': 32,
  'llama.attention.head_count_kv': 8,
  'llama.embedding_length': 4096,
};

type Call = { url: string; init: RequestInit };

/** A fake Ollama: answers every chat with `answer(prompt)` and records each request. */
function fakeEngine(answer: (prompt: string) => string, opts: { failEvery?: number } = {}) {
  const calls: Call[] = [];
  let n = 0;
  const fetchImpl = async (url: string, init: RequestInit): Promise<Response> => {
    calls.push({ url, init });
    const body = JSON.parse(String(init.body ?? '{}')) as {
      stream?: boolean;
      messages?: { content: string }[];
    };
    if (url.endsWith('/api/chat')) {
      n++;
      if (opts.failEvery && n % opts.failEvery === 0) return new Response('{}', { status: 500 });
      const prompt = body.messages?.at(-1)?.content ?? '';
      if (body.stream) return new Response(`${JSON.stringify({ message: { content: 'x' } })}\n`);
      return Response.json({
        message: { role: 'assistant', content: answer(prompt) },
        load_duration: 3e9,
        eval_count: 100,
        eval_duration: 5e9,
      });
    }
    return new Response('{}', { status: 404 });
  };
  return { fetchImpl, calls };
}

describe('engine settings', () => {
  it('compares versions numerically', () => {
    expect(compareVersions('0.17.1', '0.17.1')).toBe(0);
    expect(compareVersions('0.17.0', '0.17.1')).toBe(-1);
    expect(compareVersions('v0.40.21', '0.17.1')).toBe(1);
    expect(compareVersions('0.9.0', '0.17.1')).toBe(-1);
  });

  it('accepts only loopback hosts', () => {
    expect(isLoopbackHost(undefined)).toBe(true);
    expect(isLoopbackHost('127.0.0.1:11434')).toBe(true);
    expect(isLoopbackHost('http://localhost:11434')).toBe(true);
    expect(isLoopbackHost('0.0.0.0')).toBe(false);
    expect(isLoopbackHost('192.168.1.5:11434')).toBe(false);
    expect(isLoopbackHost('http://127.0.0.1.evil.test')).toBe(false);
  });

  it('refuses a cloud-enabled, exposed or old engine', () => {
    expect(engineRefusals({ env: { OLLAMA_NO_CLOUD: '1' }, serverJson: null, version: '0.40.0' })).toEqual(
      [],
    );
    expect(
      engineRefusals({ env: {}, serverJson: { disable_ollama_cloud: true }, version: '0.17.1' }),
    ).toEqual([]);
    expect(
      engineRefusals({
        env: { OLLAMA_HOST: '0.0.0.0', OLLAMA_ORIGINS: '*' },
        serverJson: null,
        version: '0.17.0',
      }),
    ).toEqual(['HOST_NOT_LOOPBACK', 'EXTRA_ORIGINS', 'CLOUD_NOT_DISABLED', 'VERSION_TOO_OLD']);
    expect(engineRefusals({ env: { OLLAMA_NO_CLOUD: '1' }, serverJson: null, version: null })).toEqual([
      'VERSION_UNKNOWN',
    ]);
  });

  it('refuses cloud and remote models', () => {
    expect(isRemoteModel('gpt-oss:120b-cloud')).toBe(true);
    expect(isRemoteModel('qwen3:8b', { remote_host: 'https://ollama.com' })).toBe(true);
    expect(isRemoteModel('qwen3:8b', {})).toBe(false);
  });
});

describe('hardware fit', () => {
  it('takes the budget from the GPU, unified memory or RAM', () => {
    const base = { arch: 'x64', totalRamBytes: 32 * GIB };
    expect(fitBudget({ ...base, platform: 'win32', gpuVramBytes: 12 * GIB })).toEqual({
      kind: 'gpu',
      budgetBytes: 11 * GIB,
    });
    expect(fitBudget({ ...base, platform: 'linux', gpuVramBytes: 8 * GIB }).budgetBytes).toBe(7.5 * GIB);
    expect(
      fitBudget({ platform: 'darwin', arch: 'arm64', totalRamBytes: 16 * GIB, gpuVramBytes: null }),
    ).toEqual({
      kind: 'unified',
      budgetBytes: 12 * GIB,
    });
    expect(fitBudget({ ...base, platform: 'win32', gpuVramBytes: null })).toEqual({
      kind: 'cpu',
      budgetBytes: Math.floor(32 * GIB * 0.6),
    });
  });

  it('suggests the ADR tier', () => {
    const pc = (ram: number, vram: number | null) => ({
      platform: 'win32',
      arch: 'x64',
      totalRamBytes: ram * GIB,
      gpuVramBytes: vram === null ? null : vram * GIB,
    });
    expect(suggestTier(pc(8, null))).toBe('L0');
    expect(suggestTier(pc(15.7, null))).toBe('L1');
    expect(suggestTier(pc(16, 8))).toBe('L2');
    expect(suggestTier(pc(32, 12))).toBe('L3');
    expect(suggestTier(pc(64, 24))).toBe('L4');
  });

  it('works out context memory per token from model info', () => {
    // 32 layers x 8 KV heads x (128 + 128) x 2 bytes = 128 KiB per token
    expect(kvBytesPerToken(LLAMA_8B_INFO)).toBe(131072);
    expect(kvBytesPerToken({ 'general.architecture': 'llama' })).toBeNull();
    expect(kvBytesPerToken(null)).toBeNull();
    expect(kvBytesPerToken({ ...LLAMA_8B_INFO, 'llama.attention.head_count_kv': [4, 8, 8] })).toBe(131072);
  });
});

describe('context size', () => {
  const kv = 131072;

  it('chooses the largest num_ctx that leaves room', () => {
    expect(
      planContext({ budgetBytes: 11 * GIB, modelBytes: 5 * GIB, kvBytes: kv, downloaded: true }),
    ).toEqual({ fits: true, reasons: [], numCtx: 32768, kvEstimated: false });
    // 6 GiB budget, 4.5 GiB model: 0 GiB after the 1.5 GiB headroom, but 8K fits with the 1 GiB buffer
    expect(
      planContext({ budgetBytes: 6.6 * GIB, modelBytes: 4.5 * GIB, kvBytes: kv, downloaded: true }).numCtx,
    ).toBe(8192);
    expect(
      planContext({ budgetBytes: 8 * GIB, modelBytes: 4.5 * GIB, kvBytes: kv, downloaded: true }).numCtx,
    ).toBe(16384);
    expect(CONTEXT_LADDER[0]).toBe(32768);
  });

  it('says why a model does not fit', () => {
    expect(
      planContext({ budgetBytes: 4 * GIB, modelBytes: 4 * GIB, kvBytes: kv, downloaded: true }),
    ).toMatchObject({
      fits: false,
      reasons: ['MEMORY'],
      numCtx: null,
    });
    expect(
      planContext({
        budgetBytes: 20 * GIB,
        modelBytes: 5 * GIB,
        kvBytes: kv,
        freeDiskBytes: 8 * GIB,
        downloaded: false,
      }),
    ).toMatchObject({ fits: false, reasons: ['DISK'] });
    // already downloaded: free disk does not matter
    expect(
      planContext({
        budgetBytes: 20 * GIB,
        modelBytes: 5 * GIB,
        kvBytes: kv,
        freeDiskBytes: 1 * GIB,
        downloaded: true,
      }).fits,
    ).toBe(true);
  });

  it('estimates high when the model info is missing', () => {
    const p = planContext({ budgetBytes: 11 * GIB, modelBytes: 5 * GIB, kvBytes: null, downloaded: true });
    expect(p.kvEstimated).toBe(true);
    expect(FALLBACK_KV_BYTES_PER_TOKEN * (p.numCtx ?? 0)).toBeLessThanOrEqual(11 * GIB - 5 * GIB - 1.5 * GIB);
  });
});

describe('engine calls', () => {
  it('sends num_ctx per request, refuses redirects and talks only to loopback', async () => {
    const eng = fakeEngine(() => 'ok');
    const r = await engineChat(eng.fetchImpl, {
      model: 'qwen3:8b',
      numCtx: 16384,
      messages: [{ role: 'user', content: 'synthetic' }],
    });
    expect(r.text).toBe('ok');
    const [call] = eng.calls;
    expect(call?.url).toBe(`${ENGINE_ORIGIN}/api/chat`);
    expect(call?.init.redirect).toBe('error');
    const sent = JSON.parse(String(call?.init.body)) as { options: { num_ctx: number; num_predict: number } };
    expect(sent.options).toEqual({ num_ctx: 16384, num_predict: 2048 });
    expect(tokensPerSecond(r)).toBe(20);
    expect(tokensPerSecond({ eval_count: 0, eval_duration: 0 })).toBeNull();
  });
});

describe('measuring and ranking', () => {
  let t = 0;
  const now = () => (t += 5);

  it('scores both sets, keeps no answer text and passes the measured lines', async () => {
    const eng = fakeEngine(() => 'হ্যাঁ');
    const row = await measureModel({
      fetchImpl: eng.fetchImpl,
      runEvaluation,
      sets: [BN, TE],
      model: 'qwen3:8b',
      numCtx: 8192,
      now,
      reps: 2,
    });
    expect(row.calls).toBe(1 + 2 * 20 + 2 * 20 + 5);
    expect(row.errors).toBe(0);
    expect(row.cold_load_ms).toBe(3000);
    expect(row.tokens_per_s).toBe(20);
    expect(row.ttft_p95_ms).not.toBeNull();
    expect(row.sets.bangla_general?.scores).toHaveLength(2);
    expect(row.sets.bangla_general?.results.find((r) => r.id === 'bn01-yes')?.passed).toBe(true);
    expect(JSON.stringify(row)).not.toContain('হ্যাঁ');
    const lines = passLines(row, { tier: 'L2', baseline: null, freeRamAfterBytes: 6 * GIB });
    expect(lines).toMatchObject({
      speed: true,
      first_token: true,
      cold_load: true,
      memory: true,
      stability: true,
    });
    expect(lines.bangla_quality).toBe(false); // two right answers out of 20 (100/1000) is below 600/1000
  });

  it('counts failed calls against stability', async () => {
    const eng = fakeEngine(() => 'x', { failEvery: 4 });
    const row = await measureModel({
      fetchImpl: eng.fetchImpl,
      runEvaluation,
      sets: [BN],
      model: 'm',
      numCtx: 8192,
      now,
      reps: 1,
    });
    expect(row.errors).toBeGreaterThan(0);
    expect(passLines(row, { tier: 'L2', baseline: null, freeRamAfterBytes: null }).stability).toBe(false);
  });

  const row = (model: string, bn: number, te: number, tps: number): ModelRow => ({
    model,
    num_ctx: 8192,
    cold_load_ms: 1000,
    tokens_per_s: tps,
    ttft_p95_ms: 500,
    calls: 90,
    errors: 0,
    timeouts: 0,
    sets: {
      bangla_general: {
        version: 'bangla_general.v1',
        score: bn,
        scores: [bn],
        p50_ms: 1,
        p95_ms: 2,
        failed_item_ids: [],
        results: [],
      },
      technical: {
        version: 'technical.v1',
        score: te,
        scores: [te],
        p50_ms: 1,
        p95_ms: 2,
        failed_item_ids: [],
        results: [],
      },
    },
  });

  it('uses 70 % of the cloud baseline when there is one', () => {
    const r = row('m', 600, 600, 10);
    expect(
      passLines(r, { tier: 'L2', baseline: { bangla_general: 900 }, freeRamAfterBytes: null }).bangla_quality,
    ).toBe(false);
    expect(
      passLines(r, { tier: 'L2', baseline: { bangla_general: 800 }, freeRamAfterBytes: null }).bangla_quality,
    ).toBe(true);
    expect(passLines(row('m', 0, 0, 6), { tier: 'L1', baseline: null, freeRamAfterBytes: null }).speed).toBe(
      true,
    );
    expect(passLines(row('m', 0, 0, 6), { tier: 'L2', baseline: null, freeRamAfterBytes: null }).speed).toBe(
      false,
    );
  });

  it('ranks by lines passed, then Bangla, technical and speed, and recommends', () => {
    const mk = (r: ModelRow) => ({
      model: r.model,
      row: r,
      lines: passLines(r, { tier: 'L2', baseline: null, freeRamAfterBytes: 8 * GIB }),
    });
    const ranked = rankModels([
      mk(row('slow', 900, 900, 3)),
      mk(row('good', 700, 650, 12)),
      mk(row('better', 800, 650, 12)),
    ]);
    expect(ranked.map((r) => r.model)).toEqual(['better', 'good', 'slow']);
    expect(ranked[0]?.all_passed).toBe(true);
    expect(recommend(ranked)).toEqual({ code: 'a', model: 'better' });
    const weak = rankModels([mk(row('narrow', 700, 100, 12))]);
    expect(recommend(weak)).toEqual({ code: 'b', model: 'narrow' });
    expect(recommend(rankModels([mk(row('none', 100, 100, 2))]))).toEqual({ code: 'c', model: null });
    expect(recommend([])).toEqual({ code: 'c', model: null });
  });
});

describe('compare', () => {
  it('compares two runs item by item', () => {
    const a = {
      version: 'bangla_general.v1',
      results: [
        { id: 'x', passed: true, failedChecks: [], latencyMs: 10 },
        { id: 'y', passed: false, failedChecks: [0], latencyMs: 12 },
      ],
    };
    const b = {
      version: 'bangla_general.v1',
      results: [
        { id: 'x', passed: true, failedChecks: [], latencyMs: 20 },
        { id: 'y', passed: true, failedChecks: [], latencyMs: 22 },
      ],
    };
    const c = compareResults(a, b);
    expect(c).toMatchObject({ passed_a: 1, passed_b: 2, only_b: ['y'], only_a: [], winner: 'b' });
    expect(() => compareResults(a, { ...b, version: 'technical.v1' })).toThrow('SET_VERSION_MISMATCH');
  });
});

describe('result file', () => {
  it('is never written inside the repository', () => {
    const r = (p: string) => posix.resolve('/home/me', p);
    expect(resultPathAllowed('/home/me/rar-ai/out', '/home/me/rar-ai', r, '/')).toBe(false);
    expect(resultPathAllowed('/home/me/rar-ai', '/home/me/rar-ai', r, '/')).toBe(false);
    expect(resultPathAllowed('/home/me/rar-ai-poc', '/home/me/rar-ai', r, '/')).toBe(true);
    expect(resultPathAllowed('rar-ai/x', '/home/me/rar-ai', r, '/')).toBe(false);
  });
});
