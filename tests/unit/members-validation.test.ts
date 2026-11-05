import { describe, expect, it } from 'vitest';
import { normalizeEmail } from '../../worker/src/repositories/users';
import { personDailyLimit } from '../../worker/src/services/quota';
import {
  parseMemberCreate,
  parseMemberDelete,
  parseMemberName,
  parseMemberPatch,
} from '../../worker/src/validation/members';

const ID = 'a1a1a1a1-a1a1-4a1a-8a1a-a1a1a1a1a1a1';

describe('member identity and admin validation (T89)', () => {
  it('normalizes verified emails and rejects implausible ones', () => {
    expect(normalizeEmail('  Rahim.Uddin@Gmail.COM ')).toBe('rahim.uddin@gmail.com');
    expect(normalizeEmail('a+tag@example.co.uk')).toBe('a+tag@example.co.uk');
    for (const bad of [
      '',
      'no-at',
      '@example.com',
      'a@',
      'a@b',
      'a b@example.com',
      'a@exa mple.com',
      7,
      null,
    ]) {
      expect(normalizeEmail(bad)).toBeNull();
    }
    expect(normalizeEmail(`${'a'.repeat(250)}@x.co`)).toBeNull();
  });

  it('keeps member names to one NFC line of at most 60 characters', () => {
    expect(parseMemberName('  রহিম  ')).toEqual({ ok: true, value: 'রহিম' });
    // Decomposed য় (য + nukta) and the composed form compare equal after NFC.
    expect(parseMemberName('য়')).toEqual(parseMemberName('য়'));
    expect(parseMemberName('ক'.repeat(60)).ok).toBe(true);
    expect(parseMemberName('ক'.repeat(61)).ok).toBe(false);
    expect(parseMemberName('a\u0000b').ok).toBe(false);
    expect(parseMemberName(5).ok).toBe(false);
  });

  it('accepts only strict create, patch and delete bodies', () => {
    expect(parseMemberCreate({ id: ID, email: 'X@Example.com', daily_free_limit: 3 })).toEqual({
      ok: true,
      value: { id: ID, email: 'x@example.com', display_name: '', daily_free_limit: 3 },
    });
    for (const body of [
      { id: ID, email: 'x@example.com', daily_free_limit: 3, role: 'owner' },
      { id: ID.toUpperCase(), email: 'x@example.com', daily_free_limit: 3 },
      { id: ID, email: 'x@example.com', daily_free_limit: '3' },
      { id: ID, email: 'x@example.com', daily_free_limit: 1001 },
      [],
      null,
    ]) {
      expect(parseMemberCreate(body).ok).toBe(false);
    }
    expect(parseMemberPatch({ status: 'suspended', expected_revision: 2 })).toEqual({
      ok: true,
      value: { status: 'suspended', expected_revision: 2 },
    });
    expect(parseMemberPatch({ expected_revision: 2 }).ok).toBe(false);
    expect(parseMemberPatch({ status: 'owner', expected_revision: 2 }).ok).toBe(false);
    expect(parseMemberPatch({ email: 'y@example.com', expected_revision: 2 }).ok).toBe(false);
    expect(parseMemberDelete({ expected_revision: 1, delete_data: true }).ok).toBe(true);
    expect(parseMemberDelete({ expected_revision: 1, delete_data: 'yes' }).ok).toBe(false);
    expect(parseMemberDelete({ expected_revision: 1 }).ok).toBe(false);
  });

  it("bounds a member's free day cap by the owner-set share; the owner keeps the provider cap", () => {
    const env = { DAILY_ATTEMPT_LIMIT: '45', GEMINI_DAILY_LIMIT: '20' };
    expect(personDailyLimit(env, 'openrouter', { role: 'owner', dailyFreeLimit: 0 })).toBe(45);
    expect(personDailyLimit(env, 'openrouter', { role: 'member', dailyFreeLimit: 5 })).toBe(5);
    expect(personDailyLimit(env, 'gemini', { role: 'member', dailyFreeLimit: 500 })).toBe(20);
    expect(personDailyLimit(env, 'openrouter', { role: 'member', dailyFreeLimit: 0 })).toBe(0);
  });
});
