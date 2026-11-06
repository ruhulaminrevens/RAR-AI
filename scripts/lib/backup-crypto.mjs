// Passphrase encryption for D1 backup files (T25). Pure Node crypto, no dependencies.
// Format "RARB1": magic(5) | salt(16) | iv(12) | tag(16) | AES-256-GCM ciphertext.
// Key = scrypt(passphrase, salt, 32, N=2^17, r=8, p=1). The passphrase is never stored;
// losing it means the backup cannot be opened.
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'node:crypto';

const MAGIC = Buffer.from('RARB1', 'ascii');
const SCRYPT = { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 1024 * 1024 };
export const MIN_PASSPHRASE_CHARS = 12;

function key(passphrase, salt) {
  if (typeof passphrase !== 'string' || [...passphrase].length < MIN_PASSPHRASE_CHARS) {
    throw new Error(`passphrase must be at least ${MIN_PASSPHRASE_CHARS} characters`);
  }
  return scryptSync(passphrase.normalize('NFC'), salt, 32, SCRYPT);
}

export function encryptBackup(plain, passphrase) {
  const salt = randomBytes(16);
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(passphrase, salt), iv);
  const body = Buffer.concat([cipher.update(plain), cipher.final()]);
  return Buffer.concat([MAGIC, salt, iv, cipher.getAuthTag(), body]);
}

export function decryptBackup(sealed, passphrase) {
  if (!Buffer.isBuffer(sealed) || sealed.length < 49 || !sealed.subarray(0, 5).equals(MAGIC)) {
    throw new Error('not a RAR-AI encrypted backup (RARB1)');
  }
  const salt = sealed.subarray(5, 21);
  const iv = sealed.subarray(21, 33);
  const tag = sealed.subarray(33, 49);
  const decipher = createDecipheriv('aes-256-gcm', key(passphrase, salt), iv);
  decipher.setAuthTag(tag);
  try {
    return Buffer.concat([decipher.update(sealed.subarray(49)), decipher.final()]);
  } catch {
    throw new Error('wrong passphrase or damaged backup file');
  }
}

export function sha256(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

/** Reads a passphrase from the terminal without echoing it (stars instead). */
export async function promptHidden(question) {
  const { stdin, stdout } = process;
  if (!stdin.isTTY) throw new Error('a terminal is needed to type the passphrase');
  stdout.write(question);
  stdin.setRawMode(true);
  stdin.resume();
  stdin.setEncoding('utf8');
  return new Promise((resolve, reject) => {
    let value = '';
    const onData = (chunk) => {
      for (const ch of chunk) {
        if (ch === '\r' || ch === '\n') {
          stdin.setRawMode(false);
          stdin.pause();
          stdin.off('data', onData);
          stdout.write('\n');
          resolve(value);
          return;
        }
        if (ch === '\u0003') {
          stdin.setRawMode(false);
          stdout.write('\n');
          reject(new Error('cancelled'));
          return;
        }
        if (ch === '\u007f' || ch === '\b') {
          if (value.length > 0) {
            value = [...value].slice(0, -1).join('');
            stdout.write('\b \b');
          }
          continue;
        }
        value += ch;
        stdout.write('*');
      }
    };
    stdin.on('data', onData);
  });
}
