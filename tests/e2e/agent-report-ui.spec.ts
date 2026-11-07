import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fail, MODELS, mockApi, ok, type MockApi } from './fixtures';

/**
 * T43 — report, provider status and durable updates (docs/02_AppFlow.md "Updates,
 * notification limits and retention", docs/03_UI_Spec.md TaskReport and ProviderStatusPanel).
 * Mock API, synthetic data only.
 */

const DEV = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const TASK = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const STEP = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const HASH = 'a'.repeat(64);
const NOW = Date.UTC(2026, 10, 7, 9, 0);

const BUDGET = {
  model_calls: 2,
  model_calls_max: 8,
  tool_attempts: 1,
  tool_attempts_max: 12,
  active_ms: 40_000,
  active_ms_max: 900_000,
};

const detail = (over: Record<string, unknown> = {}) => ({
  id: TASK,
  title: 'বিক্রির ফাইল দেখে সারাংশ লেখো',
  status: 'running',
  phase: 'executing',
  revision: 4,
  device_id: DEV,
  workspace_id: 'ws-accounts',
  provider_id: 'openrouter',
  model_id: 'vendor/planner:free',
  reconciliation_required: false,
  error_code: null,
  created_at: NOW - 60_000,
  updated_at: NOW,
  started_at: NOW - 50_000,
  finished_at: null,
  command: 'বিক্রির ফাইল দেখে সারাংশ লেখো',
  owner_input: null,
  owner_input_at: null,
  plan_revision: 2,
  policy_revision: 3,
  device_policy_revision: 3,
  event_seq: 2,
  scope: { tools: ['files.write_new'] },
  budget: BUDGET,
  device: { id: DEV, name: 'অফিস PC', status: 'active', connectivity: 'online', last_seen_at: NOW },
  steps: [],
  report: null,
  ...over,
});

const REPORT = {
  schema_version: 1,
  task_id: TASK,
  outcome: 'completed',
  summary: 'কাজ শেষ।',
  summary_source: 'model',
  checks: [
    {
      step_id: STEP,
      ordinal: 1,
      tool_id: 'files.write_new',
      assertion: 'file_created',
      result: 'passed',
      evidence_id: 'x',
      mandatory: true,
    },
  ],
  changes: [
    {
      device: { id: DEV, name: 'অফিস PC' },
      workspace: 'ws-accounts',
      relative_path: 'রিপোর্ট/সারাংশ.txt',
      sha256: HASH,
      bytes: 41,
      reconciled: false,
      location: 'local_device',
    },
  ],
  sources: [
    {
      url: 'https://example.org/reserve',
      final_url: 'https://example.org/reserve/2026',
      retrieved_at: '2026-11-07T09:00:00.000Z',
      title: 'রিজার্ভ পাতা',
      status: 'retrieved',
    },
  ],
  errors: [],
  unknowns: [],
  reconciliation_required: false,
  usage_estimate: { ...BUDGET, active_ms: 61_000 },
  started_at: NOW - 50_000,
  finished_at: NOW,
};

interface Ctx {
  api: MockApi;
  state: { task: Record<string, unknown>; report: boolean };
  taskCalls: () => number;
}

async function setup(page: Page): Promise<Ctx> {
  const api = await mockApi(page);
  const state = { task: detail(), report: false };
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set(`GET /api/v1/tasks/${TASK}`, (route) => ok(route, state.task));
  api.handlers.set(`GET /api/v1/tasks/${TASK}/events`, (route) =>
    ok(route, { items: [], next_seq: 2, event_seq: 2 }),
  );
  api.handlers.set(`GET /api/v1/tasks/${TASK}/report`, (route) =>
    state.report ? ok(route, { report: REPORT, created_at: NOW }) : fail(route, 404, 'NOT_FOUND'),
  );
  return { api, state, taskCalls: () => api.calls.filter((c) => c === `GET /api/v1/tasks/${TASK}`).length };
}

/** A phone tab going to the background and coming back: the page's own visibility signal. */
const setVisibility = (page: Page, state: 'hidden' | 'visible') =>
  page.evaluate((s) => {
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => s });
    document.dispatchEvent(new Event('visibilitychange'));
  }, state);

test.describe('durable updates (T43)', () => {
  test('a hidden tab does not poll; coming back asks once at once and shows the new status', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto(`/agent/tasks/${TASK}`);
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText('চলছে').first()).toBeVisible();

    await setVisibility(page, 'hidden');
    const before = ctx.taskCalls();
    await page.waitForTimeout(5600); // longer than the 5-second poll
    expect(ctx.taskCalls()).toBe(before);

    // The task finished while the phone was away.
    ctx.state.task = detail({
      status: 'completed',
      finished_at: NOW,
      report: { outcome: 'completed', summary_source: 'model', created_at: NOW },
    });
    ctx.state.report = true;
    await setVisibility(page, 'visible');
    await expect(page.getByText('সম্পন্ন').first()).toBeVisible({ timeout: 2500 });
    expect(ctx.taskCalls()).toBeGreaterThan(before);
    await expect(page.getByRole('heading', { name: 'যাচাই' })).toBeVisible();
  });

  test('a report that is not ready yet catches up when the tab returns, and Retry works', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto(`/agent/tasks/${TASK}/report`);
    await expect(page.getByText('কাজ শেষ হলে রিপোর্ট দেখা যাবে।')).toBeVisible();
    ctx.state.report = true;
    await setVisibility(page, 'visible');
    await expect(page.getByRole('heading', { name: 'যাচাই' })).toBeVisible({ timeout: 2500 });

    const page2 = await page.context().newPage();
    const ctx2 = await setup(page2);
    await page2.goto(`/agent/tasks/${TASK}/report`);
    await expect(page2.getByText('কাজ শেষ হলে রিপোর্ট দেখা যাবে।')).toBeVisible();
    ctx2.state.report = true;
    await page2.getByRole('button', { name: 'আবার চেষ্টা' }).click();
    await expect(page2.getByRole('heading', { name: 'যাচাই' })).toBeVisible();
    await page2.close();
  });

  test('paused with budget left says why and offers Continue; nothing claims it is running', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.state.task = detail({ status: 'paused_budget', phase: null });
    await page.goto(`/agent/tasks/${TASK}`);
    await expect(page.getByText('কাজটি থেমে আছে')).toBeVisible();
    await expect(page.getByText(/আজকের free AI উত্তর শেষ/)).toBeVisible();
    await expect(page.getByRole('button', { name: 'কাজ আবার চালান' })).toBeEnabled();
    await expect(page.getByText('থেমেছে: সীমা শেষ').first()).toBeVisible();
    await expect(page.getByText('চলছে', { exact: true })).toHaveCount(0);
  });
});

test.describe('report (T43)', () => {
  test('files stay on the computer, the download is only the report, a redirected source shows where it opened', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.state.report = true;
    ctx.state.task = detail({
      status: 'completed',
      finished_at: NOW,
      report: { outcome: 'completed', summary_source: 'model', created_at: NOW },
    });
    await page.goto(`/agent/tasks/${TASK}/report`);
    await expect(page.getByText('এই ফাইলগুলো শুধু নাম-লেখা কম্পিউটারে আছে।')).toBeVisible();
    await expect(page.getByText('শুধু অফিস PC-এ আছে')).toBeVisible();
    const download = page.getByRole('link', { name: 'রিপোর্ট download (JSON)' });
    await expect(download).toHaveAttribute('href', `/api/v1/tasks/${TASK}/export-report`);
    // No link to a file on the computer is ever offered.
    await expect(page.getByRole('link', { name: /সারাংশ\.txt/ })).toHaveCount(0);
    const source = page.getByRole('link', { name: 'রিজার্ভ পাতা' });
    await expect(source).toHaveAttribute('href', 'https://example.org/reserve');
    await expect(source).toHaveAttribute('rel', 'noopener noreferrer');
    await expect(page.getByText('খুলেছে https://example.org/reserve/2026 হিসেবে')).toBeVisible();
  });
});

test.describe('provider status (T43)', () => {
  const USAGE = (attempts: number) => ({
    utc_day: '2026-11-07',
    attempts,
    local_limit: 45,
    provider_limit_known: false,
    providers: [{ provider_id: 'openrouter', attempts, local_limit: 45 }],
    share: null,
  });
  const AGENT_MODELS = {
    ...MODELS,
    models: [
      ...MODELS.models,
      {
        id: 'vendor/planner:free',
        label: 'Planner',
        provider_id: 'openrouter',
        input_modalities: ['text'],
        free: true,
        modes: ['chat', 'agent'],
      },
    ],
  };

  test('shows what is ready, is read-only and carries no key field', async ({ page }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (route) => ok(route, AGENT_MODELS));
    api.handlers.set('GET /api/v1/usage', (route) => ok(route, USAGE(3)));
    await page.goto('/settings');
    const panel = page.getByRole('region', { name: 'Free AI provider' });
    await expect(panel.getByText('OpenRouter · প্রস্তুত')).toBeVisible();
    await expect(panel.getByText('Chat-এর free model: ৩টি')).toBeVisible();
    await expect(panel.getByText('Agent-এর জন্য যাচাই করা: ১টি')).toBeVisible();
    await expect(panel.getByText(/আজ: ৩ \/ ৪৫ local চেষ্টা/)).toBeVisible();
    await expect(panel.getByText(/Model তালিকা যাচাই:/)).toBeVisible();
    await expect(panel.locator('input, textarea, select, button')).toHaveCount(0);
    // Gemini and Groq are not configured, so they are not listed.
    await expect(panel.getByText('Google Gemini')).toHaveCount(0);
    await expect(panel.getByText('Groq')).toHaveCount(0);
  });

  test('a used-up local limit is a warning with text; no models means not available; members see no Agent line', async ({
    page,
  }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (route) => ok(route, AGENT_MODELS));
    api.handlers.set('GET /api/v1/usage', (route) => ok(route, USAGE(45)));
    await page.goto('/settings');
    const panel = page.getByRole('region', { name: 'Free AI provider' });
    await expect(panel.getByText('OpenRouter · আজকের local সীমা শেষ')).toBeVisible();

    const page2 = await page.context().newPage();
    const api2 = await mockApi(page2);
    api2.handlers.set('GET /api/v1/models', (route) => ok(route, { models: [], checked_at: 1 }));
    api2.handlers.set('GET /api/v1/usage', (route) => ok(route, USAGE(0)));
    await page2.goto('/settings');
    await expect(
      page2.getByRole('region', { name: 'Free AI provider' }).getByText('OpenRouter · পাওয়া যাচ্ছে না'),
    ).toBeVisible();
    await page2.close();

    const page3 = await page.context().newPage();
    const api3 = await mockApi(page3);
    api3.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম' }),
    );
    api3.handlers.set('GET /api/v1/models', (route) => ok(route, AGENT_MODELS));
    api3.handlers.set('GET /api/v1/usage', (route) =>
      ok(route, { ...USAGE(1), share: { used: 1, limit: 10 } }),
    );
    await page3.goto('/settings');
    const member = page3.getByRole('region', { name: 'Free AI provider' });
    await expect(member.getByText('Chat-এর free model: ৩টি')).toBeVisible();
    await expect(member.getByText(/Agent-এর জন্য যাচাই করা/)).toHaveCount(0);
    await page3.close();
  });

  test('a failed load says so; the page keeps working', async ({ page }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (route) => fail(route, 503, 'MODEL_REGISTRY_UNAVAILABLE', true));
    api.handlers.set('GET /api/v1/usage', (route) => ok(route, USAGE(0)));
    await page.goto('/settings');
    await expect(page.getByText('Provider-এর অবস্থা লোড হয়নি।')).toBeVisible();
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  });
});

test.describe('accessibility (T43)', () => {
  test('report, pending report and Settings with the panel: no serious axe violations, no overflow at 360px', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
    ctx.api.handlers.set('GET /api/v1/usage', (route) =>
      ok(route, {
        utc_day: '2026-11-07',
        attempts: 1,
        local_limit: 45,
        provider_limit_known: false,
        providers: [{ provider_id: 'openrouter', attempts: 1, local_limit: 45 }],
        share: null,
      }),
    );
    await page.setViewportSize({ width: 360, height: 780 });
    const visit = async (path: string, ready: () => Promise<void>) => {
      await page.goto(path);
      await ready();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
        path,
      ).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
    };
    await visit(`/agent/tasks/${TASK}/report`, () =>
      expect(page.getByText('কাজ শেষ হলে রিপোর্ট দেখা যাবে।')).toBeVisible(),
    );
    ctx.state.report = true;
    await visit(`/agent/tasks/${TASK}/report`, () =>
      expect(page.getByRole('heading', { name: 'যাচাই' })).toBeVisible(),
    );
    await visit('/settings', () =>
      expect(page.getByRole('region', { name: 'Free AI provider' }).getByText(/প্রস্তুত/)).toBeVisible(),
    );
  });
});
