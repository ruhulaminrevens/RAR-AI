import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { MODELS, mockApi, ok, turn } from './fixtures';

const CONV_ID = '00000000-0000-4000-8000-0000000000c1';
const TITLE = 'এই মাসের COGS হিসাব';
const ANSWER = [
  'Periodic পদ্ধতিতে Cost of Goods Sold হবে:',
  '',
  '```',
  'COGS = Opening stock + Purchase − Closing stock',
  '     = ১২,৪৫,০০০ + ৮,৩০,৫০০ − ১০,১২,৩০০ = ১০,৬৩,২০০ টাকা',
  '```',
  '',
  '- Freight inward purchase-এ যোগ হয়েছে কিনা',
  '- Purchase return বাদ দেওয়া হয়েছে কিনা',
].join('\n');

/** Synthetic owner with one conversation of two turns (fixture text only). */
async function populated(page: Page, theme: 'light' | 'dark') {
  const api = await mockApi(page, { theme, locale: 'bn', memory_enabled: true, revision: 0 });
  const summary = { id: CONV_ID, title: TITLE, revision: 2, created_at: 1, updated_at: 2 };
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) =>
    ok(route, {
      items: [summary, { ...summary, id: CONV_ID.replace('c1', 'c2'), title: 'Tally voucher export সমস্যা' }],
      next_cursor: null,
    }),
  );
  api.handlers.set(`GET /api/v1/conversations/${CONV_ID}`, (route) =>
    ok(route, {
      conversation: summary,
      turns: [
        turn({
          input_text:
            'এই মাসের COGS কীভাবে হিসাব করব? Opening stock ১২,৪৫,০০০ টাকা, purchase ৮,৩০,৫০০ টাকা, closing stock ১০,১২,৩০০ টাকা।',
          output_text: ANSWER,
          actual_model: 'nvidia/nemotron-3-ultra:free',
        }),
        turn({
          id: '00000000-0000-4000-8000-0000000000a2',
          input_text: 'Freight inward ৪৫,০০০ টাকা যোগ করলে?',
          output_text: 'তাহলে COGS হবে **১১,০৮,২০০ টাকা**।',
        }),
      ],
      next_cursor: null,
    }),
  );
}

async function noHorizontalOverflow(page: Page) {
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
  );
  expect(overflow).toBeLessThanOrEqual(0);
}

test.describe('redesign accessibility and responsive Bengali rendering (T22)', () => {
  for (const theme of ['light', 'dark'] as const) {
    test(`chat, history and settings have no serious axe violations (${theme})`, async ({ page }, info) => {
      // System scheme matches the saved theme, so no colour transition runs while axe samples.
      await page.emulateMedia({ colorScheme: theme });
      await populated(page, theme);
      for (const path of [`/chat/${CONV_ID}`, '/chat', '/history', '/settings']) {
        await page.goto(path);
        await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        const results = await new AxeBuilder({ page })
          .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
          .analyze();
        const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
        expect(serious.map((v) => `${theme} ${path}: ${v.id}`)).toEqual([]);
        await noHorizontalOverflow(page);
      }
      await page.goto(`/chat/${CONV_ID}`);
      await expect(page.getByText('১১,০৮,২০০ টাকা')).toBeVisible();
      await page.screenshot({ path: info.outputPath(`chat-${theme}.png`), fullPage: true });
    });
  }

  test('owner message is right-aligned, answer is a grey bubble on the left, composer is one docked line', async ({
    page,
  }, info) => {
    await populated(page, 'light');
    await page.goto(`/chat/${CONV_ID}`);
    const user = page.locator('article').filter({ hasText: 'Freight inward ৪৫' }).first();
    const answer = page.locator('article').filter({ hasText: 'সহকারী' }).last();
    const thread = page.getByRole('list', { name: 'বার্তাসমূহ' });
    const [u, a, th] = await Promise.all([user.boundingBox(), answer.boundingBox(), thread.boundingBox()]);
    expect(u && th && Math.abs(u.x + u.width - (th.x + th.width))).toBeLessThanOrEqual(1);
    expect(a && th && Math.abs(a.x - th.x)).toBeLessThanOrEqual(1);
    // T144: both sides are bubbles in different colours, and amounts are bold.
    const colour = (el: Element) => getComputedStyle(el).backgroundColor;
    const bubble = answer.locator('div:has(> [data-answer])');
    expect(await bubble.evaluate(colour)).toBe('rgb(236, 238, 242)');
    expect(await user.evaluate(colour)).toBe('rgb(229, 234, 255)');
    await expect(user.locator('strong')).toHaveText('৪৫,০০০ টাকা');
    // The empty text box is one line high, with "+" and the action button beside it.
    const form = await page
      .locator('form')
      .filter({ has: page.getByRole('textbox', { name: 'বার্তা' }) })
      .boundingBox();
    // T146: plus the 44px model line under it.
    expect(form?.height ?? 999).toBeLessThanOrEqual(64 + 44);
    const composer = page.getByRole('textbox', { name: 'বার্তা' });
    const box = await composer.boundingBox();
    // T149: with a mouse the chat box is larger than other controls; on touch it stays 36px.
    expect(Math.round(box?.height ?? 0)).toBe(info.project.name === 'mobile' ? 36 : 40);
    const model = await page.getByRole('combobox', { name: 'Model', exact: true }).boundingBox();
    expect(box && model && model.y).toBeGreaterThanOrEqual(box ? box.y + box.height : 0);
    const viewport = page.viewportSize();
    expect(box && viewport && box.y + box.height).toBeLessThanOrEqual(viewport?.height ?? 0);
    await expect(page.getByRole('button', { name: 'কথা বলে লিখুন' })).toBeVisible();
    await expect(page.getByText('Free', { exact: true })).toBeVisible();
    if (info.project.name === 'desktop') {
      await expect(page.getByRole('navigation').getByRole('link', { name: TITLE })).toHaveAttribute(
        'aria-current',
        'page',
      );
    }
  });

  test('controls are 28px with a mouse and 36px on touch, where text boxes stay 16px (T147, T148)', async ({
    page,
  }, info) => {
    await populated(page, 'light');
    await page.goto('/settings');
    const touch = info.project.name === 'mobile';
    const theme = page.getByRole('combobox', { name: 'থিম' });
    const logout = page.getByRole('main').getByRole('button', { name: 'লগ আউট' });
    for (const control of [theme, logout])
      expect(Math.round((await control.boundingBox())?.height ?? 0)).toBe(touch ? 36 : 28);
    expect(await theme.evaluate((el) => getComputedStyle(el).fontSize)).toBe(touch ? '16px' : '13px');
  });

  test('320px reflow and 200% zoom keep content without horizontal scroll', async ({ page }, info) => {
    test.skip(info.project.name !== 'mobile', 'viewport-specific check');
    await populated(page, 'light');
    for (const size of [
      { width: 320, height: 640 },
      { width: 768, height: 1024 },
      { width: 720, height: 450 }, // 1440x900 at 200% zoom
    ]) {
      await page.setViewportSize(size);
      await page.goto(`/chat/${CONV_ID}`);
      await expect(page.getByText('১১,০৮,২০০ টাকা')).toBeVisible();
      await noHorizontalOverflow(page);
      await page.screenshot({
        path: info.outputPath(`chat-${size.width}x${size.height}.png`),
        fullPage: true,
      });
    }
  });

  test('chat title overflow menu offers Rename and Delete from the keyboard', async ({ page }) => {
    await populated(page, 'light');
    await page.goto(`/chat/${CONV_ID}`);
    const more = page.getByRole('main').getByRole('button', { name: `“${TITLE}”-এর আরও অপশন` });
    await more.focus();
    await page.keyboard.press('Enter');
    await expect(more).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('button', { name: 'নাম বদলান' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'মুছুন' })).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(more).toHaveAttribute('aria-expanded', 'false');
  });
});
