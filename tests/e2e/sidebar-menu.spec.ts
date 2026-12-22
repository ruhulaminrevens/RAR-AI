import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { FakeServer } from './fakeServer';

/**
 * T125 — sidebar conversation actions (owner approval 2026-11-11): tap opens the chat as before;
 * press-and-hold (touch), right-click (desktop) and the ⋯ button open RAR-AI's own panel with
 * Rename and Delete; keyboard paths; the open chat follows a rename and leaves on delete;
 * revision conflicts keep the existing dialog behaviour. Desktop 1440 px and mobile 360 px.
 */

let server: FakeServer;

async function sidebar(page: Page) {
  // Below 768 px the sidebar is a drawer behind the menu button.
  const toggle = page.getByRole('button', { name: 'মেনু খুলুন' });
  if (await toggle.isVisible()) await toggle.click();
  return page.locator('#primary-nav');
}

const row = (nav: ReturnType<Page['locator']>, title: string) =>
  nav.getByRole('listitem').filter({ has: nav.page().getByRole('link', { name: title, exact: true }) });

test.describe('sidebar conversation actions (T125)', () => {
  test.beforeEach(async ({ context }) => {
    server = new FakeServer();
    await server.install(context);
    server.add('পুরনো বাজেট');
    server.add('বিক্রয় রিপোর্ট');
  });

  test('a tap still opens the chat', async ({ page }) => {
    await page.goto('/chat');
    const nav = await sidebar(page);
    await nav.getByRole('link', { name: 'পুরনো বাজেট', exact: true }).click();
    await expect(page).toHaveURL(/\/chat\/00000000-0000-4000-8000-000000000001$/);
    await expect(page.getByRole('heading', { level: 1, name: 'পুরনো বাজেট' })).toBeVisible();
  });

  test('the ⋯ button opens Rename and Delete; Escape closes and returns focus', async ({ page }) => {
    await page.goto('/chat');
    const nav = await sidebar(page);
    const more = nav.getByRole('button', { name: '“বিক্রয় রিপোর্ট”-এর আরও অপশন' });
    await more.focus();
    await more.press('Enter');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    const panel = page.locator('#recent-menu-00000000-0000-4000-8000-000000000002');
    await expect(panel.getByRole('button', { name: 'নাম বদলান' })).toBeFocused();
    await expect(panel.getByRole('button', { name: 'মুছুন' })).toBeVisible();
    // No Pin / Archive / Move until their backend is approved.
    await expect(panel.getByRole('button')).toHaveCount(2);
    await page.keyboard.press('ArrowDown');
    await expect(panel.getByRole('button', { name: 'মুছুন' })).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(panel.getByRole('button', { name: 'নাম বদলান' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(panel).toHaveCount(0);
    await expect(more).toBeFocused();
    await expect(page).toHaveURL(/\/chat$/);
  });

  test('right-click opens RAR-AI’s panel instead of the browser menu', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'right-click is a desktop gesture');
    await page.goto('/chat');
    const nav = await sidebar(page);
    const link = nav.getByRole('link', { name: 'পুরনো বাজেট', exact: true });
    const notPrevented = await link.evaluate((el) =>
      el.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 })),
    );
    expect(notPrevented).toBe(false); // the browser's own menu is suppressed
    await expect(page.locator('#recent-menu-00000000-0000-4000-8000-000000000001')).toBeVisible();
    await link.click({ button: 'right' });
    await expect(page).toHaveURL(/\/chat$/); // the chat did not open
  });

  test('press-and-hold opens the panel and does not open the chat', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'touch gesture');
    await page.goto('/chat');
    const nav = await sidebar(page);
    const link = nav.getByRole('link', { name: 'পুরনো বাজেট', exact: true });
    const box = await link.boundingBox();
    expect(box).not.toBeNull();
    const at = { clientX: (box?.x ?? 0) + 20, clientY: (box?.y ?? 0) + 10 };
    await link.dispatchEvent('pointerdown', { pointerType: 'touch', isPrimary: true, ...at });
    await page.waitForTimeout(650);
    await link.dispatchEvent('pointerup', { pointerType: 'touch', isPrimary: true, ...at });
    await link.dispatchEvent('click', at);
    await expect(page.locator('#recent-menu-00000000-0000-4000-8000-000000000001')).toBeVisible();
    await expect(page).toHaveURL(/\/chat$/);
    // A short tap after that opens the chat normally.
    await page.keyboard.press('Escape');
    await link.click();
    await expect(page).toHaveURL(/000000000001$/);
  });

  test('a finger that moves (a scroll) does not open the panel', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'touch gesture');
    await page.goto('/chat');
    const nav = await sidebar(page);
    const link = nav.getByRole('link', { name: 'পুরনো বাজেট', exact: true });
    await link.dispatchEvent('pointerdown', { pointerType: 'touch', clientX: 50, clientY: 50 });
    await link.dispatchEvent('pointermove', { pointerType: 'touch', clientX: 50, clientY: 90 });
    await page.waitForTimeout(650);
    await expect(page.locator('#recent-menu-00000000-0000-4000-8000-000000000001')).toHaveCount(0);
  });

  test('rename from the sidebar updates the list and the open chat title', async ({ page }) => {
    await page.goto('/chat/00000000-0000-4000-8000-000000000001');
    await expect(page.getByRole('heading', { level: 1, name: 'পুরনো বাজেট' })).toBeVisible();
    const nav = await sidebar(page);
    await nav.getByRole('button', { name: '“পুরনো বাজেট”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'নাম বদলান' }).click();
    const dialog = page.getByRole('dialog', { name: 'কথোপকথনের নাম বদলান' });
    // Wait until the dialog has filled in the current title, or fill() can race with it.
    await expect(dialog.getByLabel('শিরোনাম')).toHaveValue('পুরনো বাজেট');
    await dialog.getByLabel('শিরোনাম').fill('নতুন বাজেট ২০২৬');
    await dialog.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(dialog).toHaveCount(0);
    expect(server.conversations.get('00000000-0000-4000-8000-000000000001')?.title).toBe('নতুন বাজেট ২০২৬');
    await expect(page.getByRole('heading', { level: 1, name: 'নতুন বাজেট ২০২৬' })).toBeVisible();
    const nav2 = await sidebar(page);
    await expect(nav2.getByRole('link', { name: 'নতুন বাজেট ২০২৬', exact: true })).toBeVisible();
  });

  test('delete asks first (Cancel focused); deleting the open chat leaves it', async ({ page }) => {
    await page.goto('/chat/00000000-0000-4000-8000-000000000002');
    await expect(page.getByRole('heading', { level: 1, name: 'বিক্রয় রিপোর্ট' })).toBeVisible();
    let nav = await sidebar(page);
    await nav.getByRole('button', { name: '“বিক্রয় রিপোর্ট”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'মুছুন' }).click();
    const dialog = page.getByRole('dialog', { name: 'কথোপকথন মুছবেন?' });
    await expect(dialog.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await dialog.getByRole('button', { name: 'বাতিল' }).click();
    expect(server.conversations.size).toBe(2);
    nav = await sidebar(page);
    await nav.getByRole('button', { name: '“বিক্রয় রিপোর্ট”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'মুছুন' }).click();
    await page
      .getByRole('dialog', { name: 'কথোপকথন মুছবেন?' })
      .getByRole('button', { name: 'মুছুন' })
      .click();
    await expect(page).toHaveURL(/\/chat$/);
    expect(server.conversations.has('00000000-0000-4000-8000-000000000002')).toBe(false);
    nav = await sidebar(page);
    await expect(row(nav, 'বিক্রয় রিপোর্ট')).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'পুরনো বাজেট', exact: true })).toBeVisible();
  });

  test('a rename that lost a race keeps the typed title and offers Reload', async ({ page }) => {
    await page.goto('/chat');
    const nav = await sidebar(page);
    await nav.getByRole('button', { name: '“পুরনো বাজেট”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'নাম বদলান' }).click();
    // Another device renames it first.
    const c = server.conversations.get('00000000-0000-4000-8000-000000000001');
    if (c) c.revision += 1;
    const dialog = page.getByRole('dialog', { name: 'কথোপকথনের নাম বদলান' });
    await expect(dialog.getByLabel('শিরোনাম')).toHaveValue('পুরনো বাজেট');
    await dialog.getByLabel('শিরোনাম').fill('আমার নাম');
    await dialog.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(dialog.getByRole('button', { name: /আবার লোড/ })).toBeVisible();
    await expect(dialog.getByLabel('শিরোনাম')).toHaveValue('আমার নাম');
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`the open panel has no serious axe violations and no overflow (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto('/chat');
      const nav = await sidebar(page);
      await nav.getByRole('button', { name: '“পুরনো বাজেট”-এর আরও অপশন' }).click();
      await expect(page.getByRole('button', { name: 'নাম বদলান' })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => v.id)).toEqual([]);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      expect(overflow).toBeLessThanOrEqual(0);
    });
  }
});

test('the panel of the last row opens upward when there is no room below (T125)', async ({
  context,
  page,
}) => {
  const s = new FakeServer();
  await s.install(context);
  for (let i = 1; i <= 12; i += 1) s.add(`কথোপকথন ${i}`);
  await page.setViewportSize({ width: 1024, height: 560 });
  await page.goto('/chat');
  const nav = page.locator('#primary-nav');
  const more = nav.getByRole('button', { name: '“কথোপকথন 1”-এর আরও অপশন' });
  await more.scrollIntoViewIfNeeded();
  const b = await more.boundingBox();
  // Make sure this row really sits near the bottom: the panel (~100 px) cannot fit below it.
  expect(560 - ((b?.y ?? 0) + (b?.height ?? 0))).toBeLessThan(110);
  await more.click();
  const panel = page.locator('#recent-menu-00000000-0000-4000-8000-000000000001');
  const p = await panel.boundingBox();
  expect(p).not.toBeNull();
  expect((p?.y ?? 0) + (p?.height ?? 0)).toBeLessThanOrEqual(b?.y ?? 0); // above the button
});

for (const size of [
  { width: 360, height: 780 },
  { width: 1440, height: 700 },
]) {
  test(`a long recent list never runs under the account row (${size.width}×${size.height})`, async ({
    context,
    page,
  }) => {
    // Owner report 2026-11-11 (Android): with ⋯ on every row the list grew taller than the
    // drawer, shrank to nothing and painted over the "Owner" row.
    const s = new FakeServer();
    await s.install(context);
    for (let i = 1; i <= 12; i += 1) s.add(`T26 file test: এই তিনটি ফাইল ${i}`);
    await page.setViewportSize(size);
    await page.goto('/chat');
    const toggle = page.getByRole('button', { name: 'মেনু খুলুন' });
    if (await toggle.isVisible()) await toggle.click();
    const nav = page.locator('#primary-nav');
    const account = nav.getByRole('button', { name: /Owner/ });
    await account.scrollIntoViewIfNeeded();
    const acc = await account.boundingBox();
    const rows = nav.getByRole('listitem').filter({ has: page.getByRole('link', { name: /T26 file test/ }) });
    await expect(rows).toHaveCount(12);
    // Rows scroll in their own area, which clips them; that area must end above the account row.
    const area = await nav.getByRole('region', { name: 'সাম্প্রতিক' }).locator('..').boundingBox();
    expect((area?.y ?? 0) + (area?.height ?? Infinity)).toBeLessThanOrEqual(acc?.y ?? 0);
    for (let i = 0; i < 12; i += 1) {
      await rows.nth(i).scrollIntoViewIfNeeded();
      const r = await rows.nth(i).boundingBox();
      const overlaps = r && acc && r.y < acc.y + acc.height && r.y + r.height > acc.y;
      expect(overlaps, `row ${i + 1} overlaps the account row`).toBeFalsy();
    }
    // What is painted on the account row is the account row itself.
    const hit = await page.evaluate(
      ([x, y]) =>
        document
          .elementFromPoint(x as number, y as number)
          ?.closest('button')
          ?.getAttribute('aria-label') ?? '',
      [(acc?.x ?? 0) + 20, (acc?.y ?? 0) + (acc?.height ?? 0) / 2],
    );
    expect(hit).toMatch(/Owner/);
    // Every row can still be reached by scrolling, and the account row never moves (owner report
    // 2026-12-22: it scrolled away with the list).
    const newChat = nav.getByRole('link', { name: 'নতুন চ্যাট' });
    for (const target of [rows.nth(11), newChat]) {
      await target.scrollIntoViewIfNeeded();
      await expect(target).toBeInViewport({ ratio: 1 });
      expect(await account.boundingBox()).toEqual(acc);
      await expect(account).toBeInViewport({ ratio: 1 });
    }
    await rows.nth(11).scrollIntoViewIfNeeded();
    // The last row's menu opens inside the visible list, not behind the account row.
    await rows
      .nth(11)
      .getByRole('button', { name: /আরও অপশন/ })
      .click();
    await expect(nav.getByRole('button', { name: 'মুছুন' })).toBeInViewport({ ratio: 1 });
  });
}
