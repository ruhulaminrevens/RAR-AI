import { expect, test, type Page } from '@playwright/test';
import { fail, MODELS, mockApi, modelPicker, ok, pickModel, sse, turn, type MockApi } from './fixtures';

const TURN_ID = '00000000-0000-4000-8000-0000000000a1';
const CONV_RE = /^\/api\/v1\/conversations\/([0-9a-f-]{36})$/;

interface Ctx {
  api: MockApi;
  posts: Record<string, unknown>[];
  conversationId: () => string;
}

/** Owner with models; conversation create echoes the client ID; turns are configured per test. */
async function setup(page: Page): Promise<Ctx> {
  const api = await mockApi(page);
  const posts: Record<string, unknown>[] = [];
  let convId = '';
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('POST /api/v1/conversations', async (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    convId = body.id;
    posts.push({ kind: 'conversation', ...body });
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    posts.push({ kind: 'turn', ...(route.request().postDataJSON() as object) });
    const handler = api.handlers.get('POST turns');
    if (handler) return handler(route);
    return sse(route, [
      ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
      ['delta', { turn_id: TURN_ID, text: 'আয় **বেড়েছে**' }],
      ['delta', { turn_id: TURN_ID, text: ' ১০%' }],
      [
        'completed',
        {
          turn_id: TURN_ID,
          conversation_revision: 2,
          status: 'completed',
          actual_model: 'vendor/routed:free',
        },
      ],
    ]);
  });
  await page.route(/\/api\/v1\/conversations\/[0-9a-f-]{36}$/, async (route) => {
    const id = CONV_RE.exec(new URL(route.request().url()).pathname)?.[1] ?? '';
    api.calls.push(`GET conversation`);
    const handler = api.handlers.get('GET conversation');
    if (handler) return handler(route);
    return ok(route, {
      conversation: { id, title: 'বাজেট', revision: 2, created_at: 1, updated_at: 2 },
      turns: [turn({ conversation_id: id, input_text: 'বাজেট সারাংশ', output_text: 'আয় **বেড়েছে** ১০%' })],
      next_cursor: null,
    });
  });
  return { api, posts, conversationId: () => convId };
}

async function acceptNotice(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'বার্তা' });

test.describe('chat composer and streamed messages (T17)', () => {
  test('first send: provider notice, conversation + turn requests, streamed Markdown answer', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await expect(page.getByRole('combobox', { name: 'Model' })).toHaveAttribute('data-value', 'auto');
    await expect(page.getByText('Free', { exact: true })).toBeVisible();
    await composer(page).fill('বাজেট সারাংশ দিন');

    await page.getByRole('button', { name: 'পাঠান' }).click();
    const dialog = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
    await dialog.getByRole('button', { name: 'বাতিল' }).click();
    await expect(dialog).toBeHidden();
    expect(ctx.posts).toEqual([]);
    await expect(composer(page)).toHaveValue('বাজেট সারাংশ দিন');

    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    // The conversation id is only known once the mocked POST has run, so wait for the URL first
    // and compare with the recorded id afterwards (reading it earlier raced the request).
    await expect(page).toHaveURL(/\/chat\/[0-9a-f-]{36}$/);
    expect(new URL(page.url()).pathname).toBe(`/chat/${ctx.conversationId()}`);
    await expect.poll(() => ctx.posts.length).toBe(2);
    const [conv, sent] = ctx.posts;
    expect(conv).toMatchObject({ kind: 'conversation', title: 'বাজেট সারাংশ দিন' });
    expect(sent).toMatchObject({
      kind: 'turn',
      text: 'বাজেট সারাংশ দিন',
      model_id: 'vendor/good:free', // Auto prefers a named model to the random free router (T150)
      provider_id: 'openrouter',
      expected_revision: 0,
    });
    expect(String((sent as { request_id: string }).request_id)).toMatch(/^[0-9a-f-]{36}$/);
    const answer = page.locator('article').filter({ hasText: 'সহকারী' }).last();
    await expect(answer.locator('strong')).toHaveText('বেড়েছে');
    await expect(answer).toContainText('vendor/routed:free');
    await expect(composer(page)).toHaveValue('');
    await expect(page.getByRole('status').filter({ hasText: 'উত্তর সম্পূর্ণ হয়েছে।' })).toHaveCount(1);
  });

  test('a Gemini model is offered with its provider and sends provider_id gemini (T95)', async ({ page }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('GET /api/v1/models', (route) =>
      ok(route, {
        models: [
          ...MODELS.models,
          {
            id: 'gemini-3.8-flash',
            label: 'Gemini 3.8 Flash',
            provider_id: 'gemini',
            input_modalities: ['text'],
            free: true,
          },
        ],
        checked_at: 1,
      }),
    );
    await page.goto('/chat');
    await pickModel(page, 'Gemini 3.8 Flash Google');
    await expect(modelPicker(page)).toHaveAttribute('data-value', 'gemini-3.8-flash');
    await composer(page).fill('Gemini দিয়ে প্রশ্ন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    const dialog = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
    await expect(dialog).toContainText('বাইরের AI provider');
    await acceptNotice(page);
    await expect.poll(() => ctx.posts.filter((p) => p.kind === 'turn').length).toBe(1);
    expect(ctx.posts.at(-1)).toMatchObject({ model_id: 'gemini-3.8-flash', provider_id: 'gemini' });
  });

  test('Enter sends, Shift+Enter adds a line, Enter during IME composition does not send', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await composer(page).click();
    await page.keyboard.type('লাইন ১');
    await page.keyboard.press('Shift+Enter');
    await page.keyboard.type('লাইন ২');
    await expect(composer(page)).toHaveValue('লাইন ১\nলাইন ২');
    await composer(page).evaluate((el) =>
      el.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true, cancelable: true }),
      ),
    );
    await expect(page.getByRole('dialog')).toBeHidden();
    await page.keyboard.press('Enter');
    await acceptNotice(page);
    await expect.poll(() => ctx.posts.filter((p) => p.kind === 'turn').length).toBe(1);
    expect(ctx.posts.at(-1)).toMatchObject({ text: 'লাইন ১\nলাইন ২' });
  });

  test('provider error shows the failure and an explicit retry with retry_of and a new request ID', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('POST turns', (route) =>
      sse(route, [
        ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
        ['error', { turn_id: TURN_ID, code: 'PROVIDER_RATE_LIMIT', message: 'x', request_id: 'r1' }],
      ]),
    );
    ctx.api.handlers.set('GET conversation', (route) =>
      ok(route, {
        conversation: { id: ctx.conversationId(), title: 'q', revision: 2, created_at: 1, updated_at: 2 },
        turns: [
          turn({
            input_text: 'প্রশ্ন',
            output_text: '',
            status: 'failed',
            error_code: 'PROVIDER_RATE_LIMIT',
          }),
        ],
        next_cursor: null,
      }),
    );
    await page.goto('/chat');
    await composer(page).fill('প্রশ্ন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await expect(
      page.getByText('সম্পূর্ণ হয়নি: AI provider এখন ব্যস্ত বা request সীমিত করছে'),
    ).toBeVisible();
    ctx.api.handlers.delete('POST turns');
    await page.getByRole('button', { name: 'আবার চেষ্টা' }).click();
    await expect.poll(() => ctx.posts.filter((p) => p.kind === 'turn').length).toBe(2);
    const [first, retry] = ctx.posts.filter((p) => p.kind === 'turn');
    expect(retry).toMatchObject({ text: 'প্রশ্ন', retry_of: TURN_ID, expected_revision: 2 });
    expect(retry?.request_id).not.toBe(first?.request_id);
  });

  test('a storage failure after streaming labels the visible answer as unsaved (never completed)', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('POST turns', (route) =>
      sse(route, [
        ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
        ['delta', { turn_id: TURN_ID, text: 'অর্ধেক উত্তর' }],
        ['error', { turn_id: TURN_ID, code: 'STORAGE_UNAVAILABLE', message: 'x', request_id: 'r1' }],
      ]),
    );
    await page.goto('/chat');
    await composer(page).fill('প্রশ্ন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await expect(page.getByText('এই উত্তর সংরক্ষিত হয়নি। দরকার হলে কপি করে রাখুন।')).toBeVisible();
    await expect(page.getByText('অর্ধেক উত্তর')).toBeVisible();
    expect(ctx.api.calls.filter((c) => c === 'GET conversation')).toHaveLength(0);
  });

  test('a dropped stream reconciles once via turn status and never re-sends', async ({ page }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('POST turns', (route) =>
      sse(route, [
        ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
        ['delta', { turn_id: TURN_ID, text: 'আংশিক' }],
      ]),
    );
    ctx.api.handlers.set(`GET /api/v1/turns/${TURN_ID}`, (route) =>
      ok(route, {
        turn: turn({ input_text: 'প্রশ্ন', output_text: 'সার্ভারের পূর্ণ উত্তর' }),
        conversation_revision: 2,
      }),
    );
    await page.goto('/chat');
    await composer(page).fill('প্রশ্ন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await expect(page.getByText('সার্ভারের পূর্ণ উত্তর')).toBeVisible();
    expect(ctx.api.calls.filter((c) => c === `GET /api/v1/turns/${TURN_ID}`)).toHaveLength(1);
    expect(ctx.posts.filter((p) => p.kind === 'turn')).toHaveLength(1);
  });

  test('a request lost before acceptance retries only with the same request ID', async ({ page }) => {
    const ctx = await setup(page);
    let attempt = 0;
    ctx.api.handlers.set('POST turns', async (route) => {
      attempt += 1;
      if (attempt === 1) return route.abort('failed');
      return ok(route, {
        turn: turn({ input_text: 'প্রশ্ন', output_text: 'আগেই হয়েছিল' }),
        conversation_revision: 2,
      });
    });
    // After a terminal result the page re-reads the thread; the server holds the replayed turn.
    ctx.api.handlers.set('GET conversation', (route) =>
      ok(route, {
        conversation: {
          id: ctx.conversationId(),
          title: 'প্রশ্ন',
          revision: 2,
          created_at: 1,
          updated_at: 2,
        },
        turns: [turn({ input_text: 'প্রশ্ন', output_text: 'আগেই হয়েছিল' })],
        next_cursor: null,
      }),
    );
    await page.goto('/chat');
    await composer(page).fill('প্রশ্ন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    const alert = page.getByRole('alert');
    await expect(alert).toContainText('একই request ব্যবহার করে');
    await alert.getByRole('button', { name: 'আবার চেষ্টা' }).click();
    await expect(page.getByText('আগেই হয়েছিল')).toBeVisible();
    const sends = ctx.posts.filter((p) => p.kind === 'turn');
    expect(sends).toHaveLength(2);
    expect(sends[1]?.request_id).toBe(sends[0]?.request_id);
  });

  test('Stop replaces Send during generation and keeps the draft when nothing was accepted', async ({
    page,
  }) => {
    const ctx = await setup(page);
    let release: () => void = () => undefined;
    ctx.api.handlers.set('POST turns', (route) =>
      new Promise<void>((resolve) => (release = resolve)).then(() => route.abort()),
    );
    await page.goto('/chat');
    await composer(page).fill('থামানোর পরীক্ষা');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    const stop = page.getByRole('button', { name: 'থামান', exact: true });
    await expect(stop).toBeVisible();
    // The composer row stays one line while generating: the Free badge is not squeezed and
    // the busy reason is not shown next to the Stop button (screenshot bug 2026-10-31).
    await expect(page.getByText('চলমান উত্তর শেষ হওয়া পর্যন্ত অপেক্ষা করুন।')).toBeHidden();
    const badge = await page.getByText('Free', { exact: true }).boundingBox();
    expect(badge && badge.width > badge.height).toBe(true);
    await stop.click();
    // Intercepted requests settle only when the mock route finishes; real fetch aborts immediately.
    release();
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeVisible();
    await expect(page.getByText('থামানো হয়েছে।', { exact: false })).toBeVisible();
    await expect(composer(page)).toHaveValue('থামানোর পরীক্ষা');
    expect(ctx.api.calls.some((c) => c.includes('/cancel'))).toBe(false);
  });

  test('model registry failure disables Send with a reason and offers Retry models', async ({ page }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('GET /api/v1/models', (route) => fail(route, 503, 'MODEL_UNAVAILABLE'));
    await page.goto('/chat');
    await expect(page.getByText('এই মুহূর্তে কোনো free model পাওয়া যাচ্ছে না।')).toBeVisible();
    await composer(page).fill('হ্যালো');
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
    await expect(page.getByText('আগে একটি free model বেছে নিন।')).toBeVisible();
    ctx.api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
    await page.getByRole('button', { name: 'Model আবার খুঁজুন' }).click();
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();
  });

  test('model list loading shows a loading state, not the "choose a model" error text', async ({ page }) => {
    const ctx = await setup(page);
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    ctx.api.handlers.set('GET /api/v1/models', async (route) => {
      await gate; // a slow first /models request (cold registry fetch)
      return ok(route, MODELS);
    });
    await page.goto('/chat');
    const loading = page.getByText('Free model খোঁজা হচ্ছে…');
    await expect(loading.first()).toBeVisible();
    // The picker itself is in its loading state: no empty selector is offered yet.
    await expect(page.getByRole('combobox', { name: 'Model' })).toHaveCount(0);
    await composer(page).fill('হ্যালো');
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
    // The error-like text never shows while loading; the empty/failed states are not used.
    await expect(page.getByText('আগে একটি free model বেছে নিন।')).toHaveCount(0);
    await expect(page.getByText('এই মুহূর্তে কোনো free model পাওয়া যাচ্ছে না।')).toHaveCount(0);
    // Heard once: only the composer's polite status line carries the text as a live region.
    await expect(
      page
        .locator('[aria-live], [role="status"], [role="alert"]')
        .filter({ hasText: 'Free model খোঁজা হচ্ছে…' }),
    ).toHaveCount(1);
    release();
    await expect(page.getByRole('combobox', { name: 'Model' })).toBeVisible();
    await expect(page.getByText('Free', { exact: true })).toBeVisible();
    await expect(loading).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();
  });

  test('Retry models shows the loading state again, then the model', async ({ page }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('GET /api/v1/models', (route) => fail(route, 503, 'MODEL_UNAVAILABLE'));
    await page.goto('/chat');
    await expect(page.getByText('এই মুহূর্তে কোনো free model পাওয়া যাচ্ছে না।')).toBeVisible();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    ctx.api.handlers.set('GET /api/v1/models', async (route) => {
      await gate;
      return ok(route, MODELS);
    });
    await page.getByRole('button', { name: 'Model আবার খুঁজুন' }).click();
    await expect(page.getByText('Free model খোঁজা হচ্ছে…').first()).toBeVisible();
    await expect(page.getByText('এই মুহূর্তে কোনো free model পাওয়া যাচ্ছে না।')).toHaveCount(0);
    release();
    await expect(page.getByRole('combobox', { name: 'Model' })).toBeVisible();
  });

  test('offline disables Send with an explanation', async ({ page, context }) => {
    await setup(page);
    await page.goto('/chat');
    await composer(page).fill('হ্যালো');
    await context.setOffline(true);
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
    await expect(page.getByText('আপনি অফলাইনে আছেন।', { exact: false })).toBeVisible();
    await context.setOffline(false);
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();
  });

  test('shows a character counter near the limit and blocks over-long messages', async ({ page }) => {
    await setup(page);
    await page.goto('/chat');
    await composer(page).fill('অ'.repeat(12_001));
    await expect(page.getByText('বার্তাটি ১২,০০০ অক্ষরের বেশি।', { exact: false })).toBeVisible();
    await expect(page.getByText('১২,০০১ / ১২,০০০ অক্ষর')).toBeVisible();
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
  });

  test('renders hostile model output inertly and copies plain text', async ({ page, context }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    const ctx = await setup(page);
    ctx.api.handlers.set('GET conversation', (route) =>
      ok(route, {
        conversation: {
          id: '00000000-0000-4000-8000-0000000000c1',
          title: 'x',
          revision: 2,
          created_at: 1,
          updated_at: 2,
        },
        turns: [
          turn({
            output_text:
              '<img src=x onerror="window.__pwned=1"> [x](javascript:window.__pwned=2) **ঠিক আছে**',
          }),
        ],
        next_cursor: null,
      }),
    );
    await page.goto('/chat/00000000-0000-4000-8000-0000000000c1');
    await expect(page.locator('strong', { hasText: 'ঠিক আছে' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    await expect(page.locator('main img')).toHaveCount(0);
    await page.locator('article').filter({ hasText: 'সহকারী' }).getByRole('button', { name: 'কপি' }).click();
    await expect(page.getByText('কপি হয়েছে')).toBeVisible();
    expect(await page.evaluate(() => navigator.clipboard.readText())).toContain('**ঠিক আছে**');
  });

  test('a deleted conversation redirects to /chat with a notice', async ({ page }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('GET conversation', (route) => fail(route, 404, 'NOT_FOUND'));
    await page.goto('/chat/00000000-0000-4000-8000-0000000000c9');
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByText('এই কথোপকথনটি আর নেই।', { exact: false })).toBeVisible();
  });
});
