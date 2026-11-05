import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type { BackupDocument } from '../../shared/contracts/backup';
import { handleRequest } from '../../worker/src/index';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const C1 = '00000000-0000-4000-8000-0000000000e1';
const C2 = '00000000-0000-4000-8000-0000000000e2';
const UNICODE = 'হিসাব ✓ 🙂 "quotes" \\ back\nnew line\ttab — ১২৩';

let signer: TestSigner;

async function exportCall(headers: Record<string, string> = {}, token: string | null = 'sign') {
  const h = new Headers(headers);
  if (token) h.set('cf-access-jwt-assertion', await signer.sign({}));
  return handleRequest(new Request('https://rar-ai.example.workers.dev/api/v1/export', { headers: h }), env, {
    getKey: signer.getKey,
  });
}

async function insertTurn(
  conv: string,
  ordinal: number,
  status: string,
  input: string,
  output: string,
  requestId = crypto.randomUUID(),
) {
  const terminal = ['completed', 'failed', 'interrupted'].includes(status);
  await env.DB.prepare(
    `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model,
                        provider_id, status, error_code, created_at, finished_at)
     VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'openrouter/free', 'openrouter', ?8, ?9, ?10, ?11)`,
  )
    .bind(
      crypto.randomUUID(),
      requestId,
      OWNER,
      conv,
      ordinal,
      input,
      output,
      status,
      status === 'failed' || status === 'interrupted' ? 'PROVIDER_ERROR' : null,
      1_000 + ordinal,
      terminal ? 2_000 + ordinal : null,
    )
    .run();
}

describe('GET /api/v1/export (T13)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare(
        "INSERT INTO settings (owner_id, theme, locale, revision, updated_at) VALUES (?1, 'dark', 'en', 3, 1)",
      ).bind(OWNER),
      env.DB.prepare(
        'INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, 10, 10), (?4, ?2, ?5, 20, 20)',
      ).bind(C1, OWNER, 'বাজেট ২০২৬', C2, 'Second 🙂'),
    ]);
  });

  it('exports a versioned owned snapshot with exact Unicode round trip', async () => {
    await insertTurn(C1, 1, 'completed', UNICODE, `উত্তর: ${UNICODE}`);
    await insertTurn(C1, 2, 'failed', 'আবার?', '');
    await insertTurn(C2, 1, 'interrupted', 'থামুন', 'অর্ধেক');
    const res = await exportCall();
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(res.headers.get('content-disposition')).toMatch(
      /^attachment; filename="rar-ai-backup-\d{4}-\d{2}-\d{2}\.json"$/,
    );
    expect(res.headers.get('cache-control')).toBe('no-store');
    const doc = (await res.json()) as BackupDocument;
    expect(doc.schema_version).toBe(2);
    expect(doc.memories).toEqual({ profile: null, notes: [] });
    expect(typeof doc.exported_at).toBe('number');
    expect(doc.settings).toEqual({ theme: 'dark', locale: 'en' });
    expect(doc.omitted_active_count).toBe(0);
    expect(doc.conversations).toEqual([
      {
        title: 'বাজেট ২০২৬',
        created_at: 10,
        turns: [
          {
            input_text: UNICODE,
            output_text: `উত্তর: ${UNICODE}`,
            model_id: 'openrouter/free',
            provider_id: 'openrouter',
            status: 'completed',
            created_at: 1_001,
          },
          {
            input_text: 'আবার?',
            output_text: '',
            model_id: 'openrouter/free',
            provider_id: 'openrouter',
            status: 'failed',
            created_at: 1_002,
          },
        ],
      },
      {
        title: 'Second 🙂',
        created_at: 20,
        turns: [
          {
            input_text: 'থামুন',
            output_text: 'অর্ধেক',
            model_id: 'openrouter/free',
            provider_id: 'openrouter',
            status: 'interrupted',
            created_at: 1_001,
          },
        ],
      },
    ]);
  });

  it('omits active turns explicitly and never includes identity, IDs, leases or usage', async () => {
    await insertTurn(C1, 1, 'completed', 'q', 'a');
    const active = crypto.randomUUID();
    await insertTurn(C1, 2, 'dispatching', 'চলমান প্রশ্ন', '', active);
    await env.DB.prepare('UPDATE owners SET lease_request_id = ?1, lease_expires_at = ?2')
      .bind(active, Date.now() + 60_000)
      .run();
    await env.DB.prepare(
      "INSERT INTO usage_buckets (owner_id, kind, bucket_start, attempts, updated_at) VALUES (?1, 'day', 0, 7, 1)",
    )
      .bind(OWNER)
      .run();
    const text = await (await exportCall()).text();
    const doc = JSON.parse(text) as BackupDocument;
    expect(doc.omitted_active_count).toBe(1);
    expect(text).not.toContain('চলমান প্রশ্ন');
    for (const secret of [
      OWNER,
      OWNER_SUB,
      C1,
      C2,
      active,
      'attempts',
      'lease',
      'revision',
      'request_id',
      'owner',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('exports settings and empty conversations', async () => {
    const doc = (await (await exportCall()).json()) as BackupDocument;
    expect(doc.conversations.map((c) => c.turns.length)).toEqual([0, 0]);
  });

  it('fails explicitly with EXPORT_TOO_LARGE instead of truncating (more than 100 conversations)', async () => {
    const stmts = Array.from({ length: 99 }, (_, i) =>
      env.DB.prepare(
        'INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, 30, 30)',
      ).bind(`00000000-0000-4000-8000-${(1000 + i).toString().padStart(12, '0')}`, OWNER, `c${i}`),
    );
    await env.DB.batch(stmts);
    const res = await exportCall();
    expect(res.status).toBe(413);
    const body = (await res.json()) as { error: { code: string; message: string } };
    expect(body.error.code).toBe('EXPORT_TOO_LARGE');
  });

  it('fails explicitly when content exceeds 5 MiB', async () => {
    const big = 'অ'.repeat(32_000);
    const stmts = [];
    for (let i = 1; i <= 60; i += 1) {
      stmts.push(
        env.DB.prepare(
          `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text, requested_model, status, created_at, finished_at)
           VALUES (?1, ?2, ?3, ?4, ?5, 'q', ?6, 'openrouter/free', 'completed', 1, 2)`,
        ).bind(crypto.randomUUID(), crypto.randomUUID(), OWNER, C1, i, big),
      );
    }
    await env.DB.batch(stmts);
    expect((await exportCall()).status).toBe(413);
  });

  it('requires a verified JWT and rejects cross-site requests', async () => {
    expect((await exportCall({}, null)).status).toBe(401);
    expect((await exportCall({ 'sec-fetch-site': 'cross-site' })).status).toBe(403);
  });
});
