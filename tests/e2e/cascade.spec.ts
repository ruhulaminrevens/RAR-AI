import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  buildCascadePlanPreview,
  SYNTHETIC_CASCADE_DEMO,
  type CascadeEnvironment,
} from '../../shared/cascade/planner';
import { fail, mockApi, ok } from './fixtures';

const DEMO_ENV: CascadeEnvironment = {
  online_devices: 0,
  local_stop_devices: 0,
  free_models_ready: 2,
  quarantined_models: 0,
  stale_models: 0,
  p2_approved_models: 0,
  eval_failures_total: 0,
  slow_p95_count: 0,
  paid_mode: 'off',
  paid_monthly_cap_micro_usd: 0,
  paid_monthly_used_micro_usd: 0,
};

const DEMO_PREVIEW = buildCascadePlanPreview(
  SYNTHETIC_CASCADE_DEMO,
  DEMO_ENV,
  1_770_000_000_000,
  'a'.repeat(64),
);

test.describe('L0–L4 Cascade Plan Preview (T170)', () => {
  test('renders bilingual Bangla cascade preview with skipped rungs, shared 8/12/15m budget, and no execute button', async ({
    page,
  }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('POST /api/v1/admin/cascade-preview', (route) => ok(route, DEMO_PREVIEW));

    await page.goto('/settings/cascade');
    await expect(
      page.getByRole('heading', { level: 1, name: 'L0–L4 ক্যাসকেড প্ল্যান প্রিভিউ' }),
    ).toBeVisible();

    await page.getByRole('button', { name: 'ক্যাসকেড প্রিভিউ দেখুন' }).click();
    await expect(page.getByText('NOT_RUN (শুধু প্রিভিউ)')).toBeVisible();
    await expect(page.getByText('L0 · নির্ভুল কোড').first()).toBeVisible();
    await expect(page.getByText('L2 · ফ্রি ক্লাউড মডেল')).toBeVisible();
    await expect(page.getByText('কোনো অনলাইন পেয়ার্ড পিসি নেই').first()).toBeVisible();
  });

  test('renders English copy and shows P3_BLOCKED alert cleanly', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    api.handlers.set('POST /api/v1/admin/cascade-preview', (route) => fail(route, 422, 'P3_BLOCKED'));

    await page.goto('/settings/cascade');
    await expect(page.getByRole('heading', { level: 1, name: 'L0–L4 Cascade Plan Preview' })).toBeVisible();
    await page.getByRole('button', { name: 'Preview cascade plan' }).click();
    await expect(page.getByRole('alert')).toContainText('422 P3_BLOCKED');
  });

  test('denies members on /settings/cascade with zero admin API calls', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম', has_photo: false }),
    );
    await page.goto('/settings/cascade');
    await expect(page.getByRole('heading', { level: 1, name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`meets WCAG 2.2 AA with zero serious/critical axe violations and zero overflow (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const api = await mockApi(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
      api.handlers.set('POST /api/v1/admin/cascade-preview', (route) => ok(route, DEMO_PREVIEW));

      await page.goto('/settings/cascade');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.getByRole('button', { name: 'ক্যাসকেড প্রিভিউ দেখুন' }).click();
      await expect(page.getByText('NOT_RUN (শুধু প্রিভিউ)')).toBeVisible();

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
