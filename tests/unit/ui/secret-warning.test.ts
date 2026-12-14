import { describe, expect, it } from 'vitest';
import type { AttachmentInput } from '../../../shared/contracts/conversations';
import { evaluateSecrets, secretTextHash } from '../../../shared/router/secretGuard';
import { ApiFailure, secretFindingDetails } from '../../../web/src/lib/api';
import {
  buildOverride,
  canConfirm,
  checkOutgoing,
  fromServer,
  outgoingKey,
} from '../../../web/src/features/chat/secretWarning';

// Synthetic fixtures only (split so no scanner sees a key-shaped literal).
const GROQ = `${'gs'}k_${'Q'.repeat(44)}`;
const CARD = `${'4111'} ${'1111'} ${'1111'} ${'1111'}`;
const PASSWORD = 'password: Dhaka2026!';

const doc = (id: string, text: string): AttachmentInput => ({
  id,
  kind: 'text',
  name: `${id}.txt`,
  mime: 'text/plain',
  bytes: text.length,
  sha256: '0'.repeat(64),
  chars: text.length,
  text,
});

describe('composer secret check (T128b)', () => {
  it('passes ordinary text and flags each tier from text or attachments', () => {
    expect(checkOutgoing('বাজেট সারাংশ দিন', [])).toBeNull();
    expect(checkOutgoing(`key ${GROQ}`, [])).toEqual({
      tier: 'block',
      findings: [{ kind: 'api_key', count: 1 }],
      fromServer: false,
    });
    const state = checkOutgoing('এই ফাইল দেখুন', [doc('a', `card ${CARD}`)]);
    expect(state?.tier).toBe('confirm');
    expect(state?.findings).toEqual([{ kind: 'card_number', count: 1 }]);
  });

  it('a block finding alongside confirm findings makes the whole message block', () => {
    const state = checkOutgoing(`${PASSWORD} ${GROQ}`, []);
    expect(state?.tier).toBe('block');
    expect(state && canConfirm(state)).toBe(false);
  });

  it('never offers confirmation for Block, even if the state claims confirm', async () => {
    const forged = {
      tier: 'confirm' as const,
      findings: [{ kind: 'api_key' as const, count: 1 }],
      fromServer: false,
    };
    expect(canConfirm(forged)).toBe(false);
    expect(await buildOverride(forged, GROQ, [])).toBeNull();
    const server = fromServer('SECRET_CONFIRM_REQUIRED', { kinds: ['private_key'], counts: [1] });
    expect(server.tier).toBe('block');
    expect(canConfirm(server)).toBe(false);
    expect(fromServer('SECRET_BLOCKED', { kinds: ['password'], counts: [2] }).tier).toBe('block');
  });

  it('override hash matches the server and allows exactly that message', async () => {
    const text = `${PASSWORD} এবং ${CARD}`;
    const docs = [doc('a', 'note')];
    const state = checkOutgoing(text, docs);
    expect(state?.tier).toBe('confirm');
    const override = state ? await buildOverride(state, text, docs) : null;
    expect(override?.text_sha256).toBe(await secretTextHash(text, ['note']));
    const server = (t: string) =>
      evaluateSecrets(
        t,
        ['note'],
        override ? { kinds: override.kinds, textSha256: override.text_sha256 } : null,
      );
    expect((await server(text)).action).toBe('allow_override');
    expect((await server(`${text} `)).action).toBe('confirm');
  });

  it('outgoing key changes when the text or any attachment changes', () => {
    const base = outgoingKey('a', [doc('x', 'one')]);
    expect(outgoingKey('a', [doc('x', 'one')])).toBe(base);
    expect(outgoingKey('a ', [doc('x', 'one')])).not.toBe(base);
    expect(outgoingKey('a', [doc('x', 'two')])).not.toBe(base);
    expect(outgoingKey('a', [doc('y', 'one')])).not.toBe(base);
    expect(outgoingKey('a', [])).not.toBe(base);
  });
});

describe('SECRET_* error details from the server', () => {
  it('accepts only known, unique kinds with bounded positive counts', () => {
    expect(secretFindingDetails({ kinds: ['api_key', 'password'], counts: [1, 3] })).toEqual({
      kinds: ['api_key', 'password'],
      counts: [1, 3],
    });
    for (const bad of [
      null,
      'x',
      { kinds: [], counts: [] },
      { kinds: ['api_key'], counts: [] },
      { kinds: ['api_key', 'api_key'], counts: [1, 1] },
      { kinds: ['ssn'], counts: [1] },
      { kinds: ['api_key'], counts: [0] },
      { kinds: ['api_key'], counts: [1.5] },
      { kinds: ['api_key'], counts: [10_000] },
      { kinds: ['api_key'], counts: ['1'] },
    ]) {
      expect(secretFindingDetails(bad)).toBeNull();
    }
  });

  it('ApiFailure keeps only kinds and counts, never text', () => {
    const err = new ApiFailure('SECRET_BLOCKED', 422, 'req-1', false, null, {
      kinds: ['api_key'],
      counts: [1],
    });
    expect(JSON.stringify(err.secret)).toBe('{"kinds":["api_key"],"counts":[1]}');
  });
});
