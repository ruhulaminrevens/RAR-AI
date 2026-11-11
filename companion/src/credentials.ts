/**
 * Device-token storage for the Windows companion (T30; docs/04_TRD.md "Machine identity":
 * the token goes into Windows OS credential storage through a verified binding, no
 * plaintext fallback). The binding is @napi-rs/keyring 2.1.2 (accepted in the T28 gate after
 * the owner's Credential Manager round trip); it is installed with the companion package
 * (T44) and loaded lazily, so a missing binding fails closed instead of writing a file.
 */

export interface CredentialStore {
  read(): Promise<string | null>;
  write(token: string): Promise<void>;
  remove(): Promise<void>;
}

export class CredentialStoreUnavailable extends Error {
  constructor() {
    super('Windows Credential Manager is not available; the device token cannot be stored.');
    this.name = 'CredentialStoreUnavailable';
  }
}

/** The part of @napi-rs/keyring the companion uses. */
export interface KeyringEntry {
  setPassword(password: string): void;
  getPassword(): string | null | undefined;
  deletePassword(): unknown;
}
export interface KeyringModule {
  Entry: new (service: string, account: string) => KeyringEntry;
}

export const CREDENTIAL_SERVICE = 'RAR-AI';
export const KEYRING_PACKAGE = '@napi-rs/keyring';

const defaultLoader = async (): Promise<KeyringModule> => {
  const specifier = KEYRING_PACKAGE; // a variable keeps the optional native module out of type resolution
  return (await import(specifier)) as KeyringModule;
};

/**
 * One credential per app origin, so a staging and a production pairing never mix. `kind` picks
 * the entry: the device key (T30) or the per-PC Access service token (T44a, JSON from
 * serviceToken.ts). Both live only in Windows Credential Manager.
 */
export async function openWindowsCredentialStore(
  origin: string,
  options: { platform?: string; load?: () => Promise<KeyringModule>; kind?: 'device' | 'access' } = {},
): Promise<CredentialStore> {
  if ((options.platform ?? process.platform) !== 'win32') throw new CredentialStoreUnavailable();
  let mod: KeyringModule;
  try {
    mod = await (options.load ?? defaultLoader)();
  } catch {
    throw new CredentialStoreUnavailable();
  }
  const entry = new mod.Entry(CREDENTIAL_SERVICE, `${options.kind ?? 'device'}:${origin}`);
  return {
    async read() {
      try {
        return entry.getPassword() ?? null;
      } catch {
        return null; // no stored credential
      }
    },
    async write(token) {
      try {
        entry.setPassword(token);
      } catch {
        throw new CredentialStoreUnavailable();
      }
      if (entry.getPassword() !== token) throw new CredentialStoreUnavailable();
    },
    async remove() {
      try {
        entry.deletePassword();
      } catch {
        // already absent
      }
    },
  };
}
