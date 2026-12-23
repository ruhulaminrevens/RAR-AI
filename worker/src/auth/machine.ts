import { jwtVerify } from 'jose';
import { isChildId, type ChildId } from '../../../shared/contracts/children';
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

/**
 * T152: the site bots' own Access application. Every child has its own service token, so one can be
 * revoked without the others. Any malformed, unknown or repeated entry closes the route.
 */
export function childAccessConfig(
  env: Env,
): { teamDomain: string; aud: string; ids: Set<string>; childOf: Map<string, ChildId> } | null {
  const base = accessConfig(env);
  const aud = env.ACCESS_CHILD_AUD?.trim();
  if (!base || !aud || aud === base.aud || aud === env.ACCESS_MACHINE_AUD?.trim()) return null;
  const childOf = new Map<string, ChildId>();
  const entries = (env.CHILD_SERVICE_TOKENS ?? '').split(',').filter((e) => e.trim().length > 0);
  for (const entry of entries) {
    const [child, id, ...rest] = entry.split('=').map((s) => s.trim());
    if (rest.length > 0 || !isChildId(child) || !id || !TOKEN_ID_RE.test(id) || childOf.has(id)) return null;
    childOf.set(id, child);
  }
  if (childOf.size === 0) return null;
  return { teamDomain: base.teamDomain, aud, ids: new Set(childOf.keys()), childOf };
}

export function authenticateMachine(request: Request, env: Env, deps: AuthDeps): Promise<MachineAuthResult> {
  return verifyServiceToken(request, machineAccessConfig(env), deps);
}

export async function authenticateChild(
  request: Request,
  env: Env,
  deps: AuthDeps,
): Promise<{ ok: true; tokenId: string; child: ChildId } | { ok: false }> {
  const config = childAccessConfig(env);
  const auth = await verifyServiceToken(request, config, deps);
  const child = auth.ok ? config?.childOf.get(auth.tokenId) : undefined;
  return auth.ok && child ? { ...auth, child } : { ok: false };
}

async function verifyServiceToken(
  request: Request,
  config: { teamDomain: string; aud: string; ids: Set<string> } | null,
  deps: AuthDeps,
): Promise<MachineAuthResult> {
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
