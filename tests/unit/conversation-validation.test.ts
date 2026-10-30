import { describe, expect, it } from 'vitest';
import {
  likeContains,
  listCursor,
  parseListQuery,
  parseTitle,
  parseTurnPageQuery,
  turnCursor,
} from '../../worker/src/validation/conversations';

describe('conversation validation (T07)', () => {
  it('escapes LIKE wildcards and the escape character', () => {
    expect(likeContains('50%_a\\b')).toBe('%50\\%\\_a\\\\b%');
  });

  it('trims titles and counts code points', () => {
    expect(parseTitle('  হিসাব  ')).toEqual({ ok: true, value: 'হিসাব' });
    expect(parseTitle(' ')).toEqual({ ok: false });
    expect(parseTitle('tab\tinside')).toEqual({ ok: false });
    expect(parseTitle('🙂'.repeat(120)).ok).toBe(true);
  });

  it('round-trips list cursors only for the same normalized query', () => {
    const cursor = listCursor('alpha', 10, '00000000-0000-4000-8000-000000000001');
    const same = parseListQuery(new URLSearchParams({ query: ' alpha ', cursor }));
    expect(same).toEqual({
      ok: true,
      value: {
        query: 'alpha',
        limit: 30,
        after: { updatedAt: 10, id: '00000000-0000-4000-8000-000000000001' },
      },
    });
    expect(parseListQuery(new URLSearchParams({ query: 'beta', cursor })).ok).toBe(false);
  });

  it('does not accept a list cursor as a turn cursor', () => {
    const conv = '00000000-0000-4000-8000-000000000001';
    expect(parseTurnPageQuery(new URLSearchParams({ cursor: turnCursor(conv, 5) }), conv)).toEqual({
      ok: true,
      value: { limit: 100, beforeOrdinal: 5 },
    });
    expect(parseTurnPageQuery(new URLSearchParams({ cursor: listCursor('', 1, conv) }), conv).ok).toBe(false);
  });
});
