import { readFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { fail, mockApi, ok, type MockApi } from './fixtures';

const DOC = {
  schema_version: 1,
  exported_at: 1_000,
  settings: { theme: 'dark', locale: 'en' },
  conversations: [
    {
      title: 'বাজেট',
      created_at: 10,
      turns: [
        {
          input_text: 'প্রশ্ন',
          output_text: 'উত্তর',
          model_id: 'openrouter/free',
          provider_id: 'openrouter',
          status: 'completed',
          created_at: 11,
        },
        {
          input_text: 'আবার',
          output_text: '',
          model_id: 'openrouter/free',
          provider_id: 'openrouter',
          status: 'failed',
          created_at: 12,
        },
      ],
    },
  ],
  omitted_active_count: 0,
};

async function setup(page: Page) {
  const api = await mockApi(page);
  const bodies: Record<string, unknown>[] = [];
  let settings = { theme: 'system', locale: 'bn', memory_enabled: true, revision: 0 };
  api.handlers.set('GET /api/v1/settings', (route) => ok(route, settings));
  api.handlers.set('PATCH /api/v1/settings', (route) => {
    const body = route.request().postDataJSON() as {
      theme: string;
      locale: string;
      expected_revision: number;
    };
    bodies.push({ kind: 'settings', ...body });
    settings = { ...settings, theme: body.theme, locale: body.locale, revision: settings.revision + 1 };
    return ok(route, settings);
  });
  api.handlers.set('GET /api/v1/usage', (route) =>
    ok(route, { utc_day: '2026-10-31', attempts: 7, local_limit: 45, provider_limit_known: false }),
  );
  api.handlers.set('GET /api/v1/export', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      headers: { 'content-disposition': 'attachment; filename="rar-ai-backup-2026-10-31.json"' },
      body: JSON.stringify(DOC),
    }),
  );
  api.handlers.set('POST /api/v1/import', (route) => {
    bodies.push({ kind: 'import', body: route.request().postDataJSON() });
    settings = { ...settings, theme: 'dark', locale: 'en', revision: settings.revision + 1 };
    return ok(route, { imported_conversations: 1, imported_turns: 2, settings_applied: true });
  });
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 1, name: 'সেটিংস' })).toBeVisible();
  return { api, bodies, setSettings: (s: typeof settings) => (settings = s) };
}

const fileInput = (page: Page) => page.locator('input[type=file][accept*="json"]');
const json = (name: string, text: string) => ({
  name,
  mimeType: 'application/json',
  buffer: Buffer.from(text),
});

test.describe('settings and backup UI (T19)', () => {
  test('theme change previews immediately and persists with the expected revision', async ({ page }) => {
    const { bodies } = await setup(page);
    await expect(page.getByText('আজ: ৪৫টির মধ্যে ৭টি স্থানীয় চেষ্টা (আনুমানিক)')).toBeVisible();
    await page.getByRole('combobox', { name: 'থিম' }).selectOption('dark');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.getByText('সেটিংস সংরক্ষিত হয়েছে।')).toBeVisible();
    expect(bodies).toEqual([{ kind: 'settings', theme: 'dark', locale: 'bn', expected_revision: 0 }]);
  });

  test('a failed save rolls back the preview and keeps the previous setting', async ({ page }) => {
    const { api } = await setup(page);
    api.handlers.set('PATCH /api/v1/settings', (route) => fail(route, 503, 'STORAGE_UNAVAILABLE', true));
    await page.getByRole('combobox', { name: 'থিম' }).selectOption('dark');
    await expect(page.getByRole('alert')).toContainText('Storage সাময়িকভাবে পাওয়া যাচ্ছে না');
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', /.+/);
    await expect(page.getByRole('combobox', { name: 'থিম' })).toHaveValue('system');
  });

  test('a revision conflict reloads settings and explains it', async ({ page }) => {
    const { api, setSettings } = await setup(page);
    api.handlers.set('PATCH /api/v1/settings', (route) => {
      setSettings({ theme: 'light', locale: 'bn', memory_enabled: true, revision: 5 });
      return fail(route, 409, 'REVISION_CONFLICT');
    });
    await page.getByRole('combobox', { name: 'থিম' }).selectOption('dark');
    await expect(page.getByRole('alert')).toContainText('অন্য device-এ বদলেছে');
    await expect(page.getByRole('combobox', { name: 'থিম' })).toHaveValue('light');
  });

  test('language switches labels only', async ({ page }) => {
    await setup(page);
    await page.getByRole('combobox', { name: 'ভাষা' }).selectOption('en');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
  });

  test('export downloads the versioned file and shows the readable-backup warning', async ({ page }) => {
    await setup(page);
    await expect(
      page.getByText('ব্যাকআপ ফাইলে আপনার চ্যাট পড়ার মতো লেখা হিসেবে থাকে।', { exact: false }),
    ).toBeVisible();
    const download = page.waitForEvent('download');
    await page.getByRole('button', { name: 'JSON export' }).click();
    const file = await download;
    expect(file.suggestedFilename()).toBe('rar-ai-backup-2026-10-31.json');
    const saved = await file.path();
    expect(JSON.parse(readFileSync(saved, 'utf8'))).toEqual(DOC);
    await expect(page.getByText('ব্যাকআপ ডাউনলোড হয়েছে।')).toBeVisible();
  });

  test('an oversized export fails explicitly', async ({ page }) => {
    const { api } = await setup(page);
    api.handlers.set('GET /api/v1/export', (route) => fail(route, 413, 'EXPORT_TOO_LARGE'));
    await page.getByRole('button', { name: 'JSON export' }).click();
    await expect(page.getByRole('alert')).toContainText('একটি ব্যাকআপ ফাইলের সীমার চেয়ে বড়');
  });

  test('cancelled picker, invalid JSON and invalid structure change nothing', async ({ page }) => {
    const { bodies } = await setup(page);
    await fileInput(page).setInputFiles([]);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await fileInput(page).setInputFiles(json('bad.json', '{not json'));
    await expect(page.getByRole('alert')).toContainText('ফাইলটি বৈধ JSON নয়।');
    await fileInput(page).setInputFiles(json('wrong.json', JSON.stringify({ ...DOC, owner_id: 'x' })));
    await expect(page.getByRole('alert')).toContainText('এটি বৈধ RAR-AI ব্যাকআপ ফাইল নয় ($)।');
    await fileInput(page).setInputFiles(
      json(
        'turn.json',
        JSON.stringify({
          ...DOC,
          conversations: [{ ...DOC.conversations[0], turns: [{ status: 'accepted' }] }],
        }),
      ),
    );
    await expect(page.getByRole('alert')).toContainText('$.conversations[0].turns[0]');
    expect(bodies).toEqual([]);
  });

  test('a file over 5 MB is rejected before upload', async ({ page }) => {
    const { bodies } = await setup(page);
    await fileInput(page).setInputFiles(json('big.json', `{"x":"${'a'.repeat(5 * 1024 * 1024)}"}`));
    await expect(page.getByRole('alert')).toContainText('৫ MB-এর বেশি');
    expect(bodies).toEqual([]);
  });

  test('preview shows counts and the copy notice; Cancel sends nothing; Confirm imports and applies settings', async ({
    page,
  }) => {
    const { bodies } = await setup(page);
    await fileInput(page).setInputFiles(json('backup.json', JSON.stringify(DOC)));
    const dialog = page.getByRole('dialog', { name: 'Import-এর আগে দেখুন' });
    await expect(dialog).toContainText('১টি কথোপকথন, ২টি বার্তা');
    await expect(dialog).toContainText('নতুন কপি হিসেবে যুক্ত হবে');
    await expect(dialog).toContainText('ফাইলের থিম ও ভাষাও প্রয়োগ হবে।');
    await dialog.getByRole('button', { name: 'বাতিল' }).click();
    await expect(dialog).toBeHidden();
    expect(bodies).toEqual([]);

    await fileInput(page).setInputFiles(json('backup.json', JSON.stringify(DOC)));
    await dialog.getByRole('button', { name: 'Import করুন' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('১টি কথোপকথন ও ২টি বার্তা import হয়েছে।')).toBeVisible();
    expect(bodies).toEqual([{ kind: 'import', body: DOC }]);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  });

  test('a rejected import (storage limit) reports the reason and keeps the page usable', async ({ page }) => {
    const { api } = await setup(page);
    api.handlers.set('POST /api/v1/import', (route) => fail(route, 507, 'STORAGE_LIMIT'));
    await fileInput(page).setInputFiles(json('backup.json', JSON.stringify(DOC)));
    await page.getByRole('dialog').getByRole('button', { name: 'Import করুন' }).click();
    await expect(page.getByRole('alert')).toContainText('Storage-এর সীমা পূর্ণ');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'JSON import' })).toBeEnabled();
  });
});

export type { MockApi };
