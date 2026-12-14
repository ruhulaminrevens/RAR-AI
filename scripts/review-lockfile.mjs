// Compare the PR merge result with its exact base, including transitive and optional packages.
// npm audit checks the full dependency tree independently in the supply-chain job.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';

const base = process.argv[2];
if (!/^[a-f0-9]{40}$/.test(base ?? '')) throw new Error('Expected a complete base commit SHA');
const before = JSON.parse(
  execFileSync('git', ['show', base + ':package-lock.json'], { encoding: 'utf8' }),
).packages;
const after = JSON.parse(readFileSync('package-lock.json', 'utf8')).packages;
if (!before?.[''] || !after?.['']) throw new Error('Missing npm package inventory');

let changed = 0;
for (const path of new Set([...Object.keys(before), ...Object.keys(after)])) {
  const old = before[path];
  const entry = after[path];
  if (!path || isDeepStrictEqual(old, entry)) continue;
  changed++;
  console.log(
    'Dependency change',
    JSON.stringify({
      path,
      from: old?.version,
      to: entry?.version,
      license: entry?.license,
      installScript: !!entry?.hasInstallScript,
    }),
  );
  if (!entry) continue;
  const source = new URL(entry.resolved);
  if (
    source.origin !== 'https://registry.npmjs.org' ||
    source.username ||
    source.password ||
    !/^sha512-[A-Za-z0-9+/]{86}==$/.test(entry.integrity ?? '')
  ) {
    throw new Error('Changed dependency needs an npm registry source and SHA-512 integrity');
  }
  if (old && old.version === entry.version && old.integrity !== entry.integrity) {
    throw new Error('Integrity changed without a version change');
  }
}
console.log('Changed package entries:', changed);
