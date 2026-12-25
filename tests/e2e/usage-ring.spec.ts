import { expect, test, type Page } from '@playwright/test';
import { mockApi, ok } from './fixtures';

/**
 * T160 (owner requests 2026-12-25): a small coloured ring beside the account row and a line under
 * the composer show today's used share of the free answers; the exact numbers are the tooltip and
 * the row's description.
 */

const usage = (over: Record<string, unknown>) => ({
  utc_day: '2026-12-25',
  attempts: 0,
  local_limit: 0,
  provider_limit_known: false,
  providers: [],
  share: null,
  ...over,
});

async function accountRow(page: Page, mobile: boolean) {
  if (mobile) await page.getByRole('button', { name: 'মেনু খুলুন' }).click();
  return page.locator('#primary-nav').getByRole('button', { name: /^অ্যাকাউন্ট মেনু:/ });
}

test.describe('usage ring beside the account row (T160)', () => {
  test('the owner sees the share left and the exact numbers', async ({ page }, info) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/usage', (route) =>
      ok(route, usage({ attempts: 284, local_limit: 946, providers: [] })),
    );
    await page.goto('/chat');
    const account = await accountRow(page, info.project.name === 'mobile');
    // The row's name stays the same; the numbers are its description.
    await expect(account).toHaveAccessibleName('অ্যাকাউন্ট মেনু: Owner, Owner');
    await expect(account).toHaveAccessibleDescription('আজ free উত্তর: ২৮৪ / ৯৪৬ ব্যবহার, বাকি ৬৬২।');
    const ring = account.locator('[data-tone]');
    await expect(ring).toHaveAttribute('data-tone', 'plenty');
    await expect(ring).toContainText('৩০%');
    await expect(ring).toHaveAttribute('title', /২৮৪ \/ ৯৪৬/);
    // The same share under the composer, with when the daily count starts again.
    const composer = page.locator('form [data-tone]');
    await expect(composer).toContainText('আজ ৩০%');
    await expect(composer).toHaveAttribute('title', /পরে নতুন হবে।$/);
  });

  test('a member near the end of their share sees the danger tone', async ({ page }, info) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিমা', photo_version: null }),
    );
    api.handlers.set('GET /api/v1/usage', (route) =>
      ok(route, usage({ attempts: 18, local_limit: 20, share: { used: 18, limit: 20 } })),
    );
    await page.goto('/chat');
    const account = await accountRow(page, info.project.name === 'mobile');
    const ring = account.locator('[data-tone]');
    await expect(ring).toHaveAttribute('data-tone', 'empty');
    await expect(ring).toContainText('৯০%');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test('no ring when the usage cannot be read', async ({ page }, info) => {
    await mockApi(page);
    await page.goto('/chat');
    const account = await accountRow(page, info.project.name === 'mobile');
    await expect(account).toBeVisible();
    await expect(account.locator('[data-tone]')).toHaveCount(0);
    await expect(page.locator('form [data-tone]')).toHaveCount(0);
  });
});
