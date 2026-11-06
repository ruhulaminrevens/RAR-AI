export const MIN_PASSPHRASE_CHARS: number;
export function encryptBackup(plain: Buffer, passphrase: string): Buffer;
export function decryptBackup(sealed: Buffer, passphrase: string): Buffer;
export function sha256(buf: Buffer | string): string;
export function promptHidden(question: string): Promise<string>;
