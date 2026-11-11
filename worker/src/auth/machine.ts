import { jwtVerify } from 'jose';
import type { Env } from '../env';
import { accessConfig, ACCESS_JWT_HEADER, type AuthDeps } from './access';

/**
 * Machine identity for the companion's routes (T44a; docs/ACCESS_SERVICE_AUTH_FEASIBILITY.md,
 * owner decision 2026-11-11: Option B). Cloudflare Access protects the three machine paths with a
 * Service Auth policy; the companion sends its per-PC service token (CF-Access-Client-Id/Secret)
 * and Access forwards a JWT. The Worker verifies that JWT itself, so a dashboard mistake (for
 * example a Bypass rule) cannot open these routes:
 * - same team keys, RS256 only, issuer = team domain;
 * - aud = ACCESS_MACHINE_AUD, which must differ from the human application's ACCESS_AUD;
 * - sub empty or absent and no email: a service token, never a person
 *   (developers.cloudflare.com/cloudflare-one/identity/authorization-cookie/application-token/);
 * - common_name (the service token's Client ID) in MACHINE_SERVICE_TOKEN_IDS.
 * Missing or invalid configuration denies every machine request (fail closed). The device
 * token, pairing secret, owner confirmation and revocation checks still run after this.
 */

export type MachineAuthResult = { ok: true; tokenId: string } | { ok: false };

const TOKEN_ID_RE = /^[A-Za-z0-9._-]{1,200}$/;

export function machineAccessConfig(env: Env): { teamDomain: string; aud: string; ids: Set<string> } | null {
  const base = accessConfig(env);
  const aud = env.ACCESS_MACHINE_AUD?.trim();
  if (!base || !aud || aud === base.aud) return null;
  const ids = new Set(
    (env.MACHINE_SERVICE_TOKEN_IDS ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s.length > 0),
  );
  if (ids.size === 0 || [...ids].some((id) => !TOKEN_ID_RE.test(id))) return null;
  return { teamDomain: base.teamDomain, aud, ids };
}

/** Last four characters of a Client ID, for logs (the ID is not secret; the secret never reaches the Worker). */
export function tokenIdTail(id: string): string {
  return id.replace(/\.access$/, '').slice(-4);
}

export async function authenticateMachine(
  request: Request,
  env: Env,
  deps: AuthDeps,
): Promise<MachineAuthResult> {
  const config = machineAccessConfig(env);
  if (!config) return { ok: false };
  const token = request.headers.get(ACCESS_JWT_HEADER);
  if (!token || token.length > 8_192) return { ok: false };
  try {
    const { payload } = await jwtVerify(token, deps.getKey, {
      algorithms: ['RS256'],
      issuer: config.teamDomain,
      audience: config.aud,
      requiredClaims: ['exp', 'iat'],
      ...(deps.now ? { currentDate: new Date(deps.now()) } : {}),
    });
    const sub = payload.sub;
    if (sub !== undefined && sub !== '') return { ok: false };
    if ('email' in payload) return { ok: false };
    const id = payload.common_name;
    if (typeof id !== 'string' || !config.ids.has(id)) return { ok: false };
    return { ok: true, tokenId: id };
  } catch {
    return { ok: false };
  }
}
