import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT, type JWK, type JWTVerifyGetKey } from 'jose';

/**
 * Synthetic Access-like signing keys for tests only. Nothing here is used by
 * the production entry point, which always resolves keys from the configured
 * team's remote JWKS.
 */
export interface TestSigner {
  getKey: JWTVerifyGetKey;
  sign: (claims: Record<string, unknown>, opts?: SignOpts) => Promise<string>;
}

interface SignOpts {
  issuer?: string;
  audience?: string;
  subject?: string;
  expiresIn?: number; // seconds from now; negative => expired
  notBeforeIn?: number; // seconds from now
  kid?: string;
}

export const TEAM = 'https://example-team.cloudflareaccess.com';
export const AUD = 'local-development-audience';
export const OWNER_SUB = 'local-development-subject';

export async function makeSigner(
  kid = 'test-key-1',
): Promise<TestSigner & { privateKey: CryptoKey; jwk: JWK }> {
  const { publicKey, privateKey } = await generateKeyPair('RS256', { extractable: true });
  const jwk = { ...(await exportJWK(publicKey)), kid, alg: 'RS256', use: 'sig' };
  const getKey = createLocalJWKSet({ keys: [jwk] });
  const sign = (claims: Record<string, unknown>, opts: SignOpts = {}) =>
    signWith(privateKey, opts.kid ?? kid, claims, opts);
  return { getKey, sign, privateKey, jwk };
}

export async function signWith(
  key: CryptoKey,
  kid: string,
  claims: Record<string, unknown>,
  opts: SignOpts = {},
): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  let jwt = new SignJWT(claims)
    .setProtectedHeader({ alg: 'RS256', kid })
    .setIssuer(opts.issuer ?? TEAM)
    .setAudience(opts.audience ?? AUD)
    .setSubject(opts.subject ?? OWNER_SUB)
    .setIssuedAt(now - 5)
    .setExpirationTime(now + (opts.expiresIn ?? 300));
  if (opts.notBeforeIn !== undefined) {
    jwt = jwt.setNotBefore(now + opts.notBeforeIn);
  }
  return jwt.sign(key);
}

function b64url(value: string): string {
  return btoa(value).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Builds an unsigned/alternative-algorithm token to prove algorithm pinning. */
export function unsignedToken(alg: 'none' | 'HS256', claims: Record<string, unknown>): string {
  const now = Math.floor(Date.now() / 1000);
  const header = b64url(JSON.stringify({ alg, kid: 'test-key-1', typ: 'JWT' }));
  const body = b64url(
    JSON.stringify({ iss: TEAM, aud: AUD, sub: OWNER_SUB, iat: now, exp: now + 300, ...claims }),
  );
  return `${header}.${body}.${alg === 'none' ? '' : b64url('not-a-real-signature')}`;
}
