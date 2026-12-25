#!/usr/bin/env node
// N03 bundle budget (T23): the JavaScript a browser must download before the app
// starts — the module scripts and modulepreload links in dist/client/index.html
// plus every chunk they import statically — must be <= 205 KiB compressed (N03; 200 until T160).
// Lazily loaded chunks (import(...): file parsers, PDF worker, etc.) are listed
// separately and excluded, as N03 allows. Run after `npm run build:web`.
//
//   node scripts/bundle-budget.mjs           # report + exit 1 if over budget
//   node scripts/bundle-budget.mjs --json    # machine-readable report
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';

const BUDGET_BYTES = 205 * 1024;
// fileURLToPath, not URL.pathname: on Windows .pathname is "/E:/..." and breaks path.join.
const root = fileURLToPath(new URL('../dist/client/', import.meta.url));
const html = readFileSync(join(root, 'index.html'), 'utf8');

const entryRefs = [
  ...html.matchAll(/<script[^>]*type="module"[^>]*src="([^"]+\.js)"/g),
  ...html.matchAll(/<link[^>]*rel="modulepreload"[^>]*href="([^"]+\.js)"/g),
].map((m) => m[1].replace(/^\//, ''));
if (entryRefs.length === 0) {
  console.error('bundle-budget: no module script in dist/client/index.html (run npm run build:web first)');
  process.exit(1);
}

// Static imports only: `from"./x.js"`, `import"./x.js"` (quotes or backticks). Never `import(` (lazy).
const STATIC_RE = /(?:\bfrom|\bimport)\s*["'`](\.\/[^"'`]+\.js)["'`]/g;
const DYNAMIC_RE = /\bimport\(\s*["'`](\.\/[^"'`]+\.m?js)["'`]\s*\)/g;

const initial = new Set();
const lazy = new Set();
const queue = [...entryRefs];
while (queue.length > 0) {
  const ref = queue.shift();
  if (initial.has(ref)) continue;
  initial.add(ref);
  const code = readFileSync(join(root, ref), 'utf8');
  const dir = ref.slice(0, ref.lastIndexOf('/') + 1);
  for (const m of code.matchAll(STATIC_RE)) queue.push(dir + m[1].slice(2));
  for (const m of code.matchAll(DYNAMIC_RE)) lazy.add(dir + m[1].slice(2));
}
for (const ref of initial) lazy.delete(ref);

function sizes(ref) {
  const raw = readFileSync(join(root, ref));
  return {
    file: ref,
    raw: raw.length,
    gzip: gzipSync(raw, { level: 9 }).length,
    brotli: brotliCompressSync(raw, { params: { [constants.BROTLI_PARAM_QUALITY]: 11 } }).length,
  };
}

const initialSizes = [...initial].map(sizes);
const lazySizes = [...lazy].map(sizes);
const total = initialSizes.reduce((s, x) => s + x.gzip, 0);
const totalBrotli = initialSizes.reduce((s, x) => s + x.brotli, 0);
const otherJs = readdirSync(join(root, 'assets')).filter(
  (f) => f.endsWith('.js') && !initial.has(`assets/${f}`) && !lazy.has(`assets/${f}`),
);

const report = {
  budget_bytes: BUDGET_BYTES,
  initial_gzip_bytes: total,
  initial_brotli_bytes: totalBrotli,
  within_budget: total <= BUDGET_BYTES,
  initial: initialSizes,
  lazy: lazySizes,
  unreferenced: otherJs,
};

if (process.argv.includes('--json')) {
  console.log(JSON.stringify(report, null, 2));
} else {
  const kib = (n) => `${(n / 1024).toFixed(1)} KiB`;
  console.log('Initial JavaScript (loaded before the app starts):');
  for (const s of initialSizes)
    console.log(`  ${s.file}  raw ${kib(s.raw)}  gzip ${kib(s.gzip)}  brotli ${kib(s.brotli)}`);
  console.log(`  total gzip ${kib(total)} (brotli ${kib(totalBrotli)}) / budget ${kib(BUDGET_BYTES)}`);
  console.log('Lazy chunks (excluded from the budget):');
  for (const s of lazySizes) console.log(`  ${s.file}  gzip ${kib(s.gzip)}`);
  if (otherJs.length > 0) console.log(`Other JS files (workers/assets): ${otherJs.join(', ')}`);
  console.log(report.within_budget ? 'bundle-budget: OK' : 'bundle-budget: OVER BUDGET');
}
process.exit(report.within_budget ? 0 : 1);
