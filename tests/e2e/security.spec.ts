import { expect, test } from '@playwright/test';
import { FakeServer } from './fakeServer';

const HOSTILE = '<img src=x onerror="window.__pwned=1"><script>window.__pwned=2</script>';

test.describe('stored XSS and browser storage (T21)', () => {
  test('hostile conversation titles render as text in history and chat, and nothing is stored in the browser', async ({
    page,
    context,
  }) => {
    const server = new FakeServer();
    await server.install(context);
    const conv = server.add(HOSTILE);
    await page.goto('/history');
    const main = page.getByRole('main');
    await expect(main.getByText(HOSTILE)).toBeVisible();
    await main.getByRole('link', { name: HOSTILE }).click();
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(HOSTILE);
    await page
      .getByRole('main')
      .getByRole('button', { name: `“${HOSTILE}”-এর আরও অপশন` })
      .click();
    await page.getByRole('button', { name: 'নাম বদলান' }).click();
    await expect(page.getByRole('textbox', { name: 'শিরোনাম' })).toHaveValue(HOSTILE);
    expect(await page.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    await expect(page.locator('main img, main script')).toHaveCount(0);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    expect(await page.evaluate(() => document.cookie)).toBe('');
    expect(conv.id).toBeTruthy();
  });
});
