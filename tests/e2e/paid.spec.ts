/**
 * T86 — AI provider & cost panel and paid confirmation UI (F22/F23, R32).
 * Synthetic API only: the key below is a made-up string that is not key-shaped
 * for the secret scanner, and no request leaves the browser.
 */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, MODELS, mockApi, ok, pickModel, sse, type MockApi } from './fixtures';

const FAKE_KEY = 'fixture-openrouter-key-for-e2e-WXYZ';
const PAID = 'vendor/paid-model';
const PAID_2 = 'vendor/backup-model';
const TURN_ID = '00000000-0000-4000-8000-0000000000a1';
const main = (page: Page) => page.getByRole('main');

type Mode = 'off' | 'ask' | 'auto';

/** Stateful synthetic admin store mirroring the Worker contract (revisions, write-only key). */
class AdminStore {
  key: {
    last4: string;
    revision: number;
    limit_usd: number | null;
    limit_remaining_usd: number | null;
    limit_reset?: string | null;
    checked_at?: number;
  } | null = null;
  vaultReady = true;
  mode: Mode = 'off';
  budget = 0;
  cap = 0;
  approved: { model_id: string; prompt_price: number; completion_price: number }[] = [];
  revision = 0;
  caps: Record<string, number> = { anthropic: 5_000_000, openai: 5_000_000 };
  catalog = [
    { model_id: PAID_2, label: 'Backup Model', prompt_price: 1_000_000, completion_price: 2_000_000 },
    { model_id: PAID, label: 'Paid Model', prompt_price: 3_000_000, completion_price: 15_000_000 },
  ];
  writes: { key: string; body: Record<string, unknown> }[] = [];
  failNextKey: string | null = null;

  blockers() {
    const b: string[] = [];
    if (this.mode === 'off') b.push('mode_off');
    if (!this.key) b.push('no_key');
    if (!this.vaultReady) b.push('vault');
    if (this.approved.length === 0) b.push('no_model');
    if (this.budget <= 0) b.push('no_budget');
    if (this.cap <= 0) b.push('no_daily_cap');
    return b;
  }

  policy() {
    const blockers = this.blockers();
    return {
      mode: this.mode,
      monthly_budget_micro_usd: this.budget,
      daily_paid_call_cap: this.cap,
      approved_models: this.approved.map((m) => ({ provider_id: 'openrouter', ...m, approved_at: 1 })),
      provider_caps: this.caps,
      usage: {
        month: 'month:2026-11',
        month_committed_micro_usd: 174_720,
        month_recorded_micro_usd: 4_321,
        month_calls: 2,
        day: 'day:2026-11-01',
        day_calls: 1,
        day_committed_micro_usd: 4_321,
        families: [
          { family: 'anthropic', committed_micro_usd: 1_250_000, recorded_micro_usd: 4_321, calls: 2 },
        ],
      },
      ready: blockers.length === 0,
      blockers,
      updated_at: 1,
      revision: this.revision,
    };
  }

  keyDto() {
    return this.key
      ? {
          provider_id: 'openrouter',
          last4: this.key.last4,
          created_at: 1,
          updated_at: 1,
          limit_usd: this.key.limit_usd,
          limit_remaining_usd: this.key.limit_remaining_usd,
          limit_reset: this.key.limit_reset ?? null,
          checked_at: this.key.checked_at ?? 1,
          revision: this.key.revision,
        }
      : null;
  }

  install(api: MockApi) {
    api.handlers.set('GET /api/v1/admin/provider-keys', (route) =>
      ok(route, { keys: this.key ? [this.keyDto()] : [], vault_ready: this.vaultReady }),
    );
    api.handlers.set('PUT /api/v1/admin/provider-keys/openrouter', (route) => {
      const body = route.request().postDataJSON() as { key: string; expected_revision: number };
      this.writes.push({ key: 'PUT key', body });
      if (this.failNextKey) {
        const code = this.failNextKey;
        this.failNextKey = null;
        return fail(route, code === 'KEY_INVALID' ? 400 : 503, code);
      }
      if (body.expected_revision !== (this.key?.revision ?? 0)) return fail(route, 409, 'REVISION_CONFLICT');
      this.key = {
        last4: body.key.trim().slice(-4),
        revision: this.key ? this.key.revision + 1 : 0,
        limit_usd: null,
        limit_remaining_usd: null,
      };
      return ok(route, this.keyDto());
    });
    api.handlers.set('DELETE /api/v1/admin/provider-keys/openrouter', (route) => {
      const body = route.request().postDataJSON() as { expected_revision: number };
      this.writes.push({ key: 'DELETE key', body });
      if (!this.key || body.expected_revision !== this.key.revision)
        return fail(route, 409, 'REVISION_CONFLICT');
      this.key = null;
      return ok(route, { deleted: true });
    });
    api.handlers.set('POST /api/v1/admin/provider-keys/openrouter/refresh', (route) => {
      this.writes.push({
        key: 'POST refresh',
        body: route.request().postDataJSON() as Record<string, unknown>,
      });
      if (!this.key) return fail(route, 404, 'NOT_FOUND');
      // The provider now reports less left and a total (non-resetting) limit.
      this.key = { ...this.key, limit_remaining_usd: 3.25, limit_reset: null, checked_at: 1_800_000_000_000 };
      return ok(route, this.keyDto());
    });
    api.handlers.set('GET /api/v1/admin/paid-policy', (route) => ok(route, this.policy()));
    api.handlers.set('PATCH /api/v1/admin/paid-policy', (route) => {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      this.writes.push({ key: 'PATCH policy', body });
      if (body.expected_revision !== this.revision) return fail(route, 409, 'REVISION_CONFLICT');
      if (typeof body.mode === 'string') this.mode = body.mode as Mode;
      if (typeof body.monthly_budget_micro_usd === 'number') this.budget = body.monthly_budget_micro_usd;
      if (typeof body.daily_paid_call_cap === 'number') this.cap = body.daily_paid_call_cap;
      if (body.provider_caps && typeof body.provider_caps === 'object')
        this.caps = body.provider_caps as Record<string, number>;
      if (Array.isArray(body.approved_models)) {
        const kept = new Map(this.approved.map((m) => [m.model_id, m]));
        this.approved = (body.approved_models as string[]).map((id) => {
          const existing = kept.get(id);
          if (existing) return existing;
          const c = this.catalog.find((x) => x.model_id === id);
          return {
            model_id: id,
            prompt_price: c?.prompt_price ?? 0,
            completion_price: c?.completion_price ?? 0,
          };
        });
      }
      this.revision += 1;
      return ok(route, this.policy());
    });
    api.handlers.set('GET /api/v1/admin/paid-models', (route) =>
      ok(route, { models: this.catalog, checked_at: 1 }),
    );
  }
}

async function adminSetup(page: Page, settings?: Record<string, unknown>) {
  const api = await mockApi(page, settings);
  const store = new AdminStore();
  store.install(api);
  return { api, store };
}

test.describe('AI provider & cost panel (T86)', () => {
  test('saves, replaces and deletes the key without ever showing it again', async ({ page }) => {
    const { store } = await adminSetup(page);
    await page.goto('/settings');
    await main(page).getByRole('link', { name: 'AI ও খরচ' }).click();
    await expect(page).toHaveURL(/\/settings\/providers$/);
    await expect(main(page).getByRole('heading', { level: 1, name: 'AI provider ও খরচ' })).toBeVisible();
    await expect(main(page).getByText('কোনো key সংরক্ষিত নেই', { exact: true })).toBeVisible();

    const field = main(page).getByLabel('OpenRouter API key');
    await expect(field).toHaveAttribute('type', 'password');
    await field.fill(FAKE_KEY);
    await main(page).getByRole('button', { name: 'Key সংরক্ষণ করুন' }).click();
    await expect(main(page).getByText('সংরক্ষিত · ••••WXYZ')).toBeVisible();
    expect(store.writes.at(-1)).toEqual({ key: 'PUT key', body: { key: FAKE_KEY, expected_revision: 0 } });
    // Never placed back into any input or rendered anywhere.
    expect(await page.content()).not.toContain(FAKE_KEY);
    await expect(main(page).getByLabel('OpenRouter API key')).toHaveCount(0);
    await expect(main(page).getByText(/কোনো খরচ-সীমা নেই/)).toBeVisible();

    // Replace asks first; Cancel is focused and changes nothing.
    await main(page).getByRole('button', { name: 'বদলান' }).click();
    await main(page).getByLabel('OpenRouter API key').fill('fixture-second-key-ABCD');
    await main(page).getByRole('button', { name: 'Key সংরক্ষণ করুন' }).click();
    const replace = page.getByRole('dialog', { name: 'সংরক্ষিত key বদলাবেন?' });
    await expect(replace.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await replace.getByRole('button', { name: 'Key সংরক্ষণ করুন' }).click();
    await expect(main(page).getByText('সংরক্ষিত · ••••ABCD')).toBeVisible();
    expect(store.writes.at(-1)?.body).toEqual({ key: 'fixture-second-key-ABCD', expected_revision: 0 });

    // Delete with a destructive confirmation (Cancel focused).
    await main(page).getByRole('button', { name: 'মুছুন' }).click();
    const del = page.getByRole('dialog', { name: 'সংরক্ষিত key মুছবেন?' });
    await expect(del.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await del.getByRole('button', { name: 'মুছুন' }).click();
    await expect(main(page).getByText('কোনো key সংরক্ষিত নেই', { exact: true })).toBeVisible();
    expect(store.writes.at(-1)).toEqual({ key: 'DELETE key', body: { expected_revision: 1 } });
  });

  test('a long model list starts short and grows on request; search still covers all of it', async ({
    page,
  }) => {
    const { store } = await adminSetup(page);
    store.catalog = Array.from({ length: 30 }, (_, i) => ({
      model_id: `vendor/model-${i + 1}`,
      label: `Model ${i + 1}`,
      prompt_price: 1_000_000,
      completion_price: 2_000_000,
    }));
    await page.goto('/settings/providers');
    const boxes = main(page).getByRole('checkbox', { name: /^Model \d+/ });
    await expect(boxes).toHaveCount(8);
    await main(page).getByRole('button', { name: 'আরও দেখুন' }).click();
    await expect(boxes).toHaveCount(28);
    await main(page).getByRole('searchbox', { name: 'Model খুঁজুন' }).fill('Model 30');
    await expect(boxes).toHaveCount(1);
  });

  test('a rejected key shows the reason and stores nothing; a missing vault disables saving', async ({
    page,
  }) => {
    const { store } = await adminSetup(page);
    store.failNextKey = 'KEY_INVALID';
    await page.goto('/settings/providers');
    await main(page).getByLabel('OpenRouter API key').fill(FAKE_KEY);
    await main(page).getByRole('button', { name: 'Key সংরক্ষণ করুন' }).click();
    await expect(main(page).getByRole('alert')).toContainText('Provider এই key গ্রহণ করেনি');
    await expect(main(page).getByText('কোনো key সংরক্ষিত নেই', { exact: true })).toBeVisible();

    store.vaultReady = false;
    await page.reload();
    await expect(main(page).getByText(/KEY_ENCRYPTION_KEY/)).toBeVisible();
    await expect(main(page).getByLabel('OpenRouter API key')).toBeDisabled();
  });

  test('mode changes save with the revision; automatic needs an explicit confirmation', async ({ page }) => {
    const { store } = await adminSetup(page);
    await page.goto('/settings/providers');
    await expect(main(page).getByText(/Paid উত্তর এখনো প্রস্তুত নয়: mode বন্ধ, কোনো key/)).toBeVisible();
    await main(page)
      .getByRole('radio', { name: /প্রতিবার জিজ্ঞেস করবে/ })
      .click();
    await expect(main(page).getByRole('radio', { name: /প্রতিবার জিজ্ঞেস করবে/ })).toBeChecked();
    expect(store.writes.at(-1)).toEqual({ key: 'PATCH policy', body: { mode: 'ask', expected_revision: 0 } });

    await main(page)
      .getByRole('radio', { name: /নিজে থেকে/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'না জিজ্ঞেস করেই paid model ব্যবহার করবেন?' });
    await expect(dialog.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(main(page).getByRole('radio', { name: /প্রতিবার জিজ্ঞেস করবে/ })).toBeChecked();
    expect(store.writes).toHaveLength(1);

    await main(page)
      .getByRole('radio', { name: /নিজে থেকে/ })
      .click();
    await dialog.getByRole('button', { name: 'নিজে থেকে চালু করুন' }).click();
    await expect(main(page).getByRole('radio', { name: /নিজে থেকে/ })).toBeChecked();
    expect(store.writes.at(-1)?.body).toEqual({ mode: 'auto', expected_revision: 1 });
  });

  test('budget form validates, saves micro-USD and shows usage estimates', async ({ page }) => {
    const { store } = await adminSetup(page);
    await page.goto('/settings/providers');
    const budget = main(page).getByLabel('মাসিক সীমা (USD)');
    const cap = main(page).getByLabel('দিনে কতগুলো paid উত্তর');
    await budget.fill('abc');
    await cap.fill('900');
    await main(page).getByRole('button', { name: 'সীমা সংরক্ষণ করুন' }).click();
    await expect(budget).toHaveAttribute('aria-invalid', 'true');
    await expect(cap).toHaveAttribute('aria-invalid', 'true');
    expect(store.writes).toHaveLength(0);

    await budget.fill('2.5');
    await cap.fill('10');
    await main(page).getByRole('button', { name: 'সীমা সংরক্ষণ করুন' }).click();
    await expect(main(page).getByText(/আজ: ১০টির মধ্যে ১টি paid উত্তর/)).toBeVisible();
    expect(store.writes.at(-1)?.body).toEqual({
      monthly_budget_micro_usd: 2_500_000,
      daily_paid_call_cap: 10,
      provider_caps: { anthropic: 5_000_000, openai: 5_000_000 },
      expected_revision: 0,
    });
    await expect(budget).toHaveValue('2.5');
    await expect(main(page).getByText(/এ মাসে: ~\$০\.০০৪৩ খরচ/)).toBeVisible();
  });

  test('per-provider caps (T87b): Claude and GPT have their own monthly limits inside the budget', async ({
    page,
  }) => {
    const { store } = await adminSetup(page);
    store.caps = { anthropic: 5_000_000, openai: 5_000_000, mistralai: 700_000 };
    await page.goto('/settings/providers');
    const claude = main(page).getByLabel('Claude (Anthropic), মাসে কত USD');
    const gpt = main(page).getByLabel('GPT (OpenAI), মাসে কত USD');
    await expect(claude).toHaveValue('5');
    await expect(gpt).toHaveValue('5');
    await expect(main(page).getByText(/Claude \(Anthropic\): \$৫\.০০-এর মধ্যে \$১\.২৫/)).toBeVisible();
    await claude.fill('x');
    await main(page).getByRole('button', { name: 'সীমা সংরক্ষণ করুন' }).click();
    await expect(claude).toHaveAttribute('aria-invalid', 'true');
    expect(store.writes).toHaveLength(0);
    await claude.fill('3');
    await gpt.fill('0');
    await main(page).getByRole('button', { name: 'সীমা সংরক্ষণ করুন' }).click();
    await expect(gpt).toHaveValue('0');
    // Families without a field keep their saved cap.
    expect(store.writes.at(-1)?.body).toMatchObject({
      provider_caps: { anthropic: 3_000_000, openai: 0, mistralai: 700_000 },
      expected_revision: 0,
    });
  });

  test('approves models from the searchable list in order and flags a price rise', async ({ page }) => {
    const { store } = await adminSetup(page);
    await page.goto('/settings/providers');
    const save = main(page).getByRole('button', { name: 'Model সংরক্ষণ করুন' });
    await expect(save).toBeDisabled();
    await main(page).getByRole('searchbox', { name: 'Model খুঁজুন' }).fill('paid');
    await expect(main(page).getByRole('checkbox')).toHaveCount(1);
    await main(page)
      .getByRole('checkbox', { name: /Paid Model/ })
      .check();
    await main(page).getByRole('searchbox', { name: 'Model খুঁজুন' }).fill('');
    await main(page)
      .getByRole('checkbox', { name: /Backup Model/ })
      .check();
    await save.click();
    await expect(save).toBeDisabled();
    expect(store.writes.at(-1)?.body).toEqual({ approved_models: [PAID, PAID_2], expected_revision: 0 });
    await expect(main(page).getByText(/input \$৩\.০০ · output \$১৫\.০০ প্রতি ১০ লাখ token/)).toBeVisible();

    store.catalog = store.catalog.map((m) => (m.model_id === PAID ? { ...m, prompt_price: 4_000_000 } : m));
    await page.reload();
    await expect(main(page).getByText(/দাম বেড়েছে/)).toBeVisible();
  });

  test('shows the limit reset period, warns about a daily limit and refreshes it from the provider (T87)', async ({
    page,
  }) => {
    const { store } = await adminSetup(page);
    store.key = { last4: 'WXYZ', revision: 2, limit_usd: 1, limit_remaining_usd: 1, limit_reset: 'daily' };
    await page.goto('/settings/providers');
    await expect(
      main(page).getByText(/Provider-এ সীমা: \$১\.০০ · বাকি: \$১\.০০ · প্রতিদিন নতুন হয়/),
    ).toBeVisible();
    await expect(main(page).getByText(/প্রতিদিন নতুন করে শুরু হয়, তাই মোট খরচ আটকায় না/)).toBeVisible();
    await expect(main(page).getByText(/^যাচাই: /)).toBeVisible();
    await main(page).getByRole('button', { name: 'আবার যাচাই করুন' }).click();
    await expect(main(page).getByText(/বাকি: \$৩\.২৫ · মোট, নতুন হয় না/)).toBeVisible();
    await expect(main(page).getByText(/প্রতিদিন নতুন করে শুরু হয়/)).toHaveCount(0);
    expect(store.writes.at(-1)).toEqual({ key: 'POST refresh', body: {} });
    expect(store.key?.revision).toBe(2);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`panel and dialog pass axe and fit 360px (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const { store } = await adminSetup(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
      store.key = { last4: 'WXYZ', revision: 0, limit_usd: 5, limit_remaining_usd: 4.5 };
      store.mode = 'ask';
      store.budget = 2_000_000;
      store.cap = 5;
      store.approved = [{ model_id: PAID, prompt_price: 3_000_000, completion_price: 15_000_000 }];
      await page.setViewportSize({ width: 360, height: 780 });
      await page.goto('/settings/providers');
      await expect(main(page).getByText('এই mode-এ paid উত্তর প্রস্তুত।')).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      await main(page)
        .getByRole('radio', { name: /নিজে থেকে/ })
        .click();
      await expect(page.getByRole('dialog')).toBeVisible();
      const dialogResults = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        dialogResults.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
      ).toEqual([]);
    });
  }
});

// ---- Chat (F23) ----

interface ChatCtx {
  api: MockApi;
  posts: Record<string, unknown>[];
}

async function chatSetup(page: Page): Promise<ChatCtx> {
  const api = await mockApi(page);
  const posts: Record<string, unknown>[] = [];
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('POST /api/v1/conversations', async (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    posts.push(route.request().postDataJSON() as Record<string, unknown>);
    const handler = api.handlers.get('POST turns');
    if (handler) return handler(route);
    return fail(route, 500, 'PROVIDER_ERROR');
  });
  // History reload after a terminal event: keep the locally shown state by failing it.
  await page.route(/\/api\/v1\/conversations\/[0-9a-f-]{36}$/, (route) =>
    fail(route, 503, 'STORAGE_UNAVAILABLE'),
  );
  return { api, posts };
}

async function send(page: Page, text: string, firstTime = true) {
  await page.getByRole('textbox', { name: 'বার্তা' }).fill(text);
  await page.getByRole('button', { name: 'পাঠান' }).click();
  if (firstTime) {
    const notice = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
    await expect(notice).toBeVisible();
    await notice.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
  }
}

const paidStream = (route: Route, events: [string, unknown][]) => sse(route, events);

test.describe('paid answers in chat (T86)', () => {
  test('ask mode: confirm dialog, Cancel keeps the draft, confirm resends the same request with the token', async ({
    page,
  }) => {
    const { api, posts } = await chatSetup(page);
    let asked = 0;
    api.handlers.set('POST turns', (route: Route) => {
      const body = route.request().postDataJSON() as { paid_confirmation?: string };
      if (!body.paid_confirmation) {
        asked += 1;
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'PAID_CONFIRMATION_REQUIRED',
              message: 'x',
              request_id: 'req-e2e-1',
              retryable: false,
              details: {
                model_id: PAID,
                estimate_micro_usd: 174_720,
                budget_remaining: 1_825_280,
                confirmation_token: `v1.token-${asked}.mac`,
                expires_at: 9_999_999_999_999,
              },
            },
          }),
        });
      }
      return paidStream(route, [
        [
          'accepted',
          {
            turn_id: TURN_ID,
            conversation_revision: 1,
            billing_mode: 'paid',
            model_id: PAID,
            estimate_micro_usd: 174_720,
          },
        ],
        ['delta', { turn_id: TURN_ID, text: 'paid উত্তর' }],
        [
          'completed',
          {
            turn_id: TURN_ID,
            conversation_revision: 2,
            status: 'completed',
            actual_model: PAID,
            billing: { mode: 'paid', estimate_micro_usd: 174_720, actual_micro_usd: 4_321 },
          },
        ],
      ]);
    });
    await page.goto('/chat');
    await send(page, 'বিক্রির সারাংশ');
    const dialog = page.getByRole('dialog', { name: 'Paid model দিয়ে উত্তর নেবেন?' });
    await expect(dialog).toContainText(`Model: ${PAID}`);
    await expect(dialog).toContainText('সর্বোচ্চ খরচ: প্রায় $০.১৭৪৭');
    await expect(dialog).toContainText('এ মাসের budget-এ বাকি: $১.৮৩');
    await expect(dialog.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await dialog.getByRole('button', { name: 'বাতিল' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'বার্তা' })).toHaveValue('বিক্রির সারাংশ');
    expect(posts).toHaveLength(1);

    await page.getByRole('button', { name: 'পাঠান' }).click();
    await dialog.getByRole('button', { name: 'paid দিয়ে পাঠান' }).click();
    await expect(main(page).getByText('paid উত্তর', { exact: true })).toBeVisible();
    await expect(main(page).getByText('paid · ~$০.০০৪৩')).toBeVisible();
    expect(posts).toHaveLength(3);
    expect(posts[2]?.paid_confirmation).toBe('v1.token-2.mac');
    expect(posts[2]?.request_id).toBe(posts[1]?.request_id);
    expect(posts[1]).not.toHaveProperty('paid_confirmation');
  });

  test('paid on request (T87c): the owner picks a paid model, confirms, and a new chat starts free again', async ({
    page,
  }) => {
    const { api, posts } = await chatSetup(page);
    api.handlers.set('GET /api/v1/models', (route) =>
      ok(route, {
        ...MODELS,
        paid_models: [{ id: PAID, label: PAID, provider_id: 'openrouter', estimate_micro_usd: 174_720 }],
      }),
    );
    api.handlers.set('POST turns', (route: Route) => {
      const body = route.request().postDataJSON() as { paid_confirmation?: string };
      if (!body.paid_confirmation) {
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({
            error: {
              code: 'PAID_CONFIRMATION_REQUIRED',
              message: 'x',
              request_id: 'req-e2e-87c',
              retryable: false,
              details: {
                model_id: PAID,
                estimate_micro_usd: 174_720,
                budget_remaining: 1_825_280,
                confirmation_token: 'v1.token-87c.mac',
                expires_at: 9_999_999_999_999,
              },
            },
          }),
        });
      }
      return paidStream(route, [
        [
          'accepted',
          {
            turn_id: TURN_ID,
            conversation_revision: 1,
            billing_mode: 'paid',
            model_id: PAID,
            estimate_micro_usd: 174_720,
          },
        ],
        ['delta', { turn_id: TURN_ID, text: 'নিজে বাছা paid উত্তর' }],
        [
          'completed',
          {
            turn_id: TURN_ID,
            conversation_revision: 2,
            status: 'completed',
            actual_model: PAID,
            billing: { mode: 'paid', estimate_micro_usd: 174_720, actual_micro_usd: 4_321 },
          },
        ],
      ]);
    });
    await page.goto('/chat');
    const picker = page.getByRole('combobox', { name: 'Model' });
    // Free first: a new chat never starts on a paid model.
    await expect(picker).toHaveAttribute('data-value', 'auto');
    await picker.click();
    await expect(page.getByText('Paid (প্রতিটি উত্তরের আগে জিজ্ঞেস করে)')).toBeVisible();
    await page.keyboard.press('Escape');
    await pickModel(page, `${PAID} Paid`);
    await expect(main(page).getByText('Paid', { exact: true })).toBeVisible();
    await send(page, 'Claude দিয়ে উত্তর দিন');
    const dialog = page.getByRole('dialog', { name: 'Paid model দিয়ে উত্তর নেবেন?' });
    await dialog.getByRole('button', { name: 'paid দিয়ে পাঠান' }).click();
    await expect(main(page).getByText('নিজে বাছা paid উত্তর', { exact: true })).toBeVisible();
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ model_id: PAID, provider_id: 'openrouter', paid_on_request: true });
    expect(posts[0]).not.toHaveProperty('paid_confirmation');
    expect(posts[1]).toMatchObject({
      model_id: PAID,
      paid_on_request: true,
      paid_confirmation: 'v1.token-87c.mac',
    });
    await page.getByRole('link', { name: 'নতুন চ্যাট' }).first().click();
    await expect(picker).toHaveAttribute('data-value', 'auto');
  });

  test('auto mode: the fallback is shown and the answer is labelled paid; free answers say free', async ({
    page,
  }) => {
    const { api } = await chatSetup(page);
    let n = 0;
    api.handlers.set('POST turns', (route: Route) => {
      n += 1;
      if (n === 1) {
        return paidStream(route, [
          ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
          ['delta', { turn_id: TURN_ID, text: 'free উত্তর' }],
          [
            'completed',
            {
              turn_id: TURN_ID,
              conversation_revision: 2,
              status: 'completed',
              actual_model: 'vendor/routed:free',
            },
          ],
        ]);
      }
      const id = '00000000-0000-4000-8000-0000000000a2';
      return paidStream(route, [
        ['accepted', { turn_id: id, conversation_revision: 3 }],
        [
          'fallback',
          { turn_id: id, from_model: 'openrouter/free', to_model: PAID, estimate_micro_usd: 174_720 },
        ],
        ['delta', { turn_id: id, text: 'দ্বিতীয় উত্তর' }],
        [
          'completed',
          {
            turn_id: id,
            conversation_revision: 4,
            status: 'completed',
            actual_model: PAID,
            billing: { mode: 'paid', estimate_micro_usd: 174_720, actual_micro_usd: null },
          },
        ],
      ]);
    });
    await page.goto('/chat');
    await send(page, 'প্রথম');
    await expect(main(page).getByText('free উত্তর')).toBeVisible();
    await expect(main(page).getByText('free', { exact: true })).toBeVisible();
    await send(page, 'দ্বিতীয়', false);
    await expect(main(page).getByText('দ্বিতীয় উত্তর')).toBeVisible();
    // No reported cost: the estimate is shown as the approximate cost.
    await expect(main(page).getByText('paid · ~$০.১৭৪৭')).toBeVisible();
    await expect(main(page).getByText(PAID, { exact: true })).toBeVisible();
    await expect(page.locator('[aria-live="polite"]').first()).not.toBeEmpty();
  });

  test('a paid answer that cost less than $0.0001 says so instead of $0.00 (T87)', async ({ page }) => {
    const { api } = await chatSetup(page);
    api.handlers.set('POST turns', (route: Route) =>
      paidStream(route, [
        [
          'accepted',
          {
            turn_id: TURN_ID,
            conversation_revision: 1,
            billing_mode: 'paid',
            model_id: PAID,
            estimate_micro_usd: 1_500,
          },
        ],
        ['delta', { turn_id: TURN_ID, text: 'ঢাকা' }],
        [
          'completed',
          {
            turn_id: TURN_ID,
            conversation_revision: 2,
            status: 'completed',
            actual_model: PAID,
            billing: { mode: 'paid', estimate_micro_usd: 1_500, actual_micro_usd: 3 },
          },
        ],
      ]),
    );
    await page.goto('/chat');
    await send(page, 'রাজধানী?');
    await expect(main(page).getByText('paid · <$০.০০০১')).toBeVisible();
    await expect(main(page).getByText(/\$০\.০০$/)).toHaveCount(0);
  });

  test('when one free model is at its daily limit, the alert offers another free model with room (T87)', async ({
    page,
  }) => {
    const { api, posts } = await chatSetup(page);
    api.handlers.set('GET /api/v1/models', (route) =>
      ok(route, {
        ...MODELS,
        models: [
          ...MODELS.models,
          {
            id: 'gemini-3.8-flash',
            label: 'Gemini 3.8 Flash',
            provider_id: 'gemini',
            input_modalities: ['text'],
            free: true,
          },
        ],
      }),
    );
    api.handlers.set('GET /api/v1/usage', (route) =>
      ok(route, {
        utc_day: '2026-11-05',
        attempts: 45,
        local_limit: 45,
        provider_limit_known: false,
        providers: [
          { provider_id: 'openrouter', attempts: 45, local_limit: 45 },
          { provider_id: 'gemini', attempts: 3, local_limit: 20 },
        ],
      }),
    );
    api.handlers.set('POST turns', (route: Route) => {
      const body = route.request().postDataJSON() as { provider_id: string };
      if (body.provider_id === 'openrouter') return fail(route, 429, 'LOCAL_QUOTA');
      return paidStream(route, [
        ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
        ['delta', { turn_id: TURN_ID, text: 'Gemini উত্তর' }],
        [
          'completed',
          {
            turn_id: TURN_ID,
            conversation_revision: 2,
            status: 'completed',
            actual_model: 'gemini-3.8-flash',
          },
        ],
      ]);
    });
    await page.goto('/chat');
    await pickModel(page, 'Good Free OpenRouter'); // Auto would move on by itself
    await send(page, 'প্রশ্ন');
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText('Gemini 3.8 Flash-এ আজ এখনো free উত্তর বাকি আছে');
    await expect(page.getByRole('textbox', { name: 'বার্তা' })).toHaveValue('প্রশ্ন');
    await alert.getByRole('button', { name: 'Gemini 3.8 Flash ব্যবহার করুন' }).click();
    await expect(alert).toBeHidden();
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await expect(main(page).getByText('Gemini উত্তর')).toBeVisible();
    expect(posts.at(-1)?.provider_id).toBe('gemini');
  });

  test('a member whose daily share is used up is told to try tomorrow or ask the owner (T90)', async ({
    page,
  }) => {
    const { api } = await chatSetup(page);
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'সদস্য' }),
    );
    let share = { used: 5, limit: 5 };
    api.handlers.set('GET /api/v1/usage', (route) =>
      ok(route, {
        utc_day: '2026-11-05',
        attempts: share.used,
        local_limit: share.used,
        provider_limit_known: false,
        providers: [{ provider_id: 'openrouter', attempts: share.used, local_limit: share.used }],
        share,
      }),
    );
    api.handlers.set('POST turns', (route: Route) => fail(route, 429, 'LOCAL_QUOTA'));
    await page.goto('/chat');
    await send(page, 'প্রশ্ন');
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText('আজকের জন্য আপনার free উত্তর শেষ');
    await expect(alert).toContainText('owner-কে দৈনিক সীমা বাড়াতে বলুন');
    await expect(page.getByRole('textbox', { name: 'বার্তা' })).toHaveValue('প্রশ্ন');
    // Share left but the shared minute cap was hit: the general wording, not "used up for today".
    share = { used: 2, limit: 5 };
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await expect(alert).toContainText('স্থানীয় সীমা পূর্ণ হয়েছে');
    await expect(alert).not.toContainText('আজকের জন্য আপনার free উত্তর শেষ');
  });

  test('budget exhausted stops with a link to the cost settings and keeps the draft', async ({ page }) => {
    const { api } = await chatSetup(page);
    await adminSetupInto(api);
    api.handlers.set('POST turns', (route: Route) => fail(route, 402, 'PAID_BUDGET_EXHAUSTED'));
    await page.goto('/chat');
    await send(page, 'আরেকটি প্রশ্ন');
    const alert = main(page).getByRole('alert');
    await expect(alert).toContainText('এ মাসের paid budget-এ এই উত্তরের খরচ ধরছে না');
    await expect(page.getByRole('textbox', { name: 'বার্তা' })).toHaveValue('আরেকটি প্রশ্ন');
    await alert.getByRole('button', { name: 'খরচের settings খুলুন' }).click();
    await expect(page).toHaveURL(/\/settings\/providers$/);
  });
});

/** Admin routes for tests that start in chat and navigate to the panel. */
async function adminSetupInto(api: MockApi) {
  new AdminStore().install(api);
}
