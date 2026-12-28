import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  SYNTHETIC_OFFICE_DEMO,
  TALLY_BODY_MAX_BYTES,
  type TallyReconcileResponse,
} from '../../shared/office/tallyBridge';
import { handleRequest } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { seedOwner } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

let signer: TestSigner;
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';
const URL_PATH = 'https://rar-ai.example.workers.dev/api/v1/admin/office/tally-reconcile';

async function call(
  body: unknown,
  opts: {
    role?: 'owner' | 'member' | 'none';
    origin?: string;
    contentType?: string;
    rawBody?: string;
  } = {},
) {
  const role = opts.role ?? 'owner';
  const headers = new Headers();
  headers.set('content-type', opts.contentType ?? 'application/json');
  headers.set('origin', opts.origin ?? env.APP_ORIGIN);
  headers.set('sec-fetch-site', 'same-origin');
  if (role !== 'none') {
    headers.set(
      'cf-access-jwt-assertion',
      await signer.sign({}, { subject: role === 'owner' ? OWNER_SUB : 'member-sub-169' }),
    );
  }
  const upstream = vi.fn(async () => {
    throw new Error('Office OS reconcile must never invoke upstream AI');
  });
  const res = await handleRequest(
    new Request(URL_PATH, {
      method: 'POST',
      headers,
      body: opts.rawBody ?? JSON.stringify(body),
    }),
    env,
    {
      getKey: signer.getKey,
      upstream,
      registry: new ModelRegistry(upstream),
      now: () => 1_770_000_000_000,
    },
  );
  expect(upstream).not.toHaveBeenCalled();
  return res;
}

async function tableSnapshot(): Promise<Record<string, number>> {
  const tables = [
    'owners',
    'conversations',
    'turns',
    'memories',
    'knowledge_notes',
    'decision_memory',
    'tasks',
    'devices',
    'egress_records',
  ];
  const counts: Record<string, number> = {};
  for (const table of tables) {
    const row = await env.DB.prepare(`SELECT COUNT(*) AS n FROM ${table}`).first<{ n: number }>();
    counts[table] = row?.n ?? 0;
  }
  return counts;
}

describe('POST /api/v1/admin/office/tally-reconcile (T169)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });

  beforeEach(async () => {
    await seedOwner(env.DB);
    await env.DB.prepare('UPDATE owners SET access_sub = ?1').bind(OWNER_SUB).run();
    await env.DB.prepare(
      "INSERT INTO owners (id, access_sub, email, role, created_at) VALUES (?1, 'member-sub-169', 'member169@example.com', 'member', 1)",
    )
      .bind(MEMBER_ID)
      .run();
  });

  it('reconciles synthetic demo with SHA-256 source bindings, 0 D1 mutations, and 0 AI calls', async () => {
    const before = await tableSnapshot();

    const res = await call(SYNTHETIC_OFFICE_DEMO);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');

    const payload = (await res.json()) as { data: TallyReconcileResponse };
    const data = payload.data;
    expect(data.schema).toBe(1);
    expect(data.policy).toBe('rar-office-tally-v1');
    expect(data.posting_locked).toBe(true);
    expect(data.read_only).toBe(true);
    expect(data.authorization).toBe(false);
    expect(data.execution).toBe('NOT_RUN');
    expect(data.zero_ai_calls).toBe(true);
    expect(data.source_binding.bundle_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(data.source_binding.tally_xml_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(data.source_binding.cashbook_csv_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(data.source_binding.bom_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(data.source_binding.computed_at).toBeGreaterThan(0);
    expect(data.summary.net_variance_paisa).toBe(695_000);
    expect(data.bom_audit.excess_count).toBe(1);

    const after = await tableSnapshot();
    expect(after).toEqual(before);
  });

  it('refuses members (403), unauthenticated callers (401), and cross-origin posts (403)', async () => {
    expect((await call(SYNTHETIC_OFFICE_DEMO, { role: 'member' })).status).toBe(403);
    expect((await call(SYNTHETIC_OFFICE_DEMO, { role: 'none' })).status).toBe(401);
    expect((await call(SYNTHETIC_OFFICE_DEMO, { origin: 'https://evil.example' })).status).toBe(403);
  });

  it('blocks P3 secrets BEFORE parsing with 422 P3_BLOCKED and never echoes matched text', async () => {
    // Construct secret-shaped fixtures dynamically so repository secret-scan stays clean.
    const fakeApiKey = ['sk', 'or', 'v1', 'a'.repeat(48)].join('-');
    const fakePrivateKeyHeader = ['-----BEGIN ', 'RSA PRIVATE KEY', '-----'].join('');

    const res1 = await call({
      tally_xml: `<ENVELOPE><VOUCHER><DATE>20261227</DATE><VOUCHERNUMBER>V1</VOUCHERNUMBER><NARRATION>${fakeApiKey}</NARRATION><AMOUNT>100</AMOUNT></VOUCHER></ENVELOPE>`,
      cashbook_csv: 'date,voucher_no,party,amount\n2026-12-27,V1,Test,100',
    });
    expect(res1.status).toBe(422);
    const text1 = await res1.text();
    expect(text1).toContain('P3_BLOCKED');
    expect(text1).not.toContain(fakeApiKey);

    const res2 = await call({
      tally_xml: '<ENVELOPE/>',
      cashbook_csv: `date,voucher_no,party,amount\n2026-12-27,V2,${fakePrivateKeyHeader},100`,
    });
    expect(res2.status).toBe(422);
    const text2 = await res2.text();
    expect(text2).toContain('P3_BLOCKED');
    expect(text2).not.toContain(fakePrivateKeyHeader);
  });

  it('rejects XXE XML (400 VALIDATION) and payloads above 512 KiB (413 PAYLOAD_TOO_LARGE)', async () => {
    const xxeRes = await call({
      tally_xml: '<!DOCTYPE a [<!ENTITY x SYSTEM "file:///etc/passwd">]><ENVELOPE/>',
      cashbook_csv: '',
    });
    expect(xxeRes.status).toBe(400);
    expect(await xxeRes.text()).toContain('VALIDATION');

    const bigBody = JSON.stringify({
      tally_xml: 'a'.repeat(TALLY_BODY_MAX_BYTES + 1024),
      cashbook_csv: '',
    });
    const bigRes = await call(null, { rawBody: bigBody });
    expect(bigRes.status).toBe(413);
    expect(await bigRes.text()).toContain('PAYLOAD_TOO_LARGE');
  });
});
