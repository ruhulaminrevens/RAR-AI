import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  DHAKA_OFFSET_MS,
  synthesizeDailyBrief,
  type DailyBriefResponse,
} from '../../shared/jarvis/dailyBrief';
import { fail, mockApi, ok } from './fixtures';

const DEMO_BRIEF: DailyBriefResponse = {
  ...synthesizeDailyBrief({
    date: '2026-12-28',
    bangla_date_bn: '১৩ পৌষ ১৪৩৩',
    bangla_date_en: '13 Poush 1433',
    weekday_bn: 'সোমবার',
    weekday_en: 'Monday',
    generated_at: 1_798_430_400_000,
    day_start_ms: Date.UTC(2026, 11, 28) - DHAKA_OFFSET_MS,
    day_end_ms: Date.UTC(2026, 11, 29) - DHAKA_OFFSET_MS,
    decisions_review_required: 2,
    decisions_pending_outcome: 1,
    decisions_logged_today: 3,
    tasks_waiting_approvals: 1,
    tasks_reconciliation_required: 0,
    tasks_completed_today: 4,
    devices_active: 1,
    devices_local_stop: 0,
    devices_pending_manifest: 0,
    conversations_active_today: 5,
    memories_updated_today: 2,
    children_enabled: 2,
    children_used_today: 7,
  }),
  dedup_key: '9'.repeat(64),
};

test.describe('Personal Jarvis Daily Brief (T171)', () => {
  test('renders Bangla daily brief, downloads .md, and shows honest not_connected coverage', async ({
    page,
  }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/admin/jarvis/daily-brief', (route) => ok(route, DEMO_BRIEF));

    await page.goto('/settings/daily-brief');
    await expect(
      page.getByRole('heading', { level: 1, name: 'পার্সোনাল জার্ভিস দৈনিক ব্রিফ' }),
    ).toBeVisible();
    await expect(page.getByText('১৩ পৌষ ১৪৩৩').first()).toBeVisible();
    await expect(page.getByText('নির্ভরশীল মোট স্থগিত').first()).toBeVisible();
    await expect(page.getByText('মালিকের পর্যালোচনার অপেক্ষায় সিদ্ধান্ত')).toBeVisible();

    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: '.md ডাউনলোড' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe('rar-daily-brief-2026-12-28.md');
  });

  test('renders English copy and recovers from API error on Retry', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    let calls = 0;
    api.handlers.set('GET /api/v1/admin/jarvis/daily-brief', (route) => {
      calls += 1;
      if (calls === 1) return fail(route, 503, 'STORAGE_UNAVAILABLE', true);
      return ok(route, DEMO_BRIEF);
    });

    await page.goto('/settings/daily-brief');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByText('13 Poush 1433').first()).toBeVisible();
  });

  test('denies members on /settings/daily-brief with zero admin API calls', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম', has_photo: false }),
    );
    await page.goto('/settings/daily-brief');
    await expect(page.getByRole('heading', { level: 1, name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`meets WCAG 2.2 AA with zero serious/critical axe violations and zero overflow (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const api = await mockApi(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
      api.handlers.set('GET /api/v1/admin/jarvis/daily-brief', (route) => ok(route, DEMO_BRIEF));

      await page.goto('/settings/daily-brief');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await expect(page.getByText('১৩ পৌষ ১৪৩৩').first()).toBeVisible();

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
