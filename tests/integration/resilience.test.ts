/**
 * T23 — failure budgets and own-API latency in the local Worker runtime
 * (docs/01_PRD.md N03/N04/N06). A storage outage fails closed with a retryable
 * 503 and no provider call; an outage in the middle of a generation leaves a
 * turn that stale-lease recovery closes as interrupted without replay; and the
 * Worker's own handling time (local D1, mocked provider, no Access/network) stays
 * well under the 500 ms p95 target. Staging latency is measured separately.
 */
import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = '0d0d0d0d-0d0d-4d0d-8d0d-0d0d0d0d0d0d';
const CONV = '0c0c0c0c-0c0c-4c0c-8c0c-0c0c0c0c0c0c';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const enc = new TextEncoder();

let signer: TestSigner;
let upstreamCalls: number;
let pending: Promise<unknown>[];
let onUpstream: () => void;

function deps(): HandlerDeps {
  return {
    getKey: signer.getKey,
    registry: new ModelRegistry(
      async () =>
        new Response(
          JSON.stringify({
            data: [
              {
                id: 'openrouter/free',
                name: 'Free Models Router',
                architecture: { input_modalities: ['text'], output_modalities: ['text'] },
                pricing: { prompt: '0', completion: '0' },
              },
            ],
          }),
        ),
    ),
    upstream: vi.fn(async () => {
      upstreamCalls += 1;
      onUpstream();
      return new Response(
        new ReadableStream({
          start(c) {
            c.enqueue(
              enc.encode(
                `data: ${JSON.stringify({ model: 'x/y', choices: [{ delta: { content: 'উত্তর' }, finish_reason: 'stop' }] })}\n\ndata: [DONE]\n\n`,
              ),
            );
            c.close();
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }),
    waitUntil: (p) => {
      pending.push(p.catch(() => undefined));
    },
  };
}

/** A D1 binding that fails every statement while `down()` is true (identity lookups optionally spared). */
function flakyDb(down: () => boolean, spareIdentity = false): D1Database {
  const real = env.DB;
  const failing = (sql: string) =>
    down() && !(spareIdentity && /FROM owners WHERE access_sub|SET last_active_at/.test(sql));
  const wrap = (stmt: D1PreparedStatement, sql: string): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop) {
        if (prop === 'bind') return (...args: unknown[]) => wrap(target.bind(...args), sql);
        if (['first', 'all', 'run', 'raw'].includes(String(prop)) && failing(sql)) {
          return () => Promise.reject(new Error('D1_ERROR: simulated outage (internal detail)'));
        }
        const value = Reflect.get(target, prop) as unknown;
        return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
      },
    });
  return new Proxy(real, {
    get(target, prop) {
      if (prop === 'prepare') return (sql: string) => wrap(target.prepare(sql), sql);
      if (prop === 'batch') {
        return (stmts: D1PreparedStatement[]) =>
          down()
            ? Promise.reject(new Error('D1_ERROR: simulated outage (internal detail)'))
            : target.batch(stmts);
      }
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === 'function' ? (value as (...a: unknown[]) => unknown).bind(target) : value;
    },
  }) as D1Database;
}

async function call(db: D1Database, method: string, path: string, body?: unknown) {
  const h = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}, { subject: OWNER_SUB }) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = JSON.stringify(body);
  const started = performance.now();
  const res = await handleRequest(
    new Request(`${HOST}${path}`, init),
    { ...env, DB: db, OPENROUTER_API_KEY: 'mock-key' },
    deps(),
  );
  const text = await res.text();
  return { status: res.status, text, ms: performance.now() - started };
}

beforeAll(async () => {
  signer = await makeSigner();
});

beforeEach(async () => {
  upstreamCalls = 0;
  pending = [];
  onUpstream = () => undefined;
  await resetDb(env.DB);
  await env.DB.batch([
    env.DB.prepare("INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)").bind(
      OWNER,
      OWNER_SUB,
    ),
    env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
    env.DB.prepare(
      "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'হিসাব', 1, 1)",
    ).bind(CONV, OWNER),
  ]);
});

describe('storage outage (T23)', () => {
  it('fails closed with a retryable 503 everywhere, leaks no internal detail and calls no provider', async () => {
    const db = flakyDb(() => true);
    for (const [method, path, body] of [
      ['GET', '/api/v1/me'],
      ['GET', '/api/v1/conversations'],
      [
        'POST',
        `/api/v1/conversations/${CONV}/turns`,
        {
          request_id: crypto.randomUUID(),
          text: 'প্রশ্ন',
          model_id: 'openrouter/free',
          expected_revision: 0,
        },
      ],
    ] as [string, string, unknown?][]) {
      const r = await call(db, method, path, body);
      const json = JSON.parse(r.text) as { error: { code: string; retryable: boolean; message: string } };
      expect([path, r.status, json.error.code, json.error.retryable]).toEqual([
        path,
        503,
        'STORAGE_UNAVAILABLE',
        true,
      ]);
      expect(r.text).not.toMatch(/D1_ERROR|simulated|internal detail|SQL/i);
    }
    expect(upstreamCalls).toBe(0);
  });

  it('after sign-in succeeds, every read and write route answers 503 STORAGE_UNAVAILABLE without a provider call', async () => {
    const db = flakyDb(() => true, true);
    const routes: [string, string, unknown?][] = [
      ['GET', '/api/v1/conversations'],
      ['GET', `/api/v1/conversations/${CONV}`],
      ['GET', '/api/v1/settings'],
      ['GET', '/api/v1/memories'],
      ['GET', '/api/v1/usage'],
      ['GET', '/api/v1/export'],
      ['POST', '/api/v1/conversations', { id: crypto.randomUUID(), title: 'x' }],
      ['PATCH', `/api/v1/conversations/${CONV}`, { title: 'y', expected_revision: 0 }],
      ['PATCH', '/api/v1/settings', { theme: 'dark', locale: 'bn', expected_revision: 0 }],
      [
        'POST',
        `/api/v1/conversations/${CONV}/turns`,
        {
          request_id: crypto.randomUUID(),
          text: 'প্রশ্ন',
          model_id: 'openrouter/free',
          expected_revision: 0,
        },
      ],
    ];
    for (const [method, path, body] of routes) {
      const r = await call(db, method, path, body);
      expect([method, path, r.status]).toEqual([method, path, 503]);
      expect(JSON.parse(r.text).error.code).toBe('STORAGE_UNAVAILABLE');
    }
    expect(upstreamCalls).toBe(0);
    // Nothing was written by any of them.
    expect(
      await env.DB.prepare('SELECT revision, title FROM conversations WHERE id = ?1').bind(CONV).first(),
    ).toEqual({
      revision: 0,
      title: 'হিসাব',
    });
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM turns').first()).toEqual({ n: 0 });
  });

  it('an outage during a generation leaves the turn for stale-lease recovery: interrupted, attempt kept, never replayed', async () => {
    let outage = false;
    onUpstream = () => {
      outage = true; // the database disappears right after the provider call starts
    };
    const db = flakyDb(() => outage);
    const send = await call(db, 'POST', `/api/v1/conversations/${CONV}/turns`, {
      request_id: crypto.randomUUID(),
      text: 'প্রশ্ন',
      model_id: 'openrouter/free',
      expected_revision: 0,
    });
    expect(send.status).toBe(200);
    await Promise.all(pending);
    expect(upstreamCalls).toBe(1);
    const stuck = await env.DB.prepare('SELECT id, status FROM turns').first<{
      id: string;
      status: string;
    }>();
    expect(['accepted', 'dispatching']).toContain(stuck?.status);
    // Storage is back and the lease has run out: the next read closes the turn honestly.
    outage = false;
    await env.DB.prepare('UPDATE owners SET lease_expires_at = 1 WHERE id = ?1').bind(OWNER).run();
    const read = await call(env.DB, 'GET', `/api/v1/turns/${stuck?.id}`);
    expect(read.status).toBe(200);
    expect(JSON.parse(read.text).data.turn).toMatchObject({
      status: 'interrupted',
      error_code: 'LEASE_EXPIRED',
    });
    expect(upstreamCalls).toBe(1);
    expect(
      await env.DB.prepare("SELECT attempts FROM usage_buckets WHERE kind = 'day'").first<{
        attempts: number;
      }>(),
    ).toEqual({ attempts: 1 });
  });
});

describe('own API handling time (T23, local D1, provider mocked)', () => {
  it('keeps p95 well under 500 ms for the common routes with a full history', async () => {
    // 99 conversations (one below the per-person cap of 100, so POST can still create) with 5 turns each.
    const stmts: D1PreparedStatement[] = [];
    for (let i = 0; i < 98; i += 1) {
      const conv = crypto.randomUUID();
      stmts.push(
        env.DB.prepare(
          'INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?4)',
        ).bind(conv, OWNER, `কথোপকথন ${i}`, i + 2),
      );
      for (let o = 1; o <= 5; o += 1) {
        stmts.push(
          env.DB.prepare(
            `INSERT INTO turns (id, request_id, owner_id, conversation_id, ordinal, input_text, output_text,
                                requested_model, status, created_at, finished_at)
             VALUES (?1, ?2, ?3, ?4, ?5, 'প্রশ্ন', ?6, 'openrouter/free', 'completed', 1, 2)`,
          ).bind(crypto.randomUUID(), crypto.randomUUID(), OWNER, conv, o, 'উত্তর '.repeat(200)),
        );
      }
    }
    for (let i = 0; i < stmts.length; i += 90) await env.DB.batch(stmts.slice(i, i + 90));

    const routes: [string, string, (() => unknown)?][] = [
      ['GET', '/api/v1/me'],
      ['GET', '/api/v1/settings'],
      ['GET', '/api/v1/usage'],
      ['GET', '/api/v1/models'],
      ['GET', '/api/v1/conversations'],
      ['GET', '/api/v1/conversations?q=%E0%A6%95%E0%A6%A5%E0%A7%8B'],
      ['GET', `/api/v1/conversations/${CONV}`],
      ['GET', '/api/v1/memories'],
      ['POST', '/api/v1/conversations', () => ({ id: crypto.randomUUID(), title: 'নতুন' })],
    ];
    const report: Record<string, { p50: number; p95: number; max: number }> = {};
    for (const [method, path, body] of routes) {
      const times: number[] = [];
      for (let i = 0; i < 20; i += 1) {
        // POST creates up to the 100-conversation cap; delete the new one again to stay under it.
        const r = await call(env.DB, method, path, body?.());
        expect([path, r.status < 300]).toEqual([path, true]);
        times.push(r.ms);
        if (method === 'POST')
          await env.DB.prepare('DELETE FROM conversations WHERE title = ?1').bind('নতুন').run();
      }
      times.sort((a, b) => a - b);
      report[`${method} ${path}`] = {
        p50: Math.round(times[Math.floor(times.length * 0.5)] ?? 0),
        p95: Math.round(times[Math.ceil(times.length * 0.95) - 1] ?? 0),
        max: Math.round(times[times.length - 1] ?? 0),
      };
    }
    console.info(`T23 local handling time (ms): ${JSON.stringify(report)}`);
    for (const [route, t] of Object.entries(report)) expect([route, t.p95 < 500]).toEqual([route, true]);
  });
});
