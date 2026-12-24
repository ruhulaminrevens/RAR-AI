/* global fetch, AbortSignal, TextDecoder */
// AAB-005 — pure logic for the offline local AI proof of concept (docs/aab/AAB-005_OFFLINE_AI_POC_SPEC.md,
// docs/aab/D-AAB-02_LOCAL_AI_RUNTIME_ADR.md). No file, process or network access of its own: the
// engine is reached only through an injected fetch, so CI tests run with a fake engine and never a model.
//
// Four ideas adapted from the "uai" local-model installer (owner request 2026-12-24), without its
// uncensored models, curl|bash installer, automatic model refresh or public tunnel:
//   1. a fit budget from the hardware (fitBudget, planContext);
//   2. a context size (num_ctx) chosen from the memory left after the model loads;
//   3. a ranked list, ranked by RAR-AI's own T105 eval sets and the spec's pass lines (rankModels);
//   4. two models compared item by item on the same synthetic set (compareResults).

export const ENGINE_ORIGIN = 'http://127.0.0.1:11434';
export const MIN_OLLAMA_VERSION = '0.17.1'; // CVE-2026-7482 fixed in 0.17.1 (ADR section 10)
export const GIB = 1024 ** 3;
/** Context sizes the harness may set, largest first. 32K covers the Chat limit of 48,000 characters. */
export const CONTEXT_LADDER = [32768, 16384, 8192];
export const MIN_CONTEXT = 8192;
/** ADR section 6: a local call answers with at most 2,048 tokens. */
export const MAX_OUTPUT_TOKENS = 2048;
/** Used when /api/show does not give the layer and head counts: high on purpose, so a fit is never overstated. */
export const FALLBACK_KV_BYTES_PER_TOKEN = 256 * 1024;
const COMPUTE_BUFFER = 1 * GIB; // runtime buffers on top of the weights
const CONTEXT_HEADROOM = 1.5 * GIB; // kept free when the context size is chosen
const DISK_HEADROOM = 5 * GIB;

// ---------- engine settings (ADR section 2.3, spec section 6) ----------

/** Compares dotted versions numerically; a pre-release suffix such as "-rc1" is ignored. */
export function compareVersions(a, b) {
  const parse = (v) =>
    String(v)
      .trim()
      .replace(/^v/i, '')
      .split(/[-+]/)[0]
      .split('.')
      .map((n) => Number.parseInt(n, 10) || 0);
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? 0) - (y[i] ?? 0);
    if (d !== 0) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** OLLAMA_HOST unset or empty means the default 127.0.0.1. Anything that is not loopback is refused. */
export function isLoopbackHost(value) {
  if (value === undefined || value === null || String(value).trim() === '') return true;
  let host = String(value).trim();
  if (!/^[a-z]+:\/\//i.test(host)) host = `http://${host}`;
  let hostname;
  try {
    hostname = new URL(host).hostname.toLowerCase();
  } catch {
    return false;
  }
  return hostname === '127.0.0.1' || hostname === 'localhost' || hostname === '[::1]';
}

/**
 * The checks the harness makes before any model call. Each failing check is a refusal code; an
 * empty list means the engine may be used. `serverJson` is the parsed ~/.ollama/server.json or null.
 */
export function engineRefusals({ env, serverJson, version }) {
  const out = [];
  if (!isLoopbackHost(env.OLLAMA_HOST)) out.push('HOST_NOT_LOOPBACK');
  if (env.OLLAMA_ORIGINS && String(env.OLLAMA_ORIGINS).trim() !== '') out.push('EXTRA_ORIGINS');
  const cloudOff = env.OLLAMA_NO_CLOUD === '1' || (serverJson && serverJson.disable_ollama_cloud === true);
  if (!cloudOff) out.push('CLOUD_NOT_DISABLED');
  if (!version) out.push('VERSION_UNKNOWN');
  else if (compareVersions(version, MIN_OLLAMA_VERSION) < 0) out.push('VERSION_TOO_OLD');
  return out;
}

/** A tag that names a cloud model, or a show result that points to a remote host, is never used. */
export function isRemoteModel(tag, show) {
  if (/cloud/i.test(String(tag))) return true;
  if (show && (show.remote_host || show.remote_model)) return true;
  return false;
}

// ---------- hardware fit (idea 1) ----------

/**
 * How much memory a model may use. `hw`: { platform, arch, totalRamBytes, gpuVramBytes|null }.
 * A GPU gives its memory less what the desktop keeps (1 GiB on Windows, 0.5 GiB elsewhere);
 * Apple Silicon shares memory, so 75 % of RAM; without a GPU, 60 % of RAM.
 */
export function fitBudget(hw) {
  if (hw.gpuVramBytes && hw.gpuVramBytes > 0) {
    const reserve = hw.platform === 'win32' ? 1 * GIB : 0.5 * GIB;
    return { kind: 'gpu', budgetBytes: Math.max(0, hw.gpuVramBytes - reserve) };
  }
  if (hw.platform === 'darwin' && hw.arch === 'arm64') {
    return { kind: 'unified', budgetBytes: Math.floor(hw.totalRamBytes * 0.75) };
  }
  return { kind: 'cpu', budgetBytes: Math.floor(hw.totalRamBytes * 0.6) };
}

/** The ADR section 7 tier. The size bands are assumptions that AAB-005 measures. */
export function suggestTier(hw) {
  const ramGb = hw.totalRamBytes / GIB;
  const vram =
    hw.gpuVramBytes && hw.gpuVramBytes > 0
      ? hw.gpuVramBytes / GIB
      : hw.platform === 'darwin' && hw.arch === 'arm64'
        ? (hw.totalRamBytes * 0.75) / GIB
        : 0;
  if (vram >= 23.5) return 'L4';
  if (vram >= 11.5) return 'L3';
  if (vram >= 7.5) return 'L2';
  if (ramGb >= 15) return 'L1'; // a "16 GB" PC reports a little less than 16 GiB
  return 'L0';
}

/** Spec section 4: candidate tags per tier, to be verified on their official pages before a run. */
export const CANDIDATES = Object.freeze({
  L0: [],
  L1: ['qwen3:4b', 'gemma3:4b', 'llama3.2:3b'],
  L2: ['qwen3:8b', 'llama3.1:8b', 'qwen3.5:9b'],
  L3: ['gemma3:12b', 'qwen3:14b', 'phi4:14b'],
  L4: ['gemma3:27b', 'qwen3:32b', 'gpt-oss:20b'],
});

/**
 * Bytes of context memory per token, from /api/show `model_info`:
 * layers x KV heads x (key size + value size) x 2 bytes (f16 cache). Null when a field is missing.
 */
export function kvBytesPerToken(modelInfo) {
  if (!modelInfo || typeof modelInfo !== 'object') return null;
  const arch = modelInfo['general.architecture'];
  if (typeof arch !== 'string' || arch === '') return null;
  const num = (v) => {
    if (Array.isArray(v)) return v.length ? Math.max(...v.map(Number)) : NaN;
    return Number(v);
  };
  const layers = num(modelInfo[`${arch}.block_count`]);
  const heads = num(modelInfo[`${arch}.attention.head_count`]);
  const kvHeadsRaw = modelInfo[`${arch}.attention.head_count_kv`];
  const kvHeads = kvHeadsRaw === undefined ? heads : num(kvHeadsRaw);
  const embed = num(modelInfo[`${arch}.embedding_length`]);
  const keyRaw = modelInfo[`${arch}.attention.key_length`];
  const keyLen = keyRaw === undefined ? embed / heads : num(keyRaw);
  const valRaw = modelInfo[`${arch}.attention.value_length`];
  const valLen = valRaw === undefined ? keyLen : num(valRaw);
  const v = layers * kvHeads * (keyLen + valLen) * 2;
  return Number.isFinite(v) && v > 0 ? Math.ceil(v) : null;
}

// ---------- context size (idea 2) ----------

/**
 * Whether a model fits and which num_ctx to send with each call. A model fits when its file, the
 * compute buffers and the memory for 8K tokens fit the budget, and (if not yet downloaded) the disk
 * has its size plus 5 GiB free. num_ctx is the largest ladder step that still leaves 1.5 GiB.
 * The size goes in each request's `options`, so the harness never creates or changes a model.
 */
export function planContext({ budgetBytes, modelBytes, kvBytes, freeDiskBytes, downloaded }) {
  const kv = kvBytes && kvBytes > 0 ? kvBytes : FALLBACK_KV_BYTES_PER_TOKEN;
  const reasons = [];
  if (modelBytes + COMPUTE_BUFFER + kv * MIN_CONTEXT > budgetBytes) reasons.push('MEMORY');
  if (!downloaded && freeDiskBytes !== undefined && freeDiskBytes < modelBytes + DISK_HEADROOM)
    reasons.push('DISK');
  if (reasons.length) return { fits: false, reasons, numCtx: null, kvEstimated: !kvBytes };
  const room = budgetBytes - modelBytes - CONTEXT_HEADROOM;
  const numCtx = CONTEXT_LADDER.find((n) => kv * n <= room) ?? MIN_CONTEXT;
  return { fits: true, reasons, numCtx, kvEstimated: !kvBytes };
}

// ---------- engine calls (through an injected fetch) ----------

const NS = 1e9;

/** Generation speed from the engine's own fields; null when it gave none. */
export function tokensPerSecond(r) {
  if (!r || !r.eval_count || !r.eval_duration) return null;
  return r.eval_count / (r.eval_duration / NS);
}

async function engineJson(fetchImpl, path, init, timeoutMs) {
  const res = await fetchImpl(`${ENGINE_ORIGIN}${path}`, {
    ...init,
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok) throw new Error(`ENGINE_HTTP_${res.status}`);
  return res.json();
}

export function engineVersion(fetchImpl) {
  return engineJson(fetchImpl, '/api/version', { method: 'GET' }, 5000).then((j) => j.version ?? null);
}

export function engineTags(fetchImpl) {
  return engineJson(fetchImpl, '/api/tags', { method: 'GET' }, 10000).then((j) =>
    Array.isArray(j.models) ? j.models : [],
  );
}

export function engineShow(fetchImpl, model) {
  return engineJson(
    fetchImpl,
    '/api/show',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ model }) },
    10000,
  );
}

/** One non-streaming chat call. Returns the engine's text and timing fields only. */
export async function engineChat(fetchImpl, { model, messages, numCtx, timeoutMs = 180000 }) {
  const j = await engineJson(
    fetchImpl,
    '/api/chat',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        model,
        messages,
        stream: false,
        options: { num_ctx: numCtx, num_predict: MAX_OUTPUT_TOKENS },
      }),
    },
    timeoutMs,
  );
  return {
    text: (j.message && typeof j.message.content === 'string' ? j.message.content : '') || '',
    load_duration: j.load_duration ?? 0,
    prompt_eval_count: j.prompt_eval_count ?? 0,
    prompt_eval_duration: j.prompt_eval_duration ?? 0,
    eval_count: j.eval_count ?? 0,
    eval_duration: j.eval_duration ?? 0,
  };
}

/** Time to the first streamed chunk that carries text, in ms. The text itself is dropped. */
export async function engineFirstTokenMs(fetchImpl, { model, prompt, numCtx, now, timeoutMs = 60000 }) {
  const t0 = now();
  const res = await fetchImpl(`${ENGINE_ORIGIN}/api/chat`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      stream: true,
      options: { num_ctx: numCtx, num_predict: 64 },
    }),
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!res.ok || !res.body) throw new Error(`ENGINE_HTTP_${res.status}`);
  const reader = res.body.getReader();
  const dec = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return null;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n');
      buf = lines.pop() ?? '';
      for (const line of lines) {
        if (!line.trim()) continue;
        const j = JSON.parse(line);
        if (j.message && j.message.content) return Math.max(0, now() - t0);
      }
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

/** Used only when no fetch is injected (the CLI on the owner's PC). */
export const defaultFetch = (...a) => fetch(...a);

// ---------- measuring one model (spec section 5) ----------

/**
 * Runs both eval sets `reps` times on one model, after one unrecorded warm-up, and measures speed,
 * cold load and first-token time. `runEvaluation` and the sets come from shared/router/evals.ts.
 * The approval passed to runEvaluation is the owner's own command on their own PC for this run.
 * Answers are scored and dropped; only ids, pass/fail and numbers are returned.
 */
export async function measureModel({
  fetchImpl,
  runEvaluation,
  sets,
  model,
  numCtx,
  now,
  reps = 3,
  ttftItems = 5,
}) {
  const row = {
    model,
    num_ctx: numCtx,
    cold_load_ms: null,
    tokens_per_s: null,
    ttft_p95_ms: null,
    calls: 0,
    errors: 0,
    timeouts: 0,
    sets: {},
  };
  const speeds = [];
  const first = sets[0]?.items[0];
  if (first) {
    // Warm-up: loads the model; its load time is the cold load, its answer is not scored.
    try {
      row.calls++;
      const w = await engineChat(fetchImpl, {
        model,
        numCtx,
        messages: [{ role: 'user', content: first.prompt }],
      });
      row.cold_load_ms = Math.round(w.load_duration / 1e6);
    } catch (err) {
      row.errors++;
      if (err && err.name === 'TimeoutError') row.timeouts++;
    }
  }
  for (const set of sets) {
    const runs = [];
    for (let rep = 0; rep < reps; rep++) {
      const t = now();
      const approval = {
        run_id: `local-${t}-${rep}`,
        provider_id: 'local',
        model_id: model,
        set_version: set.version,
        max_calls: set.items.length,
        approved_at: t,
        expires_at: t + 3 * 3600 * 1000,
      };
      const out = await runEvaluation({
        set,
        provider_id: 'local',
        model_id: model,
        approval,
        now,
        dispatch: async (item) => {
          row.calls++;
          try {
            const r = await engineChat(fetchImpl, {
              model,
              numCtx,
              messages: [{ role: 'user', content: item.prompt }],
            });
            const s = tokensPerSecond(r);
            if (s !== null) speeds.push(s);
            return { ok: true, text: r.text };
          } catch (err) {
            row.errors++;
            if (err && err.name === 'TimeoutError') row.timeouts++;
            return { ok: false, text: '' };
          }
        },
      });
      if (!out.ok) throw new Error(`EVAL_REFUSED_${out.refusal}`);
      runs.push({ summary: out.summary, results: out.results.map(({ id, passed }) => ({ id, passed })) });
    }
    const scores = runs.map((r) => r.summary.score);
    row.sets[set.task_class] = {
      version: set.version,
      score: Math.min(...scores), // the weakest of the runs, so a lucky run does not lift a model
      scores,
      p50_ms: runs.at(-1)?.summary.p50_ms ?? null,
      p95_ms: runs.at(-1)?.summary.p95_ms ?? null,
      failed_item_ids: runs.at(-1)?.summary.failedItemIds ?? [],
      results: runs.at(-1)?.results ?? [],
    };
  }
  if (speeds.length)
    row.tokens_per_s = Math.round((speeds.reduce((a, b) => a + b, 0) / speeds.length) * 10) / 10;
  const ttfts = [];
  for (const item of (sets[0]?.items ?? []).slice(0, ttftItems)) {
    try {
      row.calls++;
      const ms = await engineFirstTokenMs(fetchImpl, { model, prompt: item.prompt, numCtx, now });
      if (ms !== null) ttfts.push(ms);
    } catch (err) {
      row.errors++;
      if (err && err.name === 'TimeoutError') row.timeouts++;
    }
  }
  if (ttfts.length) {
    const sorted = [...ttfts].sort((a, b) => a - b);
    row.ttft_p95_ms = sorted[Math.max(1, Math.ceil(0.95 * sorted.length)) - 1];
  }
  return row;
}

// ---------- pass lines and ranking (idea 3) ----------

/**
 * Spec section 5 pass lines. Each line is true, false or null (not measured).
 * `baseline`: the best free cloud score per task class from the latest T105 record, or null.
 */
export function passLines(row, { tier, baseline, freeRamAfterBytes }) {
  const quality = (cls) => {
    const s = row.sets[cls]?.score;
    if (s === undefined || s === null) return null;
    const b = baseline && baseline[cls];
    return b ? s * 10 >= b * 7 : s >= 600;
  };
  const minSpeed = tier === 'L1' ? 5 : 8;
  return {
    bangla_quality: quality('bangla_general'),
    technical_quality: quality('technical'),
    speed: row.tokens_per_s === null ? null : row.tokens_per_s >= minSpeed,
    first_token: row.ttft_p95_ms === null ? null : row.ttft_p95_ms <= 4000,
    cold_load: row.cold_load_ms === null ? null : row.cold_load_ms <= 60000,
    memory:
      freeRamAfterBytes === null || freeRamAfterBytes === undefined ? null : freeRamAfterBytes >= 4 * GIB,
    stability: row.calls === 0 ? null : row.timeouts * 60 <= row.calls && row.errors - row.timeouts === 0,
  };
}

/**
 * Ranks measured models: more pass lines first, then Bangla score, technical score, speed.
 * Rows are { model, lines, row }. Unmeasured lines count as not passed.
 */
export function rankModels(rows) {
  const passed = (l) => Object.values(l).filter((v) => v === true).length;
  return [...rows]
    .sort(
      (a, b) =>
        passed(b.lines) - passed(a.lines) ||
        (b.row.sets.bangla_general?.score ?? -1) - (a.row.sets.bangla_general?.score ?? -1) ||
        (b.row.sets.technical?.score ?? -1) - (a.row.sets.technical?.score ?? -1) ||
        (b.row.tokens_per_s ?? -1) - (a.row.tokens_per_s ?? -1) ||
        a.model.localeCompare(b.model),
    )
    .map((r, i) => ({
      rank: i + 1,
      ...r,
      passed: passed(r.lines),
      all_passed: Object.values(r.lines).every((v) => v === true),
    }));
}

/** The spec section 9 recommendation from the ranked list: a, b or c. */
export function recommend(ranked) {
  const top = ranked[0];
  if (!top) return { code: 'c', model: null };
  if (top.all_passed) return { code: 'a', model: top.model };
  const usable = top.lines.speed === true && top.lines.stability === true;
  if (usable && (top.lines.bangla_quality === true || top.lines.technical_quality === true))
    return { code: 'b', model: top.model };
  return { code: 'c', model: null };
}

// ---------- compare (idea 4) ----------

/** Item-by-item comparison of two runs of the same set version: pass/fail and latency only. */
export function compareResults(a, b) {
  if (a.version !== b.version) throw new Error('SET_VERSION_MISMATCH');
  const byId = new Map(b.results.map((r) => [r.id, r]));
  const items = a.results.map((ra) => {
    const rb = byId.get(ra.id);
    return {
      id: ra.id,
      a: ra.passed,
      b: rb ? rb.passed : null,
      a_ms: ra.latencyMs,
      b_ms: rb ? rb.latencyMs : null,
    };
  });
  const count = (k) => items.filter((i) => i[k] === true).length;
  const onlyA = items.filter((i) => i.a === true && i.b !== true).map((i) => i.id);
  const onlyB = items.filter((i) => i.b === true && i.a !== true).map((i) => i.id);
  const winner = count('a') === count('b') ? 'tie' : count('a') > count('b') ? 'a' : 'b';
  return {
    version: a.version,
    items,
    passed_a: count('a'),
    passed_b: count('b'),
    only_a: onlyA,
    only_b: onlyB,
    winner,
  };
}

// ---------- result file (spec section 6) ----------

/**
 * Refuses to write the result file inside the repository. Paths are compared after resolving,
 * so `out` may be relative to the caller's folder.
 */
export function resultPathAllowed(outDir, repoRoot, resolve, sep) {
  const o = resolve(outDir);
  const r = resolve(repoRoot);
  return !(o === r || o.startsWith(r + sep));
}
