import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  reconcileTallyAndCashBook,
  SYNTHETIC_OFFICE_DEMO,
  type TallyReconcileResponse,
} from '../../shared/office/tallyBridge';
import { fail, mockApi, ok } from './fixtures';

const DEMO_RESPONSE: TallyReconcileResponse = {
  ...reconcileTallyAndCashBook(SYNTHETIC_OFFICE_DEMO),
  source_binding: {
    tally_xml_sha256: '1'.repeat(64),
    cashbook_csv_sha256: '2'.repeat(64),
    bom_sha256: '3'.repeat(64),
    bundle_sha256: '4'.repeat(64),
    computed_at: 1_770_000_000_000,
  },
};

test.describe('Office OS — Tally & BOM Audit (T169)', () => {
  test('loads synthetic demo, reconciles in Bangla, filters exceptions, downloads CSV, and prints A4', async ({
    page,
  }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    let lastBody: unknown = null;
    api.handlers.set('POST /api/v1/admin/office/tally-reconcile', (route) => {
      lastBody = route.request().postDataJSON();
      return ok(route, DEMO_RESPONSE);
    });

    await page.goto('/settings/office-os');
    await expect(page.getByRole('heading', { level: 1, name: 'অফিস OS — ট্যালি ও BOM অডিট' })).toBeVisible();

    await page.getByRole('button', { name: 'সিন্থেটিক ডেমো লোড করুন' }).click();
    await page.getByRole('button', { name: 'মিলান ও অডিট চালান' }).click();

    await expect(page.getByText('পোস্টিং লকড', { exact: true })).toBeVisible();
    await expect(page.getByText('44444444', { exact: false })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'PM-1003' })).toBeVisible();
    await expect(page.getByRole('cell', { name: 'SKU-DEMO-03' })).toBeVisible();
    expect(lastBody).toBeTruthy();

    // Filter to exceptions only hides matched rows (RC-1001).
    await page.getByRole('button', { name: 'শুধু ব্যতিক্রম' }).click();
    await expect(page.getByRole('cell', { name: 'RC-1001' })).toHaveCount(0);
    await expect(page.getByRole('cell', { name: 'PM-1003' })).toBeVisible();

    // Download formula-safe CSV locally.
    const downloadPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'CSV ডাউনলোড' }).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toContain('rar-office-reconciliation-44444444.csv');

    // A4 print sets and cleans up body print class without navigating.
    await page.evaluate(() => {
      window.print = () => {
        (window as unknown as { __printedClass?: boolean }).__printedClass =
          document.body.classList.contains('rar-print-office');
      };
    });
    await page.getByRole('button', { name: 'A4 প্রিন্ট রিপোর্ট' }).click();
    const sawPrintClass = await page.evaluate(
      () => (window as unknown as { __printedClass?: boolean }).__printedClass,
    );
    expect(sawPrintClass).toBe(true);
    await expect
      .poll(() => page.evaluate(() => document.body.classList.contains('rar-print-office')))
      .toBe(false);
  });

  test('renders English copy and shows P3_BLOCKED alert without clearing inputs', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    api.handlers.set('POST /api/v1/admin/office/tally-reconcile', (route) => fail(route, 422, 'P3_BLOCKED'));

    await page.goto('/settings/office-os');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Office OS — Tally & BOM Audit' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Load synthetic demo' }).click();
    await page.getByRole('button', { name: 'Reconcile & audit' }).click();

    await expect(page.getByRole('alert')).toContainText('422 P3_BLOCKED');
    await expect(page.getByLabel('Tally XML vouchers')).toContainText('RC-1001');
  });

  test('denies members on /settings/office-os with zero admin API calls', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম', has_photo: false }),
    );
    await page.goto('/settings/office-os');
    await expect(page.getByRole('heading', { level: 1, name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('এই পাতা শুধু owner খুলতে পারেন।');
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`meets WCAG 2.2 AA with zero serious/critical axe violations and zero overflow (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const api = await mockApi(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
      api.handlers.set('POST /api/v1/admin/office/tally-reconcile', (route) => ok(route, DEMO_RESPONSE));

      await page.goto('/settings/office-os');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.getByRole('button', { name: 'সিন্থেটিক ডেমো লোড করুন' }).click();
      await page.getByRole('button', { name: 'মিলান ও অডিট চালান' }).click();
      await expect(page.getByRole('cell', { name: 'SKU-DEMO-03' })).toBeVisible();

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
