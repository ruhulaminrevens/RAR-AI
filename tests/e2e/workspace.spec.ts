import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { MODELS, mockApi, ok } from './fixtures';

const chat = {
  id: '00000000-0000-4000-8000-0000000000c1',
  title: 'Inventory রিপোর্ট',
  revision: 1,
  created_at: 1,
  updated_at: 2,
};
async function workspace(page: Page, member = false) {
  const api = await mockApi(page, {
    theme: member ? 'dark' : 'light',
    locale: member ? 'en' : 'bn',
    memory_enabled: true,
    revision: 0,
  });
  if (member)
    api.handlers.set('GET /api/v1/me', (r) =>
      ok(r, { owner: false, role: 'member', display_name: 'Test member' }),
    );
  api.handlers.set('GET /api/v1/models', (r) => ok(r, MODELS));
  api.handlers.set('GET /api/v1/conversations', (r) => ok(r, { items: [chat], next_cursor: null }));
  api.handlers.set('GET /api/v1/conversations/' + chat.id, (r) =>
    ok(r, { conversation: chat, turns: [], next_cursor: null }),
  );
  await page.goto('/chat');
  await expect(page.locator('[data-composer-input]')).toBeVisible();
  await expect(page.locator('nav a[href="/chat/' + chat.id + '"]')).toHaveCount(1);
  return api;
}
async function checkA11y(page: Page) {
  const { violations } = await new AxeBuilder({ page })
    .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
    .analyze();
  expect(
    violations
      .filter((v) => v.impact === 'serious' || v.impact === 'critical')
      .map((v) => [v.id, v.nodes.map((n) => n.target)]),
  ).toEqual([]);
}

test('starter prompts insert editable drafts without sending or changing an existing draft', async ({
  page,
}) => {
  const api = await workspace(page);
  const input = page.locator('[data-composer-input]');
  const starters = page.getByRole('group', { name: 'শুরু করার উপায়' });
  await checkA11y(page);
  for (const [label, pattern] of [
    ['Excel ফর্মুলা', /Excel/],
    ['ডেটা বিশ্লেষণ', /প্রবণতা/],
    ['ইমেইল লিখুন', /প্রাপক/],
    ['সারাংশ তৈরি', /মূল বিষয়/],
  ] as const) {
    await starters.getByRole('button', { name: label }).click();
    await expect(input).toBeFocused();
    await expect(input).toHaveValue(pattern);
    await expect(starters).toBeHidden();
    await input.fill('');
  }
  await input.fill('keep my draft');
  await expect(starters).toBeHidden();
  await expect(input).toHaveValue('keep my draft');
  expect(api.calls.filter((call) => call.startsWith('POST'))).toEqual([]);
});

test('drawer quick find filters existing titles locally and opens the selected chat', async ({
  page,
  isMobile,
}) => {
  const api = await workspace(page);
  if (isMobile) await page.getByRole('button', { name: 'মেনু খুলুন' }).click();
  const open = page.getByRole('button', { name: 'দ্রুত খুঁজুন' });
  await open.click();
  const panel = page.getByRole('dialog');
  const input = panel.getByRole('combobox');
  await expect(input).toBeFocused();
  await expect(panel.getByRole('option', { name: 'Agent' })).toBeVisible();
  const before = [...api.calls];
  await input.fill('private example');
  await expect(panel.getByRole('status')).toBeVisible();
  await input.press('Enter');
  await expect(panel).toBeVisible();
  await input.fill('INVENTORY রি');
  await expect(panel.getByRole('option')).toHaveCount(1);
  expect(api.calls).toEqual(before);
  await input.press('Escape');
  await expect(open).toBeFocused();
  await open.click();
  await expect(input).toHaveValue('');
  await input.fill('রিপোর্ট');
  await input.press('Enter');
  await expect(page).toHaveURL('/chat/' + chat.id);
  await expect(panel).toHaveCount(0);
  if (isMobile) await expect(page.locator('#primary-nav')).toBeHidden();
  await expect(page.getByRole('group', { name: 'শুরু করার উপায়' })).toHaveCount(0);
});

test('member keyboard shortcuts respect permissions, restore focus and support arrow navigation', async ({
  page,
}) => {
  const api = await workspace(page, true);
  await page.getByRole('button', { name: 'Draft email' }).click();
  const composer = page.locator('[data-composer-input]');
  await expect(composer).toHaveValue(/recipient/);
  await composer.press('Control+k');
  const panel = page.getByRole('dialog');
  const input = panel.getByRole('combobox');
  await expect(input).toBeFocused();
  await expect(panel.getByRole('option', { name: /Agent|Devices/ })).toHaveCount(0);
  await checkA11y(page);
  await input.press('Escape');
  await expect(composer).toBeFocused();
  await expect(composer).toHaveValue(/recipient/);
  await composer.press('Meta+k');
  await input.press('ArrowUp');
  await expect(panel.getByRole('option', { selected: true })).toHaveText(chat.title);
  await input.press('ArrowDown');
  await input.press('ArrowDown');
  await expect(panel.getByRole('option', { selected: true })).toHaveText('Settings');
  await input.press('Enter');
  await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
  expect(api.calls.filter((call) => call.includes('/admin/'))).toEqual([]);
});

test('small screen keeps primary actions visible and public help has no private search', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await workspace(page);
  await expect(page.getByRole('button', { name: 'Excel ফর্মুলা' })).toBeInViewport();
  await expect(page.getByRole('button', { name: 'পাঠান', exact: true })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.goto('/help');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.keyboard.press('Control+k');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});
