// Builds the companion into one file the owner runs with Node 24 (T44):
//   npm.cmd run companion:build  ->  dist-companion/rar-ai-companion.mjs (+ .sha256)
// Node built-ins and the native Credential Manager binding stay external; nothing else is
// downloaded at run time. The build prints the file's SHA-256 so an update can be compared.
import { build } from 'esbuild';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

mkdirSync('dist-companion', { recursive: true });
const outfile = 'dist-companion/rar-ai-companion.mjs';
await build({
  entryPoints: ['companion/src/main.ts'],
  outfile,
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node24',
  external: ['@napi-rs/keyring', 'node:*'],
  legalComments: 'none',
  sourcemap: false,
  logLevel: 'warning',
});
const sha = createHash('sha256').update(readFileSync(outfile)).digest('hex');
writeFileSync(`${outfile}.sha256`, `${sha}  rar-ai-companion.mjs\n`);
console.log(`companion built: ${outfile}\nsha256 ${sha}`);
