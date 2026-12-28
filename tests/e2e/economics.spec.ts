import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  simulateUnitEconomics,
  SYNTHETIC_ECONOMICS_DEMO,
  type EconomicsSimulateResponse,
} from '../../shared/business/economicsSimulator';
import { fail, mockApi, ok } from './fixtures';

const DEMO_RESPONSE: EconomicsSimulateResponse = {
  ...simulateUnitEconomics(SYNTHETIC_ECONOMICS_DEMO),
  input_sha256: '7'.repeat(64),
  computed_at: 1_798_430_400_000,
};

test.describe('Business OS Economics Simulator (T172)', () => {
  test('runs Bangla simulation, displays 3 scenarios, downloads CSV, and prints A4', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('POST /api/v1/admin/business/economics-simulate', (route) => ok(route, DEMO_RESPONSE));

    await page.goto('/settings/economics');
    await expect(page.getByRole('heading', { level: 1, name: 'বিজনেস OS অর্থনীতি সিমুলেটর' })).toBeVisible();
    await page.getByRole('button', { name: 'সিমুলেশন চালান' }).click();

    await expect(page.getByRole('cell', { name: 'বেস' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'রক্ষণশীল' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'প্রবৃদ্ধি' })).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'CSV ডাউনলোড' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('rar-economics-77777777.csv');

    await page.evaluate(() => {
      window.print = () => {
        (window as unknown as { __econPrint?: boolean }).__econPrint =
          document.body.classList.contains('rar-print-economics');
      };
    });
    await page.getByRole('button', { name: 'A4 প্রিন্ট রিপোর্ট' }).click();
    const sawClass = await page.evaluate(() => (window as unknown as { __econPrint?: boolean }).__econPrint);
    expect(sawClass).toBe(true);
    await expect
      .poll(() => page.evaluate(() => document.body.classList.contains('rar-print-economics')))
      .toBe(false);
  });

  test('renders English copy and shows P3_BLOCKED alert cleanly', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    api.handlers.set('POST /api/v1/admin/business/economics-simulate', (route) =>
      fail(route, 422, 'P3_BLOCKED'),
    );

    await page.goto('/settings/economics');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Business OS Economics Simulator' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Run simulation' }).click();
    await expect(page.getByRole('alert')).toContainText('422 P3_BLOCKED');
  });

  test('denies members on /settings/economics with zero admin API calls', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম', has_photo: false }),
    );
    await page.goto('/settings/economics');
    await expect(page.getByRole('heading', { level: 1, name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`meets WCAG 2.2 AA with zero serious/critical axe violations and zero overflow (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const api = await mockApi(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
      api.handlers.set('POST /api/v1/admin/business/economics-simulate', (route) => ok(route, DEMO_RESPONSE));

      await page.goto('/settings/economics');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.getByRole('button', { name: 'সিমুলেশন চালান' }).click();
      await expect(page.getByRole('cell', { name: 'প্রবৃদ্ধি' })).toBeVisible();

      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
      ).toEqual([]);

      for (const size of [page.viewportSize(), { width: 320, height: 780 }]) {
        if (size) await page.setViewportSize(size);
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow, `${theme} ${size?.width}px`).toBeLessThanOrEqual(0);
      }
    });
  }
});
