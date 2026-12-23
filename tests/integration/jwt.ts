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

/** T44a: the local machine application and the one allowed test service token (wrangler.jsonc vars). */
export const MACHINE_AUD = 'local-development-machine-audience';
export const SERVICE_TOKEN_ID = 'local-test-token.access';
/** Synthetic secret the simulated Access edge accepts; never a real credential. */
export const SERVICE_TOKEN_SECRET = 'synthetic-service-token-secret-0123456789';

/** A service-token JWT as Access would forward it: common_name = Client ID, empty sub, no email. */
export function machineJwt(signer: TestSigner, id = SERVICE_TOKEN_ID, opts: SignOpts = {}): Promise<string> {
  return signer.sign({ common_name: id }, { audience: MACHINE_AUD, subject: '', ...opts });
}

/** T152: the local application for the owner's site bots and Finance Suite's test token (wrangler.jsonc vars). */
export const CHILD_AUD = 'local-development-child-audience';
export const CHILD_TOKEN_ID = 'local-test-child.access';

const MACHINE_PATH = /^\/api\/v1\/(?:pairing\/start|pairing\/[^/]+\/exchange|device\/.+)$/;

type Handle<E, D> = (request: Request, env: E, deps: D) => Promise<Response>;

/**
 * Simulates the Cloudflare Access edge in front of the three machine paths (Service Auth):
 * a request carrying the test service token's CF-Access-Client-Id/Secret is forwarded with the
 * headers removed and a machine JWT added; a wrong token is refused at the "edge" (403).
 * `strict` refuses machine requests without client headers, proving the companion sends them;
 * otherwise (older tests that call the routes directly) the JWT is added as if Access had verified.
 */
export function withEdge<E, D>(
  handle: Handle<E, D>,
  signer: () => TestSigner,
  opts: { strict?: boolean } = {},
): Handle<E, D> {
  return async (request, env, deps) => {
    const url = new URL(request.url);
    if (!MACHINE_PATH.test(url.pathname) || request.headers.has('cf-access-jwt-assertion')) {
      return handle(request, env, deps);
    }
    const id = request.headers.get('cf-access-client-id');
    const secret = request.headers.get('cf-access-client-secret');
    if (id !== null || secret !== null) {
      if (id !== SERVICE_TOKEN_ID || secret !== SERVICE_TOKEN_SECRET) {
        return new Response('Forbidden (simulated Access edge)', { status: 403 });
      }
    } else if (opts.strict) {
      return new Response('Forbidden (simulated Access edge)', { status: 403 });
    }
    const headers = new Headers(request.headers);
    headers.delete('cf-access-client-id');
    headers.delete('cf-access-client-secret');
    headers.set('cf-access-jwt-assertion', await machineJwt(signer()));
    return handle(new Request(request, { headers }), env, deps);
  };
}
