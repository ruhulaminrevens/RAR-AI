#!/usr/bin/env node
// Encrypt or decrypt a D1 backup file with a passphrase (T25, incident use).
//   node scripts/backup-crypt.mjs encrypt <in.sql> <out.sql.enc>
//   node scripts/backup-crypt.mjs decrypt <in.sql.enc> <out.sql>
// The passphrase is typed (hidden); nothing is printed except sizes and the SHA-256 of the plain file.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { decryptBackup, encryptBackup, promptHidden, sha256 } from './lib/backup-crypto.mjs';

const [mode, input, output] = process.argv.slice(2);
if (!['encrypt', 'decrypt'].includes(mode ?? '') || !input || !output) {
  console.error('usage: node scripts/backup-crypt.mjs encrypt|decrypt <input> <output>');
  process.exit(1);
}
if (existsSync(output)) {
  console.error(`backup-crypt: ${output} already exists; choose another name.`);
  process.exit(1);
}
const passphrase = await promptHidden('Backup passphrase: ');
if (mode === 'encrypt') {
  const again = await promptHidden('Type it again: ');
  if (again !== passphrase) {
    console.error('backup-crypt: the two passphrases differ.');
    process.exit(1);
  }
}
try {
  const data = readFileSync(input);
  const result = mode === 'encrypt' ? encryptBackup(data, passphrase) : decryptBackup(data, passphrase);
  writeFileSync(output, result, { flag: 'wx' });
  const plain = mode === 'encrypt' ? data : result;
  console.log(
    `backup-crypt: ${mode}ed ${input} → ${output} (${result.length} bytes; plain SHA-256 ${sha256(plain)})`,
  );
} catch (err) {
  console.error(`backup-crypt: ${err instanceof Error ? err.message : 'failed'}`);
  process.exit(1);
}
