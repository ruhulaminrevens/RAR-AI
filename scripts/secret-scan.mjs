#!/usr/bin/env node
// Fails if tracked files contain likely credentials (docs/04_TRD.md, CLAUDE.md rule 8).
// Dependency-free on purpose: scans `git ls-files` output only.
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

// Synthetic test fixtures may contain generated keys only inside these files.
const ALLOWLIST = new Set(['scripts/secret-scan.mjs']);

const files = execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' })
  .split('\0')
  .filter((f) => f && !ALLOWLIST.has(f) && !f.endsWith('package-lock.json'));

const findings = [];
for (const file of files) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    continue;
  }
  if (text.includes('\u0000')) continue; // binary
  text.split('\n').forEach((line, i) => {
    for (const { name, re } of PATTERNS) {
      if (re.test(line)) findings.push(`${file}:${i + 1} ${name}`);
    }
  });
}

if (findings.length > 0) {
  console.error('Possible secrets found (values not printed):');
  for (const f of findings) console.error(`  ${f}`);
  process.exit(1);
}
console.log(`secret-scan: ${files.length} tracked files clean`);
