import { expect, test } from '@playwright/test';
import { pdf } from './docFixtures';
import { MODELS, mockApi, ok } from './fixtures';

test.describe('production Content-Security-Policy in e2e', () => {
  test('the e2e server sends the Worker CSP', async ({ page }) => {
    const res = await page.goto('/help');
    const csp = res?.headers()['content-security-policy'] ?? '';
    expect(csp).toContain("script-src 'self'");
    expect(csp).toContain("img-src 'self' blob:");
    expect(csp).toContain("worker-src 'self'");
  });

  test('main screens and PDF extraction cause no CSP violations', async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { __csp: string[] };
      w.__csp = [];
      document.addEventListener('securitypolicyviolation', (e) =>
        w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
      );
    });
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
    api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
    api.handlers.set('GET /api/v1/usage', (route) =>
      ok(route, {
        utc_day: '2026-10-31',
        attempts: 1,
        local_limit: 45,
        provider_limit_known: false,
        providers: [],
      }),
    );
    const violations = () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp);
    await page.goto('/chat');
    await page.getByRole('button', { name: 'File যোগ করুন' }).click();
    const chooser = page.waitForEvent('filechooser');
    await page.getByRole('button', { name: /^File — txt, csv/ }).click();
    await (
      await chooser
    ).setFiles([{ name: 'a.pdf', mimeType: 'application/pdf', buffer: pdf(['Hello stock']) }]);
    await expect(
      page.getByRole('list', { name: 'যুক্ত file' }).getByText('অক্ষর', { exact: false }),
    ).toBeVisible({
      timeout: 15_000,
    });
    expect(await violations()).toEqual([]);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(await violations()).toEqual([]);
  });
});
