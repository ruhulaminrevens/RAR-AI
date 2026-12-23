#!/usr/bin/env node
/* global setInterval, clearInterval */
// AAB-005 — offline local AI proof of concept harness (docs/aab/AAB-005_OFFLINE_AI_POC_SPEC.md).
// Runs on the owner's own PC against the owner's own Ollama install. It changes nothing in the app,
// D1, the Worker or the companion, never pulls or creates a model, and talks only to
// http://127.0.0.1:11434 with redirects refused. Needs Node 22.18 or newer (it reads the T105 eval
// sets, which are TypeScript files).
//
//   node scripts/local-ai-poc.mjs probe                         hardware, fit budget, tier, candidates
//   node scripts/local-ai-poc.mjs check                         engine settings and version
//   node scripts/local-ai-poc.mjs list                          downloaded models: fits or not, num_ctx
//   node scripts/local-ai-poc.mjs fit <tag> [--size-gb 5.2]     one model (not yet downloaded: give its size)
//   node scripts/local-ai-poc.mjs run --models a,b [--out DIR] [--baseline-bn 850 --baseline-tech 800] [--reps 3]
//   node scripts/local-ai-poc.mjs compare --models a,b [--set bangla_general.v1]
//   node scripts/local-ai-poc.mjs chat --model <tag>            offline chat smoke; stores nothing
//
// The result file (run) holds metrics, tags, digests, tier and versions only: no prompts or answers.
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { createInterface } from 'node:readline/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  CANDIDATES,
  GIB,
  MIN_OLLAMA_VERSION,
  compareResults,
  defaultFetch,
  engineChat,
  engineRefusals,
  engineShow,
  engineTags,
  engineVersion,
  fitBudget,
  isRemoteModel,
  kvBytesPerToken,
  measureModel,
  passLines,
  planContext,
  rankModels,
  recommend,
  resultPathAllowed,
  suggestTier,
} from './lib/local-ai-poc.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const say = (s) => console.log(`local-ai-poc: ${s}`);
const fail = (s) => {
  console.error(`local-ai-poc: ${s}`);
  process.exit(1);
};
const gb = (b) => (b / GIB).toFixed(1);

function args(argv) {
  const out = { _: [] };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const k = a.slice(2);
      const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true';
      out[k] = v;
    } else out._.push(a);
  }
  return out;
}

function quiet(file, argv) {
  try {
    return execFileSync(file, argv, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 15000,
    });
  } catch {
    return null;
  }
}

// ---------- probe ----------

function gpuVram() {
  const smi = quiet('nvidia-smi', ['--query-gpu=name,memory.total', '--format=csv,noheader,nounits']);
  if (smi) {
    const rows = smi
      .trim()
      .split(/\r?\n/)
      .map((l) => l.split(',').map((s) => s.trim()));
    const best = rows
      .map(([name, mib]) => ({ name, bytes: Number(mib) * 1024 * 1024 }))
      .sort((a, b) => b.bytes - a.bytes)[0];
    if (best && best.bytes > 0) return { ...best, source: 'nvidia-smi' };
  }
  if (process.platform === 'win32') {
    // Win32_VideoController reports at most 4 GiB, so it names the GPU but its size is not used.
    const ps = quiet('powershell', [
      '-NoProfile',
      '-Command',
      'Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name',
    ]);
    if (ps && ps.trim())
      return { name: ps.trim().split(/\r?\n/)[0], bytes: null, source: 'windows (size not reliable)' };
  }
  return { name: null, bytes: null, source: 'none' };
}

function modelsDir() {
  return process.env.OLLAMA_MODELS || join(os.homedir(), '.ollama', 'models');
}

function freeDisk(dir) {
  let d = dir;
  while (d && !fs.existsSync(d)) d = dirname(d) === d ? null : dirname(d);
  try {
    const s = fs.statfsSync(d || os.homedir());
    return s.bavail * s.bsize;
  } catch {
    return null;
  }
}

function hardware() {
  const gpu = gpuVram();
  return {
    platform: process.platform,
    arch: process.arch,
    cpus: os.cpus().length,
    totalRamBytes: os.totalmem(),
    freeRamBytes: os.freemem(),
    gpuName: gpu.name,
    gpuVramBytes: gpu.bytes,
    gpuSource: gpu.source,
    freeDiskBytes: freeDisk(modelsDir()),
  };
}

function cmdProbe() {
  const hw = hardware();
  const budget = fitBudget(hw);
  const tier = suggestTier(hw);
  say(`os: ${hw.platform} ${hw.arch}, ${hw.cpus} CPU threads`);
  say(`RAM: ${gb(hw.totalRamBytes)} GiB total, ${gb(hw.freeRamBytes)} GiB free`);
  say(
    `GPU: ${hw.gpuName ?? 'none found'}${hw.gpuVramBytes ? `, ${gb(hw.gpuVramBytes)} GiB` : ''} (${hw.gpuSource})`,
  );
  say(
    `model disk (${modelsDir()}): ${hw.freeDiskBytes === null ? 'unknown' : `${gb(hw.freeDiskBytes)} GiB free`}`,
  );
  say(`fit budget: ${gb(budget.budgetBytes)} GiB (${budget.kind})`);
  say(`suggested tier: ${tier}`);
  if (tier === 'L0')
    say('this PC is below the daily-use tier (ADR section 7); tests only, with a model of 3B or less');
  else say(`candidates to verify on their official pages before pulling: ${CANDIDATES[tier].join(', ')}`);
  if (hw.freeDiskBytes !== null && hw.freeDiskBytes < 40 * GIB)
    say('note: the spec asks for at least 40 GiB free for models');
  return { hw, budget, tier };
}

// ---------- check ----------

function serverJson() {
  try {
    return JSON.parse(fs.readFileSync(join(os.homedir(), '.ollama', 'server.json'), 'utf8'));
  } catch {
    return null;
  }
}

async function engineState() {
  let version = null;
  try {
    version = await engineVersion(defaultFetch);
  } catch {
    version = null;
  }
  const refusals = engineRefusals({ env: process.env, serverJson: serverJson(), version });
  return { version, refusals };
}

async function cmdCheck({ exitOnFail = true } = {}) {
  const st = await engineState();
  say(`engine version: ${st.version ?? 'not reachable on 127.0.0.1:11434'} (minimum ${MIN_OLLAMA_VERSION})`);
  if (st.refusals.length === 0) say('engine checks: all passed');
  else {
    const why = {
      HOST_NOT_LOOPBACK: 'OLLAMA_HOST points away from this PC; unset it or set 127.0.0.1',
      EXTRA_ORIGINS: 'OLLAMA_ORIGINS is set; remove it',
      CLOUD_NOT_DISABLED:
        'cloud is not off; set OLLAMA_NO_CLOUD=1 or "disable_ollama_cloud": true in ~/.ollama/server.json',
      VERSION_UNKNOWN: 'the engine did not answer; is Ollama running?',
      VERSION_TOO_OLD: `update Ollama to ${MIN_OLLAMA_VERSION} or newer`,
    };
    for (const r of st.refusals) say(`refused: ${r}: ${why[r]}`);
    if (exitOnFail) process.exit(1);
  }
  return st;
}

// ---------- list / fit ----------

async function modelFit(tag, { size, downloaded }, hw, budget) {
  let show = null;
  if (downloaded) {
    try {
      show = await engineShow(defaultFetch, tag);
    } catch {
      show = null;
    }
  }
  if (isRemoteModel(tag, show)) return { tag, remote: true };
  const kv = kvBytesPerToken(show && show.model_info);
  const plan = planContext({
    budgetBytes: budget.budgetBytes,
    modelBytes: size,
    kvBytes: kv,
    freeDiskBytes: hw.freeDiskBytes ?? undefined,
    downloaded,
  });
  return { tag, remote: false, size, kv, digest: show && show.digest, ...plan };
}

function printFit(f) {
  if (f.remote) return say(`${f.tag}: refused (remote or cloud model)`);
  const kvNote = f.kvEstimated ? ', context memory estimated high' : '';
  if (f.fits) say(`${f.tag}: fits, ${gb(f.size)} GiB, num_ctx ${f.numCtx}${kvNote}`);
  else say(`${f.tag}: does not fit (${f.reasons.join(', ')}), ${gb(f.size)} GiB${kvNote}`);
}

async function cmdList() {
  await cmdCheck();
  const hw = hardware();
  const budget = fitBudget(hw);
  const tags = await engineTags(defaultFetch);
  if (tags.length === 0) return say('no models downloaded yet; pull one first (ollama pull <tag>)');
  const fits = [];
  for (const t of tags) fits.push(await modelFit(t.name, { size: t.size, downloaded: true }, hw, budget));
  fits.sort((a, b) => Number(b.fits === true) - Number(a.fits === true) || (b.size ?? 0) - (a.size ?? 0));
  say(`fit budget ${gb(budget.budgetBytes)} GiB (${budget.kind}), tier ${suggestTier(hw)}`);
  fits.forEach(printFit);
}

async function cmdFit(a) {
  const tag = a._[1];
  if (!tag) fail('fit needs a model tag');
  if (isRemoteModel(tag)) fail(`${tag}: refused (remote or cloud model)`);
  const hw = hardware();
  const budget = fitBudget(hw);
  let tags = [];
  try {
    tags = await engineTags(defaultFetch);
  } catch {
    tags = [];
  }
  const local = tags.find((t) => t.name === tag || t.model === tag);
  if (local) return printFit(await modelFit(tag, { size: local.size, downloaded: true }, hw, budget));
  const sizeGb = Number(a['size-gb']);
  if (!Number.isFinite(sizeGb) || sizeGb <= 0)
    fail(`${tag} is not downloaded; give its download size from the Ollama library page: --size-gb 5.2`);
  printFit(await modelFit(tag, { size: sizeGb * GIB, downloaded: false }, hw, budget));
}

// ---------- eval sets ----------

async function loadEvals() {
  try {
    const evals = await import(pathToFileURL(join(REPO, 'shared/router/evals.ts')).href);
    const bn = await import(pathToFileURL(join(REPO, 'shared/router/evalSets/bangla_general.v1.ts')).href);
    const tech = await import(pathToFileURL(join(REPO, 'shared/router/evalSets/technical.v1.ts')).href);
    return { runEvaluation: evals.runEvaluation, sets: [bn.BANGLA_GENERAL_V1, tech.TECHNICAL_V1] };
  } catch {
    fail(`could not load the eval sets; this needs Node 22.18 or newer (this is ${process.version})`);
  }
}

async function readyModels(list, hw, budget) {
  const tags = await engineTags(defaultFetch);
  const out = [];
  for (const tag of list) {
    if (isRemoteModel(tag)) fail(`${tag}: refused (remote or cloud model)`);
    const local = tags.find((t) => t.name === tag || t.model === tag);
    if (!local) fail(`${tag} is not downloaded; pull it first: ollama pull ${tag}`);
    const f = await modelFit(tag, { size: local.size, downloaded: true }, hw, budget);
    if (f.remote) fail(`${tag}: refused (remote or cloud model)`);
    if (!f.fits)
      fail(`${tag} does not fit this PC (${f.reasons.join(', ')}); pick a smaller one (try: list)`);
    out.push(f);
  }
  return out;
}

// ---------- Windows-only measurements ----------

function ollamaPeakBytes() {
  if (process.platform !== 'win32') return null;
  const v = quiet('powershell', [
    '-NoProfile',
    '-Command',
    "(Get-Process -Name 'ollama*' -ErrorAction SilentlyContinue | Measure-Object -Property PeakWorkingSet64 -Sum).Sum",
  ]);
  const n = Number(v && v.trim());
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Spec section 7: non-loopback connections held by ollama processes, sampled every 10 s. */
function startEgressWatch() {
  if (process.platform !== 'win32') return { stop: () => ({ measured: false, findings: [] }) };
  const findings = [];
  const sample = () => {
    const v = quiet('powershell', [
      '-NoProfile',
      '-Command',
      "$p = (Get-Process -Name 'ollama*' -ErrorAction SilentlyContinue).Id; if ($p) { Get-NetTCPConnection -OwningProcess $p -ErrorAction SilentlyContinue | Where-Object { $_.RemoteAddress -notin @('127.0.0.1','::1','0.0.0.0','::') } | ForEach-Object { $_.RemoteAddress + ':' + $_.RemotePort } }",
    ]);
    for (const line of (v || '')
      .split(/\r?\n/)
      .map((s) => s.trim())
      .filter(Boolean))
      findings.push({ remote: line, at: new Date().toISOString() });
  };
  sample();
  const timer = setInterval(sample, 10000);
  return {
    stop: () => {
      clearInterval(timer);
      sample();
      return { measured: true, findings };
    },
  };
}

// ---------- run ----------

async function cmdRun(a) {
  const list = String(a.models || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length === 0 || list.length > 4)
    fail('run needs --models with 1 to 4 tags (spec: 2 for the tier plus 1 below)');
  const outDir = resolve(a.out || join(os.homedir(), 'rar-ai-poc'));
  if (!resultPathAllowed(outDir, REPO, resolve, sep))
    fail('the result file must be written outside the repository');
  const reps = Math.max(1, Math.min(5, Number(a.reps) || 3));
  const baseline = {};
  if (a['baseline-bn']) baseline.bangla_general = Number(a['baseline-bn']);
  if (a['baseline-tech']) baseline.technical = Number(a['baseline-tech']);
  const startState = await cmdCheck();
  const hw = hardware();
  const budget = fitBudget(hw);
  const tier = suggestTier(hw);
  const ready = await readyModels(list, hw, budget);
  const { runEvaluation, sets } = await loadEvals();
  const now = () => Date.now();
  const egress = startEgressWatch();
  const measured = [];
  let egressResult;
  try {
    for (const f of ready) {
      say(`measuring ${f.tag} (num_ctx ${f.numCtx}, ${reps} run(s) per set)…`);
      const row = await measureModel({
        fetchImpl: defaultFetch,
        runEvaluation,
        sets,
        model: f.tag,
        numCtx: f.numCtx,
        now,
        reps,
      });
      const freeRamAfterBytes = os.freemem();
      const lines = passLines(row, {
        tier,
        baseline: Object.keys(baseline).length ? baseline : null,
        freeRamAfterBytes,
      });
      measured.push({
        model: f.tag,
        lines,
        row: {
          ...row,
          digest: f.digest ?? null,
          size_bytes: f.size,
          peak_engine_bytes: ollamaPeakBytes(),
          free_ram_after_bytes: freeRamAfterBytes,
        },
      });
    }
  } finally {
    egressResult = egress.stop();
  }
  const endState = await engineState();
  const ranked = rankModels(measured);
  const rec = recommend(ranked);
  const file = {
    poc: 'AAB-005',
    at: new Date().toISOString(),
    node: process.version,
    engine_version_start: startState.version,
    engine_version_end: endState.version,
    engine_version_changed: startState.version !== endState.version,
    hardware: { ...hw, gpuName: hw.gpuName },
    fit_budget_bytes: budget.budgetBytes,
    fit_kind: budget.kind,
    tier,
    baseline: Object.keys(baseline).length ? baseline : null,
    egress: egressResult,
    ranked,
    recommendation: rec,
  };
  fs.mkdirSync(outDir, { recursive: true });
  const path = join(outDir, `poc-results-${new Date().toISOString().slice(0, 10)}.json`);
  fs.writeFileSync(path, `${JSON.stringify(file, null, 2)}\n`);
  for (const r of ranked) {
    const bn = r.row.sets.bangla_general?.score ?? '-';
    const te = r.row.sets.technical?.score ?? '-';
    say(
      `#${r.rank} ${r.model}: Bangla ${bn}/1000, technical ${te}/1000, ${r.row.tokens_per_s ?? '-'} tok/s, ${r.passed}/7 lines passed`,
    );
  }
  if (file.engine_version_changed)
    say('the engine version changed during the run; run again (spec section 10)');
  if (egressResult.measured && egressResult.findings.length)
    say(
      `egress: ${egressResult.findings.length} non-loopback connection(s) found; privacy fails until explained`,
    );
  else if (!egressResult.measured) say('egress: not measured (Windows only)');
  else say('egress: no non-loopback connection from the engine during the run');
  say(`recommendation: (${rec.code})${rec.model ? ` with ${rec.model}` : ''}`);
  say(`result file: ${path}`);
}

// ---------- compare ----------

async function cmdCompare(a) {
  const list = String(a.models || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  if (list.length !== 2) fail('compare needs --models with exactly 2 tags');
  await cmdCheck();
  const hw = hardware();
  const budget = fitBudget(hw);
  const ready = await readyModels(list, hw, budget);
  const { runEvaluation, sets } = await loadEvals();
  const set = sets.find((s) => s.version === (a.set || 'bangla_general.v1'));
  if (!set) fail(`unknown set; use one of: ${sets.map((s) => s.version).join(', ')}`);
  const now = () => Date.now();
  const runs = [];
  for (const f of ready) {
    const t = now();
    const out = await runEvaluation({
      set,
      provider_id: 'local',
      model_id: f.tag,
      approval: {
        run_id: `cmp-${t}`,
        provider_id: 'local',
        model_id: f.tag,
        set_version: set.version,
        max_calls: set.items.length,
        approved_at: t,
        expires_at: t + 3600000,
      },
      now,
      dispatch: async (item) => {
        try {
          const r = await engineChat(defaultFetch, {
            model: f.tag,
            numCtx: f.numCtx,
            messages: [{ role: 'user', content: item.prompt }],
          });
          return { ok: true, text: r.text };
        } catch {
          return { ok: false, text: '' };
        }
      },
    });
    if (!out.ok) fail(`evaluation refused: ${out.refusal}`);
    runs.push({ version: set.version, results: out.results });
  }
  const c = compareResults(runs[0], runs[1]);
  const mark = (v) => (v === true ? 'pass' : v === false ? 'fail' : 'error');
  for (const i of c.items) say(`${i.id}: A ${mark(i.a)} ${i.a_ms} ms | B ${mark(i.b)} ${i.b_ms ?? '-'} ms`);
  say(
    `A = ${list[0]}: ${c.passed_a}/${c.items.length} · B = ${list[1]}: ${c.passed_b}/${c.items.length} · ${c.winner === 'tie' ? 'tie' : `better: ${c.winner === 'a' ? list[0] : list[1]}`}`,
  );
}

// ---------- chat ----------

async function cmdChat(a) {
  const tag = a.model;
  if (!tag) fail('chat needs --model <tag>');
  await cmdCheck();
  const hw = hardware();
  const [f] = await readyModels([tag], hw, fitBudget(hw));
  say(
    `offline chat with ${tag} (num_ctx ${f.numCtx}). Synthetic questions only; nothing is saved. Empty line to exit.`,
  );
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  const messages = [];
  for (;;) {
    const q = (await rl.question('> ')).trim();
    if (!q) break;
    messages.push({ role: 'user', content: q });
    try {
      const r = await engineChat(defaultFetch, { model: tag, numCtx: f.numCtx, messages });
      messages.push({ role: 'assistant', content: r.text });
      console.log(r.text);
    } catch (err) {
      messages.pop();
      say(`the engine did not answer (${(err && (err.name || err.message)) || 'error'})`);
    }
  }
  rl.close();
  messages.length = 0;
}

const a = args(process.argv.slice(2));
const cmd = a._[0];
const commands = {
  probe: cmdProbe,
  check: () => cmdCheck(),
  list: cmdList,
  fit: cmdFit,
  run: cmdRun,
  compare: cmdCompare,
  chat: cmdChat,
};
if (!commands[cmd]) fail(`use one of: ${Object.keys(commands).join(', ')} (see the top of this file)`);
await commands[cmd](a);
