import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, mockApi, ok } from './fixtures';

test.describe('app shell, routing and auth lifecycle (T16)', () => {
  test('owner bootstrap applies saved theme and language, marks the active route', async ({ page }) => {
    await mockApi(page, { theme: 'dark', locale: 'en', memory_enabled: true, revision: 3 });
    await page.goto('/chat');
    await expect(page.getByRole('heading', { level: 1, name: 'What can I help with?' })).toBeVisible();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('#primary-nav a[href="/chat"]')).toHaveText('New chat');
    await page.goto('/history');
    await expect(page.locator('#primary-nav a[aria-current="page"]')).toHaveText('History');
  });

  test('deep links render the SPA shell for navigation paths', async ({ page }) => {
    await mockApi(page);
    await page.goto('/chat/00000000-0000-4000-8000-000000000001');
    await expect(
      page.getByRole('heading', { level: 1, name: 'আজ কী নিয়ে সাহায্য করতে পারি?' }),
    ).toBeVisible();
    await page.goto('/history');
    await expect(page.getByRole('heading', { level: 1, name: 'ইতিহাস' })).toBeVisible();
  });

  test('landing sends a signed-in owner to /chat', async ({ page }) => {
    await mockApi(page);
    await page.goto('/');
    await expect(page).toHaveURL(/\/chat$/);
  });

  for (const [name, respond] of [
    ['401 JSON', (route: Route) => fail(route, 401, 'AUTH_REQUIRED')],
    [
      'Access redirect to the identity provider',
      (route: Route) =>
        route.fulfill({
          status: 302,
          headers: { location: 'https://team.cloudflareaccess.com/cdn-cgi/access/login' },
        }),
    ],
    [
      'HTML login page instead of JSON',
      (route: Route) =>
        route.fulfill({
          status: 200,
          contentType: 'text/html',
          body: '<h1 id="gateway-marker">Gateway login</h1>',
        }),
    ],
  ] as const) {
    test(`session expiry (${name}) shows a non-dismissable sign-in alert and no HTML fallback`, async ({
      page,
    }) => {
      const api = await mockApi(page);
      api.handlers.set('GET /api/v1/me', respond);
      await page.goto('/chat');
      const alert = page.getByRole('alert');
      await expect(alert).toContainText('session শেষ হয়েছে');
      await expect(alert.getByRole('button', { name: 'Sign in' })).toBeVisible();
      await expect(alert.getByRole('button', { name: 'বন্ধ করুন' })).toHaveCount(0);
      await expect(page.locator('#gateway-marker')).toHaveCount(0);
      expect(api.calls).not.toContain('GET /api/v1/settings');
    });
  }

  test('403 goes to access-denied and stops calling the API', async ({ page }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/me', (route) => fail(route, 403, 'FORBIDDEN'));
    await page.goto('/settings');
    await expect(page).toHaveURL(/\/access-denied$/);
    await expect(page.getByRole('heading', { level: 1, name: 'প্রবেশাধিকার নেই' })).toBeVisible();
    expect(api.calls).toEqual(['GET /api/v1/me']);
  });

  test('public help and access-denied pages make no API calls', async ({ page }) => {
    const api = await mockApi(page);
    await page.goto('/help');
    await expect(page.getByRole('heading', { level: 1, name: 'সহায়তা' })).toBeVisible();
    await expect(page.getByText('সংযোগ: অনলাইন')).toBeVisible();
    await page.goto('/access-denied');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    expect(api.calls).toEqual([]);
  });

  test('network failure offers Retry and recovers', async ({ page }) => {
    const api = await mockApi(page);
    let down = true;
    api.handlers.set('GET /api/v1/me', async (route) => {
      if (down) return route.abort('failed');
      return route.fulfill({ status: 200, contentType: 'application/json', body: '{"data":{"owner":true}}' });
    });
    await page.goto('/chat');
    await expect(page.getByRole('alert')).toContainText('Server-এ পৌঁছানো যায়নি');
    down = false;
    await page.getByRole('button', { name: 'আবার চেষ্টা' }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: 'আজ কী নিয়ে সাহায্য করতে পারি?' }),
    ).toBeVisible();
  });

  test('logout leaves through the fixed Access path and keeps nothing in browser storage', async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'সেটিংস' })).toBeVisible();
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
    await page.getByRole('button', { name: 'লগ আউট' }).click();
    await expect(page).toHaveURL(/\/cdn-cgi\/access\/logout$/);
    await expect(page.getByRole('heading', { name: 'Logged out' })).toBeVisible();
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  });

  test('unknown paths show a not-found page with a way home', async ({ page }) => {
    await mockApi(page);
    await page.goto('/no/such/page');
    await expect(page.getByRole('heading', { level: 1, name: 'পেজটি পাওয়া যায়নি' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'হোমে যান' })).toHaveAttribute('href', '/');
  });

  test('skip link is the first focus stop and targets the main landmark', async ({ page }) => {
    await mockApi(page);
    await page.goto('/chat');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(page.getByRole('link', { name: 'মূল অংশে যান' })).toBeFocused();
    await expect(page.locator('main#content')).toHaveCount(1);
  });

  test('has no serious accessibility violations on chat and help', async ({ page }) => {
    await mockApi(page);
    for (const path of ['/chat', '/help']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => `${path}: ${v.id}`)).toEqual([]);
    }
  });
});

test.describe('mobile navigation (T16)', () => {
  test('drawer toggles with state, closes on Escape and returns focus, no horizontal overflow', async ({
    page,
  }, info) => {
    test.skip(info.project.name !== 'mobile', 'mobile only');
    await mockApi(page);
    await page.goto('/chat');
    const toggle = page.getByRole('button', { name: 'মেনু খুলুন' });
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    const history = page.locator('#primary-nav').getByRole('link', { name: 'ইতিহাস' });
    await expect(history).toBeHidden();
    await toggle.click();
    const close = page.getByRole('button', { name: 'মেনু বন্ধ করুন' });
    await expect(close).toHaveAttribute('aria-expanded', 'true');
    await expect(history).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(history).toBeHidden();
    await expect(page.getByRole('button', { name: 'মেনু খুলুন' })).toBeFocused();
    // Settings now lives in the account menu at the bottom of the drawer (T22b).
    await page.getByRole('button', { name: 'মেনু খুলুন' }).click();
    await page.getByRole('button', { name: 'অ্যাকাউন্ট মেনু: Owner, Owner' }).click();
    await page.getByRole('link', { name: 'সেটিংস' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'সেটিংস' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'সেটিংস' })).toBeHidden();
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });
});

test.describe('sidebar account menu (T22b)', () => {
  async function openSidebar(page: Page, mobile: boolean) {
    if (mobile) await page.getByRole('button', { name: 'মেনু খুলুন' }).click();
  }

  test('History sits under New chat; Settings, Help and Log out live in the account menu', async ({
    page,
  }, info) => {
    const mobile = info.project.name === 'mobile';
    await mockApi(page);
    await page.goto('/chat');
    await openSidebar(page, mobile);
    const nav = page.locator('#primary-nav');
    await expect(nav.getByRole('button', { name: 'অ্যাকাউন্ট মেনু: Owner, Owner' })).toBeVisible();
    // Order: New chat, History, then recent conversations, then the account row.
    const rows = await nav
      .locator('a, button')
      .evaluateAll((els) => els.map((e) => (e.getAttribute('aria-label') ?? e.textContent ?? '').trim()));
    expect(rows.indexOf('নতুন চ্যাট')).toBeGreaterThanOrEqual(0);
    expect(rows.indexOf('নতুন চ্যাট')).toBeLessThan(rows.indexOf('ইতিহাস'));
    expect(rows.at(-1)).toBe('অ্যাকাউন্ট মেনু: Owner, Owner');
    await expect(nav.getByRole('link', { name: 'সেটিংস' })).toHaveCount(0);
    await expect(nav.getByRole('link', { name: 'সহায়তা' })).toHaveCount(0);

    const account = nav.getByRole('button', { name: 'অ্যাকাউন্ট মেনু: Owner, Owner' });
    await expect(account).toHaveAttribute('aria-expanded', 'false');
    await expect(account).toContainText('Owner');
    await account.click();
    await expect(account).toHaveAttribute('aria-expanded', 'true');
    await expect(nav.getByRole('link', { name: 'সেটিংস' })).toBeVisible();
    await expect(nav.getByRole('link', { name: 'সহায়তা' })).toBeVisible();
    await expect(nav.getByRole('button', { name: 'লগ আউট' })).toBeVisible();
    const axe = await new AxeBuilder({ page })
      .include('#primary-nav')
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(axe.violations).toEqual([]);

    // Keyboard: Tab moves from the row into the menu; Escape closes it and returns focus to
    // the row (the drawer stays open).
    await page.keyboard.press('Tab');
    await expect(nav.getByRole('link', { name: 'সেটিংস' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(nav.getByRole('link', { name: 'সেটিংস' })).toHaveCount(0);
    await expect(account).toBeFocused();
    if (mobile) await expect(page.getByRole('button', { name: 'মেনু বন্ধ করুন' })).toBeVisible();

    // A click outside closes it too.
    await account.click();
    await expect(nav.getByRole('link', { name: 'সহায়তা' })).toBeVisible();
    await nav.locator('#recent-heading').click();
    await expect(nav.getByRole('link', { name: 'সহায়তা' })).toHaveCount(0);

    // Help navigates and closes the menu.
    await account.click();
    await nav.getByRole('link', { name: 'সহায়তা' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'সহায়তা' })).toBeVisible();
    await expect(page.locator('#account-menu')).toHaveCount(0);
  });

  test('a menu opened while the app is still loading stays open', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'the drawer exists on small screens');
    const api = await mockApi(page);
    let finish = () => {};
    const loading = new Promise<void>((resolve) => (finish = resolve));
    api.handlers.set('GET /api/v1/me', async (route) => {
      await loading;
      await ok(route, { owner: true, role: 'owner', display_name: 'Owner', photo_version: null });
    });
    await page.goto('/chat');
    await openSidebar(page, true);
    await expect(page.getByRole('button', { name: 'মেনু বন্ধ করুন' })).toBeVisible();
    finish();
    await expect(page.getByRole('button', { name: 'অ্যাকাউন্ট মেনু: Owner, Owner' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'মেনু বন্ধ করুন' })).toBeVisible();
  });

  test('Log out in the account menu leaves through the fixed Access path', async ({ page }, info) => {
    await mockApi(page);
    await page.goto('/chat');
    await openSidebar(page, info.project.name === 'mobile');
    await page.getByRole('button', { name: 'অ্যাকাউন্ট মেনু: Owner, Owner' }).click();
    await page.getByRole('button', { name: 'লগ আউট' }).click();
    await expect(page).toHaveURL(/\/cdn-cgi\/access\/logout$/);
    expect(await page.evaluate(() => localStorage.length + sessionStorage.length)).toBe(0);
  });

  test('a member sees their own name and the Member role; long names do not overflow', async ({
    page,
  }, info) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিমা খাতুন '.repeat(6).trim() }),
    );
    await page.goto('/chat');
    await openSidebar(page, info.project.name === 'mobile');
    const account = page.locator('#primary-nav').getByRole('button', { name: /^অ্যাকাউন্ট মেনু: রহিমা/ });
    await expect(account).toContainText('সদস্য');
    await expect(account.locator('span[aria-hidden="true"]')).toHaveText('র');
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    // Members never get the owner-only Agent or Computers rows.
    await expect(page.locator('#primary-nav').getByRole('link', { name: 'Agent' })).toHaveCount(0);
  });
});
