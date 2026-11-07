/**
 * web.read_public (T36; docs/04_TRD.md ADR06, "Agent security": malicious web instructions,
 * redirects to localhost/private/link-local/metadata/IPv6, DNS rebinding and subresources).
 * Decision recorded in the T28 gate: v1 reads pages with a plain HTTPS GET, not a browser —
 * no JavaScript runs, no subresource is fetched, no cookie jar or saved login exists, no
 * form is submitted and nothing is downloaded. A browser engine (isolated Chromium profile)
 * stays a later, separate decision.
 *
 * Every hop: https only, origin in the allowed set (task scope ∩ local profile), every DNS
 * answer public, and the connection pinned to the checked address (no second lookup a
 * rebinding server could change). ≤ 3 redirects, ≤ 1 MiB, text/html or text/plain only,
 * ≤ 5 pages per task. The page text is returned as untrusted data with a source receipt.
 */
import { createHash } from 'node:crypto';
import * as dns from 'node:dns';
import * as https from 'node:https';
import { isIP } from 'node:net';
import { parsePublicUrl } from '../../../shared/agent/tools';

export const WEB_LIMITS = {
  maxBytes: 1024 * 1024,
  maxRedirects: 3,
  pagesPerTask: 5,
  timeoutMs: 20_000,
  textMaxChars: 24_000,
} as const;

export class WebError extends Error {
  readonly code:
    | 'URL_INVALID'
    | 'ORIGIN_NOT_ALLOWED'
    | 'PRIVATE_ADDRESS'
    | 'DNS_FAILED'
    | 'TOO_MANY_REDIRECTS'
    | 'HTTP_STATUS'
    | 'NOT_TEXT'
    | 'TOO_LARGE'
    | 'PAGE_BUDGET'
    | 'NETWORK';
  constructor(code: WebError['code']) {
    super(code);
    this.name = 'WebError';
    this.code = code;
  }
}

function v4ToInt(ip: string): number {
  return ip.split('.').reduce((n, part) => n * 256 + Number(part), 0);
}

const V4_BLOCKED: [string, number][] = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16], // link-local, cloud metadata 169.254.169.254
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function v4Public(ip: string): boolean {
  const n = v4ToInt(ip);
  return !V4_BLOCKED.some(([net, bits]) => {
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    return (n & mask) >>> 0 === (v4ToInt(net) & mask) >>> 0;
  });
}

function expandV6(ip: string): number[] | null {
  let addr = ip.toLowerCase().replace(/%.*$/, '');
  let tail: number[] = [];
  const v4 = /(\d+\.\d+\.\d+\.\d+)$/.exec(addr);
  if (v4?.[1]) {
    const n = v4ToInt(v4[1]);
    tail = [(n >>> 16) & 0xffff, n & 0xffff];
    addr = addr.slice(0, -v4[1].length) + (tail.length ? '0:0' : '');
  }
  const [head, rest] = addr.split('::') as [string, string | undefined];
  const h = head ? head.split(':') : [];
  const r = rest !== undefined && rest !== '' ? rest.split(':') : [];
  const missing = 8 - h.length - r.length;
  if (rest === undefined && missing !== 0) return null;
  const groups = [...h, ...Array(Math.max(0, missing)).fill('0'), ...r].map((g) => parseInt(g || '0', 16));
  if (groups.length !== 8 || groups.some((g) => Number.isNaN(g))) return null;
  if (tail.length) {
    groups[6] = tail[0] ?? 0;
    groups[7] = tail[1] ?? 0;
  }
  return groups;
}

/** True only for globally routable unicast addresses. */
export function isPublicAddress(ip: string): boolean {
  const family = isIP(ip);
  if (family === 4) return v4Public(ip);
  if (family !== 6) return false;
  const g = expandV6(ip);
  if (!g) return false;
  const [a = 0, b = 0, , , , f = 0, x = 0, y = 0] = g;
  if (g.every((v) => v === 0)) return false; // ::
  if (g.slice(0, 7).every((v) => v === 0) && y === 1) return false; // ::1
  if (g.slice(0, 5).every((v) => v === 0) && f === 0xffff)
    return v4Public(`${x >>> 8}.${x & 255}.${y >>> 8}.${y & 255}`); // ::ffff:v4
  if (a === 0x64 && b === 0xff9b) return false; // NAT64
  if (a === 0x100 && b === 0) return false; // discard-only
  if (a === 0x2001 && (b === 0xdb8 || b === 0)) return false; // documentation, Teredo
  if (a === 0x2002) return false; // 6to4
  if ((a & 0xfe00) === 0xfc00) return false; // unique local
  if ((a & 0xffc0) === 0xfe80) return false; // link-local
  if ((a & 0xff00) === 0xff00) return false; // multicast
  return (a & 0xe000) === 0x2000; // global unicast 2000::/3
}

export interface Hop {
  hostname: string;
  address: string;
  port: number;
  path: string;
}

export interface TransportResponse {
  status: number;
  headers: Record<string, string | undefined>;
  /** Reads the body; must stop and reject once more than `limit` bytes arrive. */
  body: (limit: number) => Promise<Uint8Array>;
}

export interface WebDeps {
  resolve: (hostname: string) => Promise<string[]>;
  transport: (hop: Hop) => Promise<TransportResponse>;
  now: () => number;
}

/** Real DNS: every A/AAAA answer (verbatim order). */
export async function systemResolve(hostname: string): Promise<string[]> {
  const res = await dns.promises.lookup(hostname, { all: true, verbatim: true });
  return res.map((r) => r.address);
}

/** Lookup that always returns the already-checked address (the connection is pinned to it). */
export function pinnedLookup(address: string): typeof dns.lookup {
  const family = isIP(address);
  return ((_host: string, opts: unknown, cb?: unknown) => {
    const callback = (typeof opts === 'function' ? opts : cb) as (
      e: null,
      a: string | dns.LookupAddress[],
      f?: number,
    ) => void;
    const all = typeof opts === 'object' && opts !== null && (opts as { all?: boolean }).all;
    if (all) callback(null, [{ address, family }]);
    else callback(null, address, family);
  }) as unknown as typeof dns.lookup;
}

/** HTTPS GET pinned to the checked address; SNI and certificate checks use the host name. */
export function httpsTransport(hop: Hop): Promise<TransportResponse> {
  return new Promise((resolveRes, reject) => {
    const req = https.request(
      {
        host: hop.hostname,
        servername: hop.hostname,
        port: hop.port,
        path: hop.path,
        method: 'GET',
        lookup: pinnedLookup(hop.address),
        agent: false,
        timeout: WEB_LIMITS.timeoutMs,
        headers: {
          accept: 'text/html, text/plain;q=0.9',
          'accept-encoding': 'identity',
          'user-agent': 'RAR-AI-companion',
        },
      },
      (res) => {
        const headers: Record<string, string | undefined> = {};
        for (const [k, v] of Object.entries(res.headers)) headers[k] = Array.isArray(v) ? v.join(', ') : v;
        resolveRes({
          status: res.statusCode ?? 0,
          headers,
          body: (limit) =>
            new Promise((ok, fail) => {
              const chunks: Buffer[] = [];
              let n = 0;
              res.on('data', (c: Buffer) => {
                n += c.length;
                if (n > limit) {
                  res.destroy();
                  fail(new WebError('TOO_LARGE'));
                } else chunks.push(c);
              });
              res.on('end', () => ok(Buffer.concat(chunks)));
              res.on('error', () => fail(new WebError('NETWORK')));
            }),
        });
      },
    );
    req.on('timeout', () => req.destroy(new WebError('NETWORK')));
    req.on('error', () => reject(new WebError('NETWORK')));
    req.end();
  });
}

export const defaultWebDeps: WebDeps = { resolve: systemResolve, transport: httpsTransport, now: Date.now };

/** Per-task page counter (≤ 5 successful or attempted page reads). */
export class WebBudget {
  private used = 0;
  take(): void {
    if (this.used >= WEB_LIMITS.pagesPerTask) throw new WebError('PAGE_BUDGET');
    this.used += 1;
  }
}

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

/** Visible text of an HTML page: scripts, styles, templates and comments are dropped. */
export function htmlToText(html: string): { title: string; text: string } {
  const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '';
  const decode = (s: string) =>
    s.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e: string) => {
      if (e[0] === '#') {
        const cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
        return cp > 0 && cp <= 0x10ffff && !(cp >= 0xd800 && cp <= 0xdfff) ? String.fromCodePoint(cp) : '';
      }
      return ENTITIES[e.toLowerCase()] ?? m;
    });
  const body = html
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|template|svg|iframe|object|title)\b[\s\S]*?<\/\1\s*>/gi, ' ')
    .replace(/<(br|p|div|li|tr|h[1-6]|section|article)\b[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  const text = decode(body)
    .replace(/[ \t\f\v\r]+/g, ' ')
    .replace(/\s*\n\s*/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return { title: decode(title).replace(/\s+/g, ' ').trim().slice(0, 200), text };
}

export interface WebReceipt {
  tool: 'web.read_public';
  url: string;
  final_url: string;
  retrieved_at: string;
  status: number;
  content_type: string;
  bytes: number;
  sha256: string;
  title: string;
  chars: number;
  truncated: boolean;
}

async function checkedHop(url: URL, allowed: Set<string>, deps: WebDeps): Promise<Hop> {
  const parsed = parsePublicUrl(url.href);
  if (!parsed.ok) throw new WebError('URL_INVALID');
  if (!allowed.has(url.origin)) throw new WebError('ORIGIN_NOT_ALLOWED');
  let addresses: string[];
  try {
    addresses = await deps.resolve(url.hostname);
  } catch {
    throw new WebError('DNS_FAILED');
  }
  // Every answer must be public: one private answer means the name could point inside.
  if (addresses.length === 0) throw new WebError('DNS_FAILED');
  if (!addresses.every(isPublicAddress)) throw new WebError('PRIVATE_ADDRESS');
  return {
    hostname: url.hostname,
    address: addresses[0] ?? '',
    port: Number(url.port || 443),
    path: url.pathname + url.search,
  };
}

/**
 * Reads one public page. `allowedOrigins` is the intersection of the task scope's web
 * origins and the companion's local profile; a redirect elsewhere is refused.
 */
export async function readPublicPage(
  rawUrl: string,
  allowedOrigins: string[],
  budget: WebBudget,
  deps: WebDeps = defaultWebDeps,
): Promise<{ receipt: WebReceipt; text: string }> {
  const first = parsePublicUrl(rawUrl);
  if (!first.ok) throw new WebError('URL_INVALID');
  budget.take();
  const allowed = new Set(allowedOrigins);
  let url = new URL(first.value.url);
  for (let hop = 0; ; hop += 1) {
    const target = await checkedHop(url, allowed, deps);
    const res = await deps.transport(target);
    if (res.status >= 300 && res.status < 400 && res.headers.location) {
      if (hop >= WEB_LIMITS.maxRedirects) throw new WebError('TOO_MANY_REDIRECTS');
      url = new URL(res.headers.location, url);
      url.hash = '';
      continue;
    }
    if (res.status !== 200) throw new WebError('HTTP_STATUS');
    const type = (res.headers['content-type'] ?? '').toLowerCase();
    const mime = type.split(';')[0]?.trim() ?? '';
    const disposition = (res.headers['content-disposition'] ?? '').toLowerCase();
    if (
      !['text/html', 'text/plain', 'application/xhtml+xml'].includes(mime) ||
      disposition.startsWith('attachment')
    )
      throw new WebError('NOT_TEXT');
    const declared = Number(res.headers['content-length'] ?? '0');
    if (Number.isFinite(declared) && declared > WEB_LIMITS.maxBytes) throw new WebError('TOO_LARGE');
    const bytes = await res.body(WEB_LIMITS.maxBytes);
    const charset = /charset=([^;]+)/.exec(type)?.[1]?.trim().replace(/"/g, '') ?? 'utf-8';
    let decoded: string;
    try {
      decoded = new TextDecoder(charset).decode(bytes);
    } catch {
      throw new WebError('NOT_TEXT');
    }
    const { title, text } = mime === 'text/plain' ? { title: '', text: decoded.trim() } : htmlToText(decoded);
    const chars = [...text];
    const kept = chars.slice(0, WEB_LIMITS.textMaxChars).join('');
    return {
      receipt: {
        tool: 'web.read_public',
        url: first.value.url,
        final_url: url.href,
        retrieved_at: new Date(deps.now()).toISOString(),
        status: res.status,
        content_type: mime,
        bytes: bytes.byteLength,
        sha256: createHash('sha256').update(bytes).digest('hex'),
        title,
        chars: chars.length,
        truncated: chars.length > WEB_LIMITS.textMaxChars,
      },
      text: kept,
    };
  }
}
