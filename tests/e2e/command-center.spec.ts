import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  IMMUTABLE_SAFETY_BOUNDARY,
  synthesizeCommandCenter,
  type CommandCenterTelemetry,
} from '../../shared/commandCenter/summary';
import { fail, mockApi, ok } from './fixtures';

const POPULATED_TELEMETRY: CommandCenterTelemetry = {
  generated_at: 1_770_000_000_000,
  decisions: {
    total: 12,
    review_required: 3,
    selected_advisory: 9,
    pending: 2,
    helpful: 8,
    not_helpful: 1,
    uncertain: 1,
    hotspots: [
      {
        domain: 'security',
        count: 3,
        review_required: 2,
        not_helpful: 1,
        uncertain: 0,
        helpful: 0,
        pending: 2,
      },
    ],
  },
  tasks: {
    total: 6,
    active: 2,
    queued: 1,
    waiting_device: 0,
    running: 1,
    needs_input: 0,
    paused_budget: 0,
    cancelling: 0,
    completed: 4,
    failed: 0,
    cancelled: 0,
    reconciliation_required: 0,
    waiting_approvals: 2,
  },
  devices: {
    total: 2,
    active: 1,
    revoked: 1,
    online: 1,
    stale: 0,
    offline: 0,
    local_stop_active: 1,
    pending_manifest: 1,
  },
  children: {
    total: 4,
    enabled: 2,
    used_today: 14,
    daily_limit_total: 60,
    monthly_reserved_micro_usd: 15_000,
    items: [
      { id: 'finance', name: 'NABIAD Finance Suite', enabled: true, daily_limit: 30, used_today: 10 },
      { id: 'nabiad-staff', name: 'nabiad.com staff', enabled: true, daily_limit: 30, used_today: 4 },
      { id: 'smartdocs', name: 'SmartDocs', enabled: false, daily_limit: 30, used_today: 0 },
      {
        id: 'nabiad-shop',
        name: 'nabiad.com shop (customers)',
        enabled: false,
        daily_limit: 30,
        used_today: 0,
      },
    ],
  },
  knowledge: { total: 5, shared: 3, total_chars: 1400 },
  memories: { has_profile: true, note_count: 4, total_chars: 900 },
  models: {
    catalog_total: 4,
    quarantined: 1,
    stale_count: 1,
    eval_runs: 2,
    eval_failures_total: 1,
    eval_provider_errors_total: 0,
    slow_p95_count: 1,
    max_p95_ms: 520,
    latest_evals: [
      {
        provider_id: 'openai',
        model_id: 'gpt-4o-mini',
        task_class: 'technical',
        score: 810,
        failures: 1,
        provider_errors: 0,
        p95_ms: 520,
        run_at: 1_769_999_000_000,
      },
      {
        provider_id: 'gemini',
        model_id: 'gemini-2.5-flash',
        task_class: 'bangla_general',
        score: 940,
        failures: 0,
        provider_errors: 0,
        p95_ms: 310,
        run_at: 1_769_998_000_000,
      },
    ],
  },
};

const POPULATED_SUMMARY = synthesizeCommandCenter(POPULATED_TELEMETRY);

test.describe('ASI Command Center (T168)', () => {
  test('renders bilingual Bangla telemetry with Bengali digits, immutable safety boundary, signals, eval table, and refresh', async ({
    page,
  }) => {
    const cspViolations: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error' && /content security policy|csp/i.test(msg.text())) {
        cspViolations.push(msg.text());
      }
    });

    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/admin/command-center', (route) => ok(route, POPULATED_SUMMARY));

    await page.goto('/settings/command-center');
    await expect(page.getByRole('heading', { level: 1, name: 'ASI কমান্ড সেন্টার' })).toBeVisible();

    const main = page.getByRole('main');
    // Verify Bengali digits for KPI counts (12 -> ১২, 520 -> ৫২০)
    await expect(main).toContainText('১২');
    await expect(main).toContainText('৫২০ মি.সে.');
    await expect(main).toContainText('অপরিবর্তনীয় নিরাপত্তা সীমা');
    await expect(main).toContainText('ডিভাইসে স্থানীয় স্টপ চালু আছে');
    await expect(main).toContainText('মালিকের পর্যালোচনা প্রয়োজন · স্বয়ংক্রিয় প্রয়োগ নয়');
    await expect(main).toContainText('gpt-4o-mini');
    expect(IMMUTABLE_SAFETY_BOUNDARY.read_only).toBe(true);

    // Click Refresh and verify second GET with zero mutations
    const callsBefore = api.calls.filter((c) => c === 'GET /api/v1/admin/command-center').length;
    await page.getByRole('button', { name: 'হালনাগাদ করুন' }).click();
    await expect
      .poll(() => api.calls.filter((c) => c === 'GET /api/v1/admin/command-center').length)
      .toBe(callsBefore + 1);
    expect(api.calls.filter((c) => !c.startsWith('GET '))).toEqual([]);
    expect(cspViolations).toEqual([]);
  });

  test('renders English copy cleanly when locale is en', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/admin/command-center', (route) => ok(route, POPULATED_SUMMARY));

    await page.goto('/settings/command-center');
    await expect(page.getByRole('heading', { level: 1, name: 'ASI Command Center' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('Immutable safety boundary');
    await expect(page.getByRole('main')).toContainText('Device local stop active');
    await expect(page.getByRole('main')).toContainText('520 ms');
  });

  test('shows error alert on API failure and recovers on Retry', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    let attempt = 0;
    api.handlers.set('GET /api/v1/admin/command-center', (route) => {
      attempt += 1;
      if (attempt === 1) return fail(route, 503, 'STORAGE_UNAVAILABLE', true);
      return ok(route, POPULATED_SUMMARY);
    });

    await page.goto('/settings/command-center');
    await expect(page.getByRole('alert')).toBeVisible();
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('alert')).toHaveCount(0);
    await expect(page.getByRole('main')).toContainText('Immutable safety boundary');
  });

  test('denies members on /settings/command-center with zero admin API calls', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম', has_photo: false }),
    );
    await page.goto('/settings/command-center');
    await expect(page.getByRole('heading', { level: 1, name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    await expect(page.getByRole('main')).toContainText('এই পাতা শুধু owner খুলতে পারেন।');
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`meets WCAG 2.2 AA with zero serious/critical axe violations and zero horizontal overflow (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const api = await mockApi(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
      api.handlers.set('GET /api/v1/admin/command-center', (route) => ok(route, POPULATED_SUMMARY));

      await page.goto('/settings/command-center');
      await expect(page.getByRole('heading', { level: 1, name: 'ASI কমান্ড সেন্টার' })).toBeVisible();
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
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
