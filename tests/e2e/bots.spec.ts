/** T152 — "Connected bots" in Settings and "Show to bots" on a knowledge note. Synthetic data only. */
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fail, mockApi, ok } from './fixtures';

const child = (id: string, name: string, over: object = {}) => ({
  id,
  name,
  connected: false,
  enabled: false,
  daily_limit: 30,
  used_today: 0,
  revision: 0,
  ...over,
});

async function bots(page: Page, locale = 'en') {
  const api = await mockApi(page, { theme: 'light', locale, memory_enabled: true, revision: 0 });
  const finance = child('finance', 'Demo Finance', { connected: true, used_today: 12 });
  const patches: Record<string, unknown>[] = [];
  const state = { conflict: false };
  api.handlers.set('GET /api/v1/admin/children', (route) =>
    ok(route, { children: [finance, child('smartdocs', 'Demo Docs')], shared_notes: 4 }),
  );
  api.handlers.set('PATCH /api/v1/admin/children/finance', (route) => {
    const { expected_revision, ...change } = route.request().postDataJSON() as Record<string, unknown>;
    patches.push({ expected_revision, ...change });
    if (state.conflict) return fail(route, 409, 'REVISION_CONFLICT');
    Object.assign(finance, change, { revision: finance.revision + 1 });
    return ok(route, finance);
  });
  await page.goto('/settings');
  const section = page.locator('[aria-labelledby="bots-heading"]');
  await expect(section.getByText('Demo Finance')).toBeVisible();
  return { api, section, patches, state };
}

test('the owner turns a bot on and changes its daily limit', async ({ page }) => {
  const { section, patches, state } = await bots(page);
  await expect(section.getByText('Off · Today 12 of 30')).toBeVisible();
  await expect(section.getByLabel(/Demo Docs/)).toBeDisabled();
  await section.getByLabel(/Demo Finance/).click();
  await expect(section.getByLabel(/Demo Finance/)).toBeChecked();
  await expect(section.getByText('On · Today 12 of 30')).toBeVisible();

  const limit = section.getByLabel('Questions a day');
  await limit.fill('500');
  await limit.press('Enter');
  await expect(section.getByText('Choose a number from 1 to 200.')).toBeVisible();
  await expect(limit).toHaveValue('30');
  await limit.fill('50');
  await limit.press('Enter');
  await expect(section.getByText('On · Today 12 of 50')).toBeVisible();
  expect(patches).toEqual([
    { enabled: true, expected_revision: 0 },
    { daily_limit: 50, expected_revision: 1 },
  ]);

  // A change that did not happen is not shown as done.
  state.conflict = true;
  await section.getByLabel(/Demo Finance/).click();
  await expect(section.getByRole('alert')).toBeVisible();
  await expect(section.getByLabel(/Demo Finance/)).toBeChecked();
});

test('a member sees neither the bots nor the note switch', async ({ page }) => {
  const api = await mockApi(page);
  api.handlers.set('GET /api/v1/me', (route) =>
    ok(route, { owner: true, role: 'member', display_name: 'Demo', photo_version: null }),
  );
  await page.goto('/settings');
  await expect(
    page.locator('[aria-labelledby="info-heading"], [aria-labelledby="backup-heading"]').first(),
  ).toBeVisible();
  await expect(page.locator('#bots-heading')).toHaveCount(0);
  expect(api.calls).not.toContain('GET /api/v1/admin/children');
});

for (const role of ['owner', 'member'])
  test(`a note is shown to the bots only by its owner's switch (${role})`, async ({ page }) => {
    const api = await mockApi(page, { theme: 'light', locale: 'en', memory_enabled: true, revision: 0 });
    const id = '00000000-0000-4000-8000-0000000000d1';
    const note = { id, title: 'Demo rules', body: 'text', shared: false, updated_at: 1 };
    const sent: unknown[] = [];
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: true, role, display_name: 'Demo', photo_version: null }),
    );
    api.handlers.set('GET /api/v1/memories', (route) =>
      ok(route, {
        profile: null,
        notes: [],
        enabled: true,
        usage: {
          chars: 0,
          count: 0,
          limits: { notes: 100, note_chars: 500, profile_chars: 1500, total_chars: 8000 },
        },
      }),
    );
    api.handlers.set('GET /api/v1/knowledge', (route) =>
      ok(route, {
        notes: [note],
        usage: { chars: 14, limits: { notes: 200, body_chars: 2000, total_chars: 200_000 } },
      }),
    );
    api.handlers.set(`PATCH /api/v1/knowledge/${id}`, (route) => {
      sent.push(route.request().postDataJSON());
      Object.assign(note, route.request().postDataJSON());
      return ok(route, { shared: note.shared });
    });
    await page.goto('/settings/memory');
    const section = page.getByRole('region', { name: 'Knowledge' });
    await section.getByText('Demo rules').click();
    await expect(section.getByRole('button', { name: 'Edit' })).toBeVisible();
    const toggle = section.getByLabel('Show to bots');
    if (role === 'member') return expect(toggle).toHaveCount(0);
    await expect(toggle).not.toBeChecked();
    await toggle.click();
    await expect(toggle).toBeChecked();
    await expect(section.locator('summary')).toContainText('Bots');
    expect(sent).toEqual([{ shared: true }]);

    expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
  });

test('fits a small phone in Bangla and passes the accessibility check', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 700 });
  const { section } = await bots(page, 'bn');
  await expect(section.getByText('বন্ধ · আজ ৩০টির ১২টি')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);

  expect((await new AxeBuilder({ page }).include('main').analyze()).violations).toEqual([]);
});
