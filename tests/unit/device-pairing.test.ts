import { describe, expect, it } from 'vitest';
import {
  CREDENTIAL_SERVICE,
  CredentialStoreUnavailable,
  openWindowsCredentialStore,
  type KeyringModule,
} from '../../companion/src/credentials';
import { parseOrigin, PairingError } from '../../companion/src/pairing';
import { hexEqual, randomBase32, sha256Hex } from '../../shared/crypto';
import {
  canonicalJson,
  formatPairingHandle,
  isDeviceToken,
  normalizeFingerprint,
  normalizePairingHandle,
  parseDeviceName,
  parseManifest,
} from '../../shared/validation/devices';

// T30 unit checks: shared device validators and the companion credential store (no network,
// no real Credential Manager; a fake keyring module stands in).

const MANIFEST = {
  schema_version: 1,
  companion_version: '0.1.0',
  workspaces: [{ id: 'ws-1', label: 'হিসাব' }],
  tools: [{ id: 'files.list', schema_hash: 'f'.repeat(64) }],
};

function fakeKeyring() {
  const vault = new Map<string, string>();
  const calls: string[] = [];
  const mod: KeyringModule = {
    Entry: class {
      readonly key: string;
      constructor(service: string, account: string) {
        this.key = `${service}/${account}`;
        calls.push(this.key);
      }
      setPassword(p: string) {
        vault.set(this.key, p);
      }
      getPassword() {
        return vault.get(this.key) ?? null;
      }
      deletePassword() {
        return vault.delete(this.key);
      }
    },
  };
  return { mod, vault, calls };
}

describe('device validators', () => {
  it('normalizes typed handles and comparison codes', () => {
    const h = randomBase32(26);
    expect(normalizePairingHandle(formatPairingHandle(h).toLowerCase())).toBe(h);
    expect(normalizePairingHandle(` ${h.slice(0, 13)} ${h.slice(13)} `)).toBe(h);
    expect(normalizePairingHandle(h.slice(1))).toBeNull();
    expect(normalizePairingHandle(`${h.slice(1)}1`)).toBeNull(); // 1 is not base32
    expect(normalizeFingerprint('abcd-efgh')).toBe('ABCDEFGH');
    expect(normalizeFingerprint('ABCD-EFG0')).toBeNull();
  });

  it('accepts Bengali device names up to 60 characters, single line', () => {
    expect(parseDeviceName('  অফিস PC  ')).toEqual({ ok: true, value: 'অফিস PC' });
    expect(parseDeviceName('ক'.repeat(60)).ok).toBe(true);
    expect(parseDeviceName('ক'.repeat(61)).ok).toBe(false);
    expect(parseDeviceName('a\nb').ok).toBe(false);
    expect(parseDeviceName('a\u2028b').ok).toBe(false);
    expect(parseDeviceName('   ').ok).toBe(false);
  });

  it('accepts manifest v1 only, never path-like labels, unknown tools or extra keys', () => {
    expect(parseManifest(MANIFEST).ok).toBe(true);
    const bad = [
      { ...MANIFEST, schema_version: 2 },
      { ...MANIFEST, extra: true },
      { ...MANIFEST, workspaces: [{ id: 'ws', label: 'C:\\Users\\me' }] },
      { ...MANIFEST, workspaces: [{ id: 'ws', label: '/home/me' }] },
      { ...MANIFEST, workspaces: [{ id: '../up', label: 'x' }] },
      {
        ...MANIFEST,
        workspaces: [
          { id: 'ws', label: 'a' },
          { id: 'ws', label: 'b' },
        ],
      },
      { ...MANIFEST, workspaces: Array.from({ length: 21 }, (_, i) => ({ id: `w${i}`, label: 'x' })) },
      { ...MANIFEST, tools: [{ id: 'shell.run', schema_hash: 'f'.repeat(64) }] },
      { ...MANIFEST, tools: [{ id: 'files.list', schema_hash: 'F'.repeat(64) }] },
      { ...MANIFEST, companion_version: 'v 1' },
    ];
    for (const m of bad) expect(parseManifest(m).ok, JSON.stringify(m).slice(0, 80)).toBe(false);
  });

  it('hashes manifests canonically regardless of key order', async () => {
    const reordered = {
      tools: MANIFEST.tools,
      workspaces: MANIFEST.workspaces,
      companion_version: '0.1.0',
      schema_version: 1,
    };
    expect(canonicalJson(reordered)).toBe(canonicalJson(MANIFEST));
    expect(await sha256Hex(canonicalJson(reordered))).toMatch(/^[0-9a-f]{64}$/);
    expect(hexEqual('ab', 'ab')).toBe(true);
    expect(hexEqual('ab', 'ac')).toBe(false);
    expect(hexEqual('ab', 'abc')).toBe(false);
    expect(isDeviceToken(`rard_${'A'.repeat(43)}`)).toBe(true);
    expect(isDeviceToken(`rard_${'A'.repeat(42)}`)).toBe(false);
  });

  it('accepts only an https origin (http only for localhost)', () => {
    expect(parseOrigin('https://rar-ai.example.workers.dev/')).toBe('https://rar-ai.example.workers.dev');
    expect(parseOrigin('http://localhost:8787')).toBe('http://localhost:8787');
    for (const bad of [
      'http://example.com',
      'https://example.com/path',
      'https://u:p@example.com',
      'https://example.com/?x=1',
    ])
      expect(() => parseOrigin(bad)).toThrow(PairingError);
  });
});

describe('companion credential store (Windows Credential Manager binding)', () => {
  it('stores, reads back and removes the token under one entry per origin', async () => {
    const k = fakeKeyring();
    const store = await openWindowsCredentialStore('https://rar-ai.example.workers.dev', {
      platform: 'win32',
      load: async () => k.mod,
    });
    expect(await store.read()).toBeNull();
    await store.write('rard_token-value');
    expect(await store.read()).toBe('rard_token-value');
    expect(k.calls).toEqual([`${CREDENTIAL_SERVICE}/device:https://rar-ai.example.workers.dev`]);
    await store.remove();
    expect(await store.read()).toBeNull();
    expect(k.vault.size).toBe(0);
  });

  it('fails closed without the binding or off Windows (no plaintext fallback)', async () => {
    await expect(
      openWindowsCredentialStore('https://x.example', {
        platform: 'win32',
        load: async () => {
          throw new Error('Cannot find module');
        },
      }),
    ).rejects.toBeInstanceOf(CredentialStoreUnavailable);
    await expect(
      openWindowsCredentialStore('https://x.example', {
        platform: 'linux',
        load: async () => fakeKeyring().mod,
      }),
    ).rejects.toBeInstanceOf(CredentialStoreUnavailable);
    // A binding that silently drops the value is detected on write.
    const broken: KeyringModule = {
      Entry: class {
        setPassword() {}
        getPassword() {
          return null;
        }
        deletePassword() {}
      },
    };
    const store = await openWindowsCredentialStore('https://x.example', {
      platform: 'win32',
      load: async () => broken,
    });
    await expect(store.write('rard_x')).rejects.toBeInstanceOf(CredentialStoreUnavailable);
  });

  it('has no file-writing code path', async () => {
    const { readFile } = await import('node:fs/promises');
    const source = await readFile(new URL('../../companion/src/credentials.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/node:fs|writeFile|appendFile|createWriteStream|localStorage/);
  });
});
