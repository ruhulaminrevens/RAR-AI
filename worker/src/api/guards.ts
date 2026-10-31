import type { Env } from '../env';
import { ApiError } from '../errors';

/** Small JSON control bodies (settings, renames) never need more than this. */
export const SMALL_JSON_MAX_BYTES = 16 * 1024;

const SAFE_METHODS = new Set(['GET', 'HEAD']);

/**
 * Same-origin mutation protection (docs/04_TRD.md "Identity, network and secret
 * handling"): cross-site Fetch Metadata is rejected on every API request, and a
 * mutation additionally needs an Origin header equal to the configured APP_ORIGIN.
 * Runs after Access JWT verification, so it adds to identity checks, never replaces them.
 */
export function assertSameOrigin(request: Request, env: Env): void {
  if (request.headers.get('sec-fetch-site') === 'cross-site') {
    throw new ApiError('FORBIDDEN');
  }
  if (SAFE_METHODS.has(request.method)) return;
  const origin = request.headers.get('origin');
  if (!origin || origin !== normalizedOrigin(env.APP_ORIGIN)) {
    throw new ApiError('FORBIDDEN');
  }
}

function normalizedOrigin(configured: string): string | null {
  try {
    return new URL(configured).origin;
  } catch {
    return null;
  }
}

/**
 * Reads a strict JSON body: application/json content type (415 otherwise),
 * bounded size (413) read incrementally so oversized bodies are not buffered,
 * and well-formed JSON (400). The parsed value still needs schema validation.
 */
export async function readJsonBody(request: Request, maxBytes = SMALL_JSON_MAX_BYTES): Promise<unknown> {
  return (await readJsonBodySized(request, maxBytes)).value;
}

/** As readJsonBody, also returning the body size so a route can apply a tighter cap after parsing. */
export async function readJsonBodySized(
  request: Request,
  maxBytes = SMALL_JSON_MAX_BYTES,
): Promise<{ value: unknown; byteLength: number }> {
  const contentType = request.headers.get('content-type') ?? '';
  const mediaType = contentType.split(';')[0]?.trim().toLowerCase();
  if (mediaType !== 'application/json') throw new ApiError('UNSUPPORTED_MEDIA_TYPE');

  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) throw new ApiError('PAYLOAD_TOO_LARGE');

  if (!request.body) throw new ApiError('VALIDATION');
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > maxBytes) {
      await reader.cancel();
      throw new ApiError('PAYLOAD_TOO_LARGE');
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  try {
    return {
      value: JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: false }).decode(bytes)) as unknown,
      byteLength: total,
    };
  } catch {
    throw new ApiError('VALIDATION');
  }
}
