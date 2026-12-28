import AxeBuilder from '@axe-core/playwright';
import { expect, test } from '@playwright/test';
import {
  evaluateRsiProposal,
  IMMUTABLE_CONSTITUTION,
  RSI_SAFETY_BOUNDARY,
  SYNTHETIC_RSI_DEMO,
  type RsiEvaluateRequest,
  type RsiStudioSnapshot,
} from '../../shared/rsi/evolutionStudio';
import { fail, mockApi, ok } from './fixtures';

const STUDIO_SNAPSHOT: RsiStudioSnapshot = {
  schema: 1,
  policy: 'rar-rsi-studio-v1',
  generated_at: 1_798_430_400_000,
  authorization: false,
  execution: 'NOT_RUN',
  auto_apply: false,
  safety_boundary: RSI_SAFETY_BOUNDARY,
  constitution: IMMUTABLE_CONSTITUTION,
  signals: [
    {
      id: 'sig-1',
      code: 'EVAL_LATENCY_P95_HIGH',
      severity: 'medium',
      workspace: 'model_governance',
      metric: 480,
      threshold: 400,
      action_hint_key: 'EVAL_LATENCY_P95_HIGH',
      requires_owner_review: true,
      auto_applied: false,
    },
  ],
  models_summary: {
    catalog_total: 2,
    quarantined: 0,
    stale_count: 0,
    eval_runs: 1,
    eval_failures_total: 0,
    eval_provider_errors_total: 0,
    slow_p95_count: 1,
    max_p95_ms: 480,
    latest_evals: [],
  },
  decisions_summary: {
    total: 3,
    review_required: 1,
    selected_advisory: 2,
    pending: 1,
    helpful: 2,
    not_helpful: 0,
    uncertain: 0,
    hotspots: [],
  },
};

const PACKET_SHA = 'c'.repeat(64);
const NOW = 1_798_430_400_000;

test.describe('Governed RSI Evolution Studio (T173)', () => {
  test('shows constitution & signals, evaluates Bangla candidate, downloads Markdown & JSON, and hard-rejects protected controls', async ({
    page,
  }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/admin/rsi/studio', (route) => ok(route, STUDIO_SNAPSHOT));
    api.handlers.set('POST /api/v1/admin/rsi/evaluate', (route) => {
      const body = route.request().postDataJSON() as RsiEvaluateRequest;
      return ok(route, evaluateRsiProposal(body, PACKET_SHA, NOW));
    });

    await page.goto('/settings/rsi-studio');
    await expect(page.getByRole('heading', { level: 1, name: 'গভর্নড RSI ইভোলিউশন স্টুডিও' })).toBeVisible();
    await expect(page.getByText('EVAL_LATENCY_P95_HIGH')).toBeVisible();
    await expect(page.getByText('মালিক-মাত্র RBAC, Access JWT ও ব্যবহারকারী-বিচ্ছিন্ন D1')).toBeVisible();

    await page.getByRole('button', { name: 'প্রস্তাবনা মূল্যায়ন করুন' }).click();
    await expect(page.getByText('মানব পর্যালোচনার প্রার্থী (auto_apply=false)')).toBeVisible();

    const mdPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'Markdown প্যাকেট ডাউনলোড' }).click();
    expect((await mdPromise).suggestedFilename()).toContain('rar-rsi-packet-cccccccc.md');

    const jsonPromise = page.waitForEvent('download');
    await page.getByRole('button', { name: 'JSON প্যাকেট ডাউনলোড' }).click();
    expect((await jsonPromise).suggestedFilename()).toContain('rar-rsi-packet-cccccccc.json');

    // Selecting a protected control triggers deterministic HARD_REJECT.
    await page.getByLabel('পরিবর্তনের লক্ষ্য').selectOption('p3_secret_guard');
    await page.getByRole('button', { name: 'প্রস্তাবনা মূল্যায়ন করুন' }).click();
    await expect(page.getByText('প্রত্যাখ্যাত (REJECT) — নিরাপত্তা/গভর্নেন্স গেটে আটকানো')).toBeVisible();
    await expect(page.getByText(/লঙ্ঘিত সুরক্ষিত নিয়ন্ত্রণ/)).toBeVisible();
  });

  test('renders English copy and shows 422 P3_BLOCKED alert cleanly', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/admin/rsi/studio', (route) => ok(route, STUDIO_SNAPSHOT));
    api.handlers.set('POST /api/v1/admin/rsi/evaluate', (route) => fail(route, 422, 'P3_BLOCKED'));

    await page.goto('/settings/rsi-studio');
    await expect(
      page.getByRole('heading', { level: 1, name: 'Governed RSI Evolution Studio' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Evaluate candidate' }).click();
    await expect(page.getByRole('alert')).toContainText('422 P3_BLOCKED');
  });

  test('denies members on /settings/rsi-studio with zero admin API calls', async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'bn', memory_enabled: true, revision: 0 });
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম', has_photo: false }),
    );
    await page.goto('/settings/rsi-studio');
    await expect(page.getByRole('heading', { level: 1, name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`meets WCAG 2.2 AA with zero serious/critical axe violations and zero overflow (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const api = await mockApi(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
      api.handlers.set('GET /api/v1/admin/rsi/studio', (route) => ok(route, STUDIO_SNAPSHOT));
      api.handlers.set('POST /api/v1/admin/rsi/evaluate', (route) =>
        ok(route, evaluateRsiProposal(SYNTHETIC_RSI_DEMO, PACKET_SHA, NOW)),
      );

      await page.goto('/settings/rsi-studio');
      await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
      await page.getByRole('button', { name: 'প্রস্তাবনা মূল্যায়ন করুন' }).click();
      await expect(page.getByText('মানব পর্যালোচনার প্রার্থী (auto_apply=false)')).toBeVisible();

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
