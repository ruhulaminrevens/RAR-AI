#!/usr/bin/env node
// Fails if tracked files contain likely credentials (docs/04_TRD.md, CLAUDE.md rule 8).
// Dependency-free on purpose: default checks tracked files, --history scans every reachable blob and commit.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const PATTERNS = [
  { name: 'OpenRouter key', re: /sk-or-(?:v1-)?[A-Za-z0-9]{20,}/ },
  { name: 'Anthropic/OpenAI style key', re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{32,}/ },
  { name: 'Google API key', re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: 'Groq key', re: /\bgsk_[A-Za-z0-9]{40,}\b/ },
  { name: 'GitHub token', re: /\b(?:ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{30,}\b/ },
  { name: 'Cloudflare API token assignment', re: /CLOUDFLARE_API_TOKEN\s*[=:]\s*["']?[A-Za-z0-9_-]{30,}/ },
  { name: 'Private key block', re: /-----BEGIN (?:RSA |EC |OPENSSH |)PRIVATE KEY-----/ },
  { name: 'Bearer credential literal', re: /Bearer\s+[A-Za-z0-9._-]{40,}/ },
];

const findings = [];
function scan(text, label) {
  text.split('\n').forEach((line, i) => {
    for (const { name, re } of PATTERNS) {
      if (re.test(line)) findings.push(`${label}:${i + 1} ${name}`);
    }
  });
}

const history = process.argv.includes('--history');
let scanned = 0;
if (history) {
  const git = (...args) => execFileSync('git', args, { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 });
  if (git('rev-parse', '--is-shallow-repository').trim() !== 'false') {
    throw new Error('Full history is required for the secret scan.');
  }
  // Object IDs only. Neither filenames nor values from old commits appear in CI logs.
  const objects = git('rev-list', '--objects', '--no-object-names', '--all', 'HEAD');
  const index = execFileSync('git', ['cat-file', '--batch-check'], { input: objects, encoding: 'utf8' });
  for (const row of index.trim().split('\n')) {
    const [oid, type] = row.split(' ');
    if (type === 'tree') continue;
    if (!['blob', 'commit', 'tag'].includes(type)) throw new Error('Unreadable history object.');
    // T83 synthetic, explicitly non-real key in crypto-gate.test.ts, replaced in 766f653.
    // Exempt only this finding in that immutable blob, never the path or other revisions.
    if (oid === '8b5e8406a14f11c49372de7800042a28ec4d2b2c') {
      const fixture = git('cat-file', type, oid).split('\n');
      fixture[16] = '';
      scan(fixture.join('\n'), oid);
    } else scan(git('cat-file', type, oid), oid);
    scanned++;
  }
} else {
  const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0');
  for (const file of files) {
    if (!file || file === 'scripts/secret-scan.mjs' || file.endsWith('package-lock.json')) continue;
    const text = readFileSync(file, 'utf8');
    if (text.includes('\u0000')) continue;
    scan(text, file);
    scanned++;
  }
}

if (findings.length > 0) {
  console.error('Possible secrets found (values not printed):');
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`secret-scan: ${scanned} ${history ? 'history objects' : 'tracked files'} clean`);
