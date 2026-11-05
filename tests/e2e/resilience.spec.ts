import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, MODELS, mockApi, ok, sse, type MockApi } from './fixtures';

/**
 * T23 — resilience in the browser (docs/01_PRD.md N03/N04): a storage outage at
 * start-up and on send, a slow first token, a provider timeout. The rest of the
 * failure matrix (dropped stream, lost request, offline, registry failure,
 * unsaved answer, multi-device conflicts) is in chat.spec.ts and history-sync.spec.ts.
 */

const TURN_ID = '00000000-0000-4000-8000-0000000000b1';

async function setup(page: Page): Promise<{ api: MockApi; turnPosts: Record<string, unknown>[] }> {
  const api = await mockApi(page);
  const turnPosts: Record<string, unknown>[] = [];
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('POST /api/v1/conversations', (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    turnPosts.push(route.request().postDataJSON() as Record<string, unknown>);
    const handler = api.handlers.get('POST turns');
    if (handler) return handler(route);
    return fail(route, 500, 'PROVIDER_ERROR');
  });
  // History reload after a terminal event: keep the locally shown state.
  await page.route(/\/api\/v1\/conversations\/[0-9a-f-]{36}$/, (route) =>
    fail(route, 503, 'STORAGE_UNAVAILABLE', true),
  );
  return { api, turnPosts };
}

async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'বার্তা' }).fill(text);
  await page.getByRole('button', { name: 'পাঠান' }).click();
  const notice = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
  await expect(notice).toBeVisible();
  await notice.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
}

const main = (page: Page) => page.getByRole('main');

test.describe('resilience (T23)', () => {
  test('a storage outage at start-up shows a retryable error, not a sign-in prompt, and recovers', async ({
    page,
  }) => {
    const api = await mockApi(page);
    let down = true;
    api.handlers.set('GET /api/v1/me', (route) =>
      down
        ? fail(route, 503, 'STORAGE_UNAVAILABLE', true)
        : ok(route, { owner: true, role: 'owner', display_name: 'Owner' }),
    );
    api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
    await page.goto('/chat');
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText('Storage সাময়িকভাবে পাওয়া যাচ্ছে না');
    await expect(page.getByText('Sign in', { exact: false })).toHaveCount(0);
    down = false;
    await alert.getByRole('button', { name: 'আবার চেষ্টা' }).click();
    await expect(page.getByRole('textbox', { name: 'বার্তা' })).toBeVisible();
  });

  test('a storage outage on send keeps the draft and says to try again shortly', async ({ page }) => {
    const { api, turnPosts } = await setup(page);
    api.handlers.set('POST turns', (route: Route) => fail(route, 503, 'STORAGE_UNAVAILABLE', true));
    await page.goto('/chat');
    await send(page, 'জরুরি প্রশ্ন');
    await expect(main(page).getByRole('alert')).toContainText('Storage সাময়িকভাবে পাওয়া যাচ্ছে না');
    await expect(page.getByRole('textbox', { name: 'বার্তা' })).toHaveValue('জরুরি প্রশ্ন');
    expect(turnPosts).toHaveLength(1);
  });

  test('a slow first token shows the waiting state, then the answer', async ({ page }) => {
    const { api } = await setup(page);
    let release: () => void = () => undefined;
    api.handlers.set('POST turns', async (route: Route) => {
      await new Promise<void>((resolve) => (release = resolve));
      return sse(route, [
        ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
        ['delta', { turn_id: TURN_ID, text: 'দেরিতে আসা উত্তর' }],
        [
          'completed',
          { turn_id: TURN_ID, conversation_revision: 2, status: 'completed', actual_model: 'x/y:free' },
        ],
      ]);
    });
    await page.goto('/chat');
    await send(page, 'ধীর প্রশ্ন');
    // N03: a waiting state is visible by 2 seconds while no token has arrived.
    await page.waitForTimeout(2_200);
    await expect(main(page).getByText('উত্তর লেখা হচ্ছে…')).toBeVisible();
    await expect(page.getByRole('button', { name: 'থামান' })).toBeVisible();
    release();
    await expect(main(page).getByText('দেরিতে আসা উত্তর')).toBeVisible();
    await expect(main(page).getByText('উত্তর লেখা হচ্ছে…')).toHaveCount(0);
  });

  test('a provider timeout ends the turn with a clear message and an explicit retry', async ({ page }) => {
    const { api } = await setup(page);
    api.handlers.set('POST turns', (route: Route) =>
      sse(route, [
        ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
        ['delta', { turn_id: TURN_ID, text: 'অর্ধেক' }],
        ['error', { turn_id: TURN_ID, code: 'PROVIDER_TIMEOUT', message: 'x', request_id: 'r1' }],
      ]),
    );
    await page.goto('/chat');
    await send(page, 'লম্বা প্রশ্ন');
    await expect(
      main(page).getByText('সম্পূর্ণ হয়নি: AI provider সময়মতো সাড়া দেয়নি', { exact: false }),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'আবার চেষ্টা' })).toBeVisible();
  });
});
