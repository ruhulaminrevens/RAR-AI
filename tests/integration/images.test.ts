import { env } from 'cloudflare:workers';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleRequest, type HandlerDeps } from '../../worker/src/index';
import { ModelRegistry } from '../../worker/src/services/providers/openrouter';
import { resetDb } from './helpers';
import { makeSigner, OWNER_SUB, type TestSigner } from './jwt';

const OWNER = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const CONV = '00000000-0000-4000-8000-0000000000f1';
const HOST = 'https://rar-ai.example.workers.dev';
const APP_ORIGIN = 'http://localhost:8787';
const enc = new TextEncoder();

/** Registry: the free router accepts images; a second free model is text-only. */
const MODELS = {
  data: [
    {
      id: 'openrouter/free',
      name: 'Free Models Router',
      architecture: { input_modalities: ['text', 'image'], output_modalities: ['text'] },
      pricing: { prompt: '0', completion: '0', image: '0' },
    },
    {
      id: 'vendor/text-only:free',
      name: 'Text Only',
      architecture: { input_modalities: ['text'], output_modalities: ['text'] },
      pricing: { prompt: '0', completion: '0' },
    },
  ],
};

let signer: TestSigner;
let testEnv: typeof env;
let pending: Promise<unknown>[];
let calls: Request[];
let deps: HandlerDeps;

const ev = (obj: unknown) => `data: ${JSON.stringify(obj)}\n\n`;
const stream = (chunks: string[]) =>
  new Response(
    new ReadableStream({
      start(c) {
        for (const x of chunks) c.enqueue(enc.encode(x));
        c.close();
      },
    }),
    { headers: { 'content-type': 'text/event-stream' } },
  );

function answerFor(req: Request): Response {
  if (req.url.includes('generativelanguage')) {
    return stream([
      ev({
        candidates: [
          { content: { role: 'model', parts: [{ text: 'রসিদে ৫০০ টাকা' }] }, finishReason: 'STOP' },
        ],
        modelVersion: 'gemini-3.8-flash',
      }),
    ]);
  }
  return stream([
    ev({ model: 'x/vision:free', choices: [{ delta: { content: 'ছবিতে রসিদ' } }] }),
    ev({ choices: [{ delta: {}, finish_reason: 'stop' }] }),
    'data: [DONE]\n\n',
  ]);
}

async function call(method: string, path: string, body?: unknown) {
  const h = new Headers({ 'cf-access-jwt-assertion': await signer.sign({}) });
  if (method !== 'GET') {
    h.set('origin', APP_ORIGIN);
    h.set('content-type', 'application/json');
  }
  const init: RequestInit = { method, headers: h };
  if (body !== undefined) init.body = typeof body === 'string' ? body : JSON.stringify(body);
  return handleRequest(new Request(`${HOST}${path}`, init), testEnv, deps);
}

/** Synthetic "JPEG": correct magic bytes and size, random content (the Worker never decodes pixels). */
async function jpeg(size = 4_096, over: Record<string, unknown> = {}) {
  const bytes = new Uint8Array(size);
  // getRandomValues fills at most 64 KiB per call.
  for (let o = 0; o < size; o += 65_536)
    crypto.getRandomValues(bytes.subarray(o, Math.min(size, o + 65_536)));
  bytes.set([0xff, 0xd8, 0xff, 0xe0], 0);
  bytes.set([0xff, 0xd9], size - 2);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
  let bin = '';
  for (let o = 0; o < size; o += 8_192) bin += String.fromCharCode(...bytes.subarray(o, o + 8_192));
  return {
    id: crypto.randomUUID(),
    kind: 'image',
    name: 'রসিদ.jpg',
    mime: 'image/jpeg',
    bytes: size,
    sha256,
    data_url: `data:image/jpeg;base64,${btoa(bin)}`,
    ...over,
  };
}

function turnBody(over: Record<string, unknown> = {}) {
  return {
    request_id: crypto.randomUUID(),
    text: 'এই রসিদে মোট কত টাকা?',
    model_id: 'gemini-3.8-flash',
    provider_id: 'gemini',
    expected_revision: 0,
    ...over,
  };
}

async function send(body: unknown) {
  const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, body);
  const text = await res.text();
  await Promise.all(pending);
  pending = [];
  return { res, text };
}

const scalar = async (sql: string, ...b: unknown[]) =>
  Object.values(
    (await env.DB.prepare(sql)
      .bind(...b)
      .first<Record<string, unknown>>()) ?? { v: null },
  )[0];
const revision = async () =>
  (await scalar('SELECT revision FROM conversations WHERE id = ?1', CONV)) as number;
const errorCode = async (res: Response) => ((await res.json()) as { error: { code: string } }).error.code;

describe('gated image input (T81)', () => {
  beforeAll(async () => {
    signer = await makeSigner();
  });
  beforeEach(async () => {
    pending = [];
    calls = [];
    testEnv = {
      ...env,
      OPENROUTER_API_KEY: 'mock-key-not-real',
      FREE_MODEL_ALLOWLIST: 'openrouter/free,vendor/text-only:free',
      GEMINI_API_KEY: 'mock-gemini-key-not-real',
      GEMINI_FREE_MODELS: 'gemini-3.8-flash,gemini-3.5-flash-lite',
      GEMINI_IMAGE_MODELS: 'gemini-3.8-flash, gemini-9-not-in-free-list',
      GROQ_API_KEY: 'mock-groq-key-not-real',
      GROQ_FREE_MODELS: 'openai/gpt-oss-120b',
    };
    deps = {
      getKey: signer.getKey,
      registry: new ModelRegistry(async () => new Response(JSON.stringify(MODELS))),
      upstream: vi.fn(async (req: Request) => {
        calls.push(req);
        return answerFor(req);
      }),
      waitUntil: (p) => {
        pending.push(p);
      },
    };
    await resetDb(env.DB);
    await env.DB.batch([
      env.DB.prepare(
        "INSERT INTO owners (id, access_sub, role, created_at) VALUES (?1, ?2, 'owner', 1)",
      ).bind(OWNER, OWNER_SUB),
      env.DB.prepare('INSERT INTO settings (owner_id, updated_at) VALUES (?1, 1)').bind(OWNER),
      env.DB.prepare(
        "INSERT INTO conversations (id, owner_id, title, created_at, updated_at) VALUES (?1, ?2, 'Chat', 1, 1)",
      ).bind(CONV, OWNER),
    ]);
  });

  it('marks only verified free image-capable models with image input', async () => {
    const body = (await (await call('GET', '/api/v1/models')).json()) as {
      data: { models: { id: string; input_modalities: string[] }[] };
    };
    expect(body.data.models.map((m) => [m.id, m.input_modalities])).toEqual([
      ['openrouter/free', ['text', 'image']],
      ['vendor/text-only:free', ['text']],
      ['gemini-3.8-flash', ['text', 'image']],
      ['gemini-3.5-flash-lite', ['text']],
      ['openai/gpt-oss-120b', ['text']],
    ]);
  });

  it('sends one image inline to Gemini and stores only its metadata', async () => {
    const image = await jpeg();
    const { res } = await send(turnBody({ attachments: [image] }));
    expect(res.status).toBe(200);
    const sent = (await (calls[0] as Request).json()) as {
      contents: { role: string; parts: Record<string, unknown>[] }[];
    };
    const last = sent.contents.at(-1);
    expect(last?.role).toBe('user');
    expect(last?.parts[0]).toEqual({ text: 'এই রসিদে মোট কত টাকা?' });
    expect(last?.parts[1]).toEqual({
      inlineData: { mimeType: 'image/jpeg', data: image.data_url.slice('data:image/jpeg;base64,'.length) },
    });
    const row = await env.DB.prepare(
      'SELECT kind, name, mime, bytes, sha256, chars, text, stored FROM turn_attachments',
    ).first();
    expect(row).toEqual({
      kind: 'image',
      name: 'রসিদ.jpg',
      mime: 'image/jpeg',
      bytes: 4_096,
      sha256: image.sha256,
      chars: 0,
      text: null,
      stored: 0,
    });
    const detail = (await (await call('GET', `/api/v1/conversations/${CONV}`)).json()) as {
      data: { turns: { attachments?: unknown[] }[] };
    };
    expect(detail.data.turns[0]?.attachments).toEqual([
      { id: expect.any(String), kind: 'image', name: 'রসিদ.jpg', mime: 'image/jpeg', bytes: 4_096, chars: 0 },
    ]);
    expect(JSON.stringify(detail)).not.toContain(image.data_url.slice(30, 60));
  });

  it('sends the image as an image_url part to an image-capable OpenRouter model, beside text documents', async () => {
    const image = await jpeg();
    const doc = {
      id: crypto.randomUUID(),
      kind: 'text',
      name: 'নোট.txt',
      mime: 'text/plain',
      bytes: 10,
      sha256: 'c'.repeat(64),
      chars: 4,
      text: 'নোট১',
    };
    const { res } = await send(
      turnBody({ model_id: 'openrouter/free', provider_id: 'openrouter', attachments: [doc, image] }),
    );
    expect(res.status).toBe(200);
    const sent = (await (calls[0] as Request).json()) as { messages: { role: string; content: unknown }[] };
    const content = sent.messages.at(-1)?.content as Record<string, unknown>[];
    expect(content[0]?.type).toBe('text');
    expect(String(content[0]?.text)).toContain('নোট১');
    expect(content[1]).toEqual({ type: 'image_url', image_url: { url: image.data_url } });
    expect(await scalar("SELECT COUNT(*) FROM turn_attachments WHERE kind = 'image' AND text IS NULL")).toBe(
      1,
    );
  });

  it.each([
    ['a text-only OpenRouter model', { model_id: 'vendor/text-only:free', provider_id: 'openrouter' }],
    ['a free Gemini model not verified for images', { model_id: 'gemini-3.5-flash-lite' }],
    ['a Groq model', { model_id: 'openai/gpt-oss-120b', provider_id: 'groq' }],
  ])('refuses an image for %s with MODEL_UNAVAILABLE before acceptance', async (_n, over) => {
    const res = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ ...over, attachments: [await jpeg()] }),
    );
    expect(res.status).toBe(503);
    expect(await errorCode(res)).toBe('MODEL_UNAVAILABLE');
    expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('refuses images when the Gemini image list is empty', async () => {
    testEnv = { ...testEnv, GEMINI_IMAGE_MODELS: '' };
    const res = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ attachments: [await jpeg()] }),
    );
    expect(await errorCode(res)).toBe('MODEL_UNAVAILABLE');
  });

  it.each([
    [
      'a PNG data URL',
      async () => jpeg(64, { data_url: 'data:image/png;base64,iVBORw0KGgo=' }),
      400,
      'VALIDATION',
    ],
    [
      'wrong magic bytes',
      async () => ({ ...(await jpeg(8)), data_url: `data:image/jpeg;base64,${btoa('GIF89a!!')}` }),
      400,
      'VALIDATION',
    ],
    ['a size that does not match', async () => jpeg(64, { bytes: 65 }), 400, 'VALIDATION'],
    ['a hash that does not match', async () => jpeg(64, { sha256: 'a'.repeat(64) }), 400, 'VALIDATION'],
    ['bad base64', async () => jpeg(64, { data_url: 'data:image/jpeg;base64,/9j/@@@@' }), 400, 'VALIDATION'],
    [
      'an unknown field',
      async () => ({ ...(await jpeg(64)), url: 'https://example.invalid/a.jpg' }),
      400,
      'VALIDATION',
    ],
    ['a PNG type', async () => jpeg(64, { mime: 'image/png' }), 422, 'ATTACHMENT_UNSUPPORTED'],
    ['an image over 1.5 MiB', async () => jpeg(64, { bytes: 1_572_865 }), 413, 'ATTACHMENT_TOO_LARGE'],
  ])('rejects %s', async (_n, make, status, code) => {
    const res = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ attachments: [await make()] }),
    );
    expect(res.status).toBe(status);
    expect(await errorCode(res)).toBe(code);
    expect(await scalar('SELECT COUNT(*) FROM turns')).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it('allows one image per turn', async () => {
    const res = await call(
      'POST',
      `/api/v1/conversations/${CONV}/turns`,
      turnBody({ attachments: [await jpeg(), await jpeg()] }),
    );
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('ATTACHMENT_TOO_LARGE');
  });

  it('allows the 2.5 MiB body only for a turn with an image', async () => {
    const big = await jpeg(1_500_000);
    const ok = await send(turnBody({ attachments: [big] }));
    expect(ok.res.status).toBe(200);
    // A text-only body over 256 KiB (here: long JSON whitespace) is still refused.
    const padded = JSON.stringify(turnBody({ expected_revision: await revision() })).replace(
      '{',
      `{${' '.repeat(300_000)}`,
    );
    const res = await call('POST', `/api/v1/conversations/${CONV}/turns`, padded);
    expect(res.status).toBe(413);
    expect(await errorCode(res)).toBe('PAYLOAD_TOO_LARGE');
  });

  it('later turns mention the earlier image without re-sending it; replay compares the image hash', async () => {
    const image = await jpeg();
    const body = turnBody({ attachments: [image] });
    await send(body);
    const again = await send(body);
    expect(again.res.headers.get('content-type')).toContain('application/json');
    const conflict = await call('POST', `/api/v1/conversations/${CONV}/turns`, {
      ...body,
      attachments: [await jpeg()],
    });
    expect(await errorCode(conflict)).toBe('IDEMPOTENCY_CONFLICT');
    expect(calls).toHaveLength(1);

    await send(turnBody({ text: 'আর কিছু?', expected_revision: await revision() }));
    const sent = (await (calls[1] as Request).json()) as { contents: { parts: Record<string, unknown>[] }[] };
    expect(sent.contents[0]?.parts).toEqual([
      {
        text: 'এই রসিদে মোট কত টাকা?\n\n[image "রসিদ.jpg" was attached to this message; it is not kept and is not available now]',
      },
    ]);
    expect(JSON.stringify(sent)).not.toContain('inlineData');
  });

  it('exports image metadata only and imports it back', async () => {
    const image = await jpeg();
    await send(turnBody({ attachments: [image] }));
    const exported = (await (await call('GET', '/api/v1/export')).json()) as {
      conversations: { turns: { attachments?: unknown[] }[] }[];
    };
    expect(exported.conversations[0]?.turns[0]?.attachments).toEqual([
      { kind: 'image', name: 'রসিদ.jpg', mime: 'image/jpeg', bytes: 4_096, sha256: image.sha256 },
    ]);
    expect(JSON.stringify(exported)).not.toContain('base64');
    expect((await call('POST', '/api/v1/import', exported)).status).toBe(200);
    expect(await scalar("SELECT COUNT(*) FROM turn_attachments WHERE kind = 'image' AND stored = 0")).toBe(2);
  });

  it('never logs image data or names', async () => {
    const log = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const image = await jpeg(512, { name: 'গোপন-ছবি.jpg' });
      await send(turnBody({ attachments: [image] }));
      const all = [...log.mock.calls, ...error.mock.calls].flat().map(String).join('\n');
      expect(all).not.toContain('গোপন-ছবি');
      expect(all).not.toContain(image.data_url.slice(23, 60));
    } finally {
      log.mockRestore();
      error.mockRestore();
    }
  });
});
