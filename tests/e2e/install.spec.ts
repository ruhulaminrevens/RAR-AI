import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { mockApi } from './fixtures';

/** R07 / F06: InstallHelp on /help. The browser prompt is simulated; real installs are manual checks. */

async function firePrompt(page: Page, outcome: 'accepted' | 'dismissed') {
  await page.evaluate((choice) => {
    const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
      prompt: () => Promise<void>;
      userChoice: Promise<{ outcome: string }>;
    };
    (window as unknown as { promptCalls: number }).promptCalls = 0;
    event.prompt = async () => {
      (window as unknown as { promptCalls: number }).promptCalls += 1;
    };
    event.userChoice = Promise.resolve({ outcome: choice });
    window.dispatchEvent(event);
  }, outcome);
}

test.describe('install the web app on phone, laptop and desktop (T139)', () => {
  test('shows steps for every platform, this device first, and no button without a browser prompt', async ({
    page,
  }, info) => {
    await mockApi(page);
    await page.goto('/help');
    await expect(page.getByRole('heading', { level: 2, name: 'App install করুন' })).toBeVisible();
    const headings = page.locator('section[aria-labelledby="install-heading"] h3');
    await expect(headings).toHaveCount(3);
    await expect(headings.first()).toContainText(info.project.name === 'mobile' ? 'Android' : 'Windows');
    await expect(headings.first()).toContainText('এই device');
    await expect(page.getByText('iPhone বা iPad (Safari)')).toBeVisible();
    await expect(page.getByRole('button', { name: 'App install করুন' })).toHaveCount(0);
  });

  test('the Install button opens the browser prompt once and disappears after acceptance', async ({
    page,
  }) => {
    await mockApi(page);
    await page.goto('/help');
    await firePrompt(page, 'accepted');
    const button = page.getByRole('button', { name: 'App install করুন' });
    await expect(button).toBeVisible();
    await button.click();
    await expect(button).toHaveCount(0);
    expect(await page.evaluate(() => (window as unknown as { promptCalls: number }).promptCalls)).toBe(1);
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(page.getByText('এই device-এ RAR-AI app হিসেবে install করা আছে এবং খোলা আছে।')).toBeVisible();
  });

  test('a dismissed prompt keeps the manual steps and says how to install later', async ({ page }) => {
    await mockApi(page);
    await page.goto('/help');
    await firePrompt(page, 'dismissed');
    await page.getByRole('button', { name: 'App install করুন' }).click();
    await expect(
      page.getByText('Install হয়নি। নিচের ধাপগুলো দিয়ে যেকোনো সময় install করতে পারবেন।'),
    ).toBeVisible();
    await expect(page.getByRole('button', { name: 'App install করুন' })).toHaveCount(0);
    await expect(page.locator('section[aria-labelledby="install-heading"] h3')).toHaveCount(3);
  });

  test('inside the installed app it says so instead of offering to install', async ({ page }) => {
    await page.addInitScript(() => {
      const real = window.matchMedia.bind(window);
      window.matchMedia = (q: string) =>
        q === '(display-mode: standalone)' ? ({ ...real(q), matches: true } as MediaQueryList) : real(q);
    });
    await mockApi(page);
    await page.goto('/help');
    await firePrompt(page, 'accepted');
    await expect(page.getByText('এই device-এ RAR-AI app হিসেবে install করা আছে এবং খোলা আছে।')).toBeVisible();
    await expect(page.getByRole('button', { name: 'App install করুন' })).toHaveCount(0);
  });

  test('an iPhone sees the Safari steps first', async ({ browser }) => {
    const context = await browser.newContext({
      userAgent:
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
      viewport: { width: 360, height: 780 },
    });
    const page = await context.newPage();
    await mockApi(page);
    await page.goto('/help');
    const first = page.locator('section[aria-labelledby="install-heading"] h3').first();
    await expect(first).toContainText('iPhone বা iPad');
    await expect(first).toContainText('এই device');
    await context.close();
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`no serious axe violations and no sideways scroll at 360 px (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 360, height: 780 });
      await mockApi(page);
      await page.goto('/help');
      await firePrompt(page, 'accepted');
      await expect(page.getByRole('button', { name: 'App install করুন' })).toBeVisible();
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
  }
});
