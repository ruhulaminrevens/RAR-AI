import { describe, expect, it } from 'vitest';
import {
  decodeServiceToken,
  encodeServiceToken,
  idTail,
  parseServiceToken,
  withServiceToken,
} from '../../companion/src/serviceToken';

/** T44a — per-PC Access service token helpers (synthetic values only). */
const ID = '0123456789abcdef0123456789abcdef.access';
const SECRET = 'synthetic-service-token-secret-0123456789abcdef';

describe('service token helpers (T44a)', () => {
  it('parses, trims and round-trips; refuses bad shapes', () => {
    expect(parseServiceToken(`  ${ID} `, ` ${SECRET}\n`)).toEqual({ id: ID, secret: SECRET });
    expect(parseServiceToken('short', SECRET)).toBeNull();
    expect(parseServiceToken(ID, 'too-short')).toBeNull();
    expect(parseServiceToken(ID, 'has space inside the secret value')).toBeNull();
    expect(parseServiceToken('bad id/with slash', SECRET)).toBeNull();
    const t = parseServiceToken(ID, SECRET);
    expect(decodeServiceToken(encodeServiceToken(t as NonNullable<typeof t>))).toEqual(t);
    expect(decodeServiceToken(null)).toBeNull();
    expect(decodeServiceToken('not json')).toBeNull();
    expect(decodeServiceToken(JSON.stringify({ v: 2, id: ID, secret: SECRET }))).toBeNull();
    expect(idTail(ID)).toBe('cdef');
  });

  it('adds the two headers only for the app origin and keeps other headers', async () => {
    const seen: { url: string; h: Headers }[] = [];
    const f = withServiceToken(
      async (url, init) => {
        seen.push({ url, h: new Headers(init.headers) });
        return new Response(null, { status: 204 });
      },
      'https://rar-ai.example.workers.dev',
      { id: ID, secret: SECRET },
    );
    await f('https://rar-ai.example.workers.dev/api/v1/device/claim', {
      method: 'POST',
      headers: { authorization: 'Bearer rard_x', 'content-type': 'application/json' },
    });
    await f('https://rar-ai.example.workers.dev.evil.example/api', { method: 'GET' });
    await f('http://rar-ai.example.workers.dev/api', { method: 'GET' });
    expect(seen[0]?.h.get('cf-access-client-id')).toBe(ID);
    expect(seen[0]?.h.get('cf-access-client-secret')).toBe(SECRET);
    expect(seen[0]?.h.get('authorization')).toBe('Bearer rard_x');
    expect(seen[1]?.h.get('cf-access-client-secret')).toBeNull();
    expect(seen[2]?.h.get('cf-access-client-secret')).toBeNull();
  });
});
