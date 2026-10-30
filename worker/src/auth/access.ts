import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey } from 'jose';
import type { Env } from '../env';

/**
 * Cloudflare Access JWT verification (docs/04_TRD.md "Identity, network and
 * secret handling"; verified at T00 against
 * https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/authorization-cookie/validating-json/).
 *
 * - Token comes only from the Cf-Access-Jwt-Assertion header.
 * - Signature: RS256 only, keys from https://<team>.cloudflareaccess.com/cdn-cgi/access/certs.
 *   The JWKS URL is built from operator configuration, never from request data.
 * - iss must equal the team domain; aud must contain ACCESS_AUD; exp/nbf enforced.
 * - sub must equal OWNER_SUB and match the provisioned owners row.
 * - Email/other headers are never trusted. Any dependency failure denies access.
 *
 * Note: Workers with Static Assets do not receive ctx.access (Cloudflare docs,
 * Aug 2026), which is why this app verifies the JWT itself.
 */

export const ACCESS_JWT_HEADER = 'cf-access-jwt-assertion';
const TEAM_DOMAIN_RE = /^https:\/\/[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/;

export type AuthResult =
  { ok: true; ownerId: string; sub: string } | { ok: false; code: 'AUTH_REQUIRED' | 'FORBIDDEN' };

export interface AuthDeps {
  /** Resolves verification keys. Production: remote JWKS for the configured team domain. */
  getKey: JWTVerifyGetKey;
  now?: () => number;
}

/** Validates operator configuration; misconfiguration fails closed. */
export function accessConfig(env: Env): { teamDomain: string; aud: string; ownerSub: string } | null {
  const teamDomain = env.ACCESS_TEAM_DOMAIN?.trim();
  const aud = env.ACCESS_AUD?.trim();
  const ownerSub = env.OWNER_SUB?.trim();
  if (!teamDomain || !TEAM_DOMAIN_RE.test(teamDomain) || !aud || !ownerSub) {
    return null;
  }
  return { teamDomain, aud, ownerSub };
}

export function certsUrl(teamDomain: string): URL {
  return new URL('/cdn-cgi/access/certs', teamDomain);
}

// Isolate-scoped cache, keyed by configured team domain. jose bounds the key
// cache age and refetches once (with cooldown) when an unknown kid appears.
const remoteKeySets = new Map<string, JWTVerifyGetKey>();

export function remoteKeyResolver(teamDomain: string): JWTVerifyGetKey {
  let resolver = remoteKeySets.get(teamDomain);
  if (!resolver) {
    resolver = createRemoteJWKSet(certsUrl(teamDomain), {
      cacheMaxAge: 10 * 60_000,
      cooldownDuration: 30_000,
      timeoutDuration: 5_000,
    });
    remoteKeySets.set(teamDomain, resolver);
  }
  return resolver;
}

export async function authenticateOwner(request: Request, env: Env, deps: AuthDeps): Promise<AuthResult> {
  const config = accessConfig(env);
  if (!config) {
    return { ok: false, code: 'AUTH_REQUIRED' };
  }
  const token = request.headers.get(ACCESS_JWT_HEADER);
  if (!token || token.length > 8_192) {
    return { ok: false, code: 'AUTH_REQUIRED' };
  }

  let sub: unknown;
  try {
    const { payload } = await jwtVerify(token, deps.getKey, {
      algorithms: ['RS256'],
      issuer: config.teamDomain,
      audience: config.aud,
      requiredClaims: ['exp', 'iat', 'sub'],
      ...(deps.now ? { currentDate: new Date(deps.now()) } : {}),
    });
    sub = payload.sub;
  } catch {
    // Forged, expired, wrong issuer/audience/algorithm, or JWKS unavailable: deny.
    return { ok: false, code: 'AUTH_REQUIRED' };
  }

  if (typeof sub !== 'string' || sub !== config.ownerSub) {
    // A valid Access identity that is not the configured owner.
    return { ok: false, code: 'FORBIDDEN' };
  }

  let owner: { id: string } | null;
  try {
    owner = await env.DB.prepare('SELECT id FROM owners WHERE access_sub = ?1')
      .bind(sub)
      .first<{ id: string }>();
  } catch {
    return { ok: false, code: 'AUTH_REQUIRED' };
  }
  if (!owner) {
    // Configured but not provisioned: no public first-user signup.
    return { ok: false, code: 'FORBIDDEN' };
  }
  return { ok: true, ownerId: owner.id, sub };
}
