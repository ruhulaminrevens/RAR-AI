import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { MODELS, mockApi, ok, sse, turn } from './fixtures';

/**
 * T127 — smart chat scrolling (owner approval 2026-11-11). Opening a long chat shows the latest;
 * sending always shows the waiting line and answer above the docked composer (T26 finding);
 * while the person reads older messages nothing moves and a "latest message" button appears;
 * returning to a chat restores the reading position unless something new arrived; the keyboard
 * (T126) keeps the latest in view. Desktop 1440 px and mobile 360 px; 320 px for the button.
 */

const A = '00000000-0000-4000-8000-0000000000a0';
const B = '00000000-0000-4000-8000-0000000000b0';
const composer = (page: Page) => page.getByRole('textbox', { name: 'বার্তা' });
const latest = (page: Page) => page.getByRole('button', { name: 'সর্বশেষ বার্তায় যান' });

function turns(conv: string, n: number) {
  return Array.from({ length: n }, (_, i) =>
    turn({
      id: `${conv.slice(0, 24)}${String(i + 1).padStart(12, '0')}`,
      conversation_id: conv,
      input_text: `প্রশ্ন ${i + 1}`,
      output_text: `উত্তর ${i + 1}: ${'হিসাবের বিস্তারিত ব্যাখ্যা। '.repeat(8)}`,
      created_at: i + 1,
    }),
  );
}

async function setup(page: Page, opts: { turnDelayMs?: number } = {}) {
  const api = await mockApi(page);
  const sent = new Map<string, ReturnType<typeof turn>[]>();
  const count = new Map([
    [A, 20],
    [B, 6],
  ]);
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) =>
    ok(route, {
      items: [
        { id: A, title: 'লম্বা হিসাব', revision: 1, created_at: 1, updated_at: 3 },
        { id: B, title: 'ছোট আলাপ', revision: 1, created_at: 1, updated_at: 2 },
      ],
      next_cursor: null,
    }),
  );
  await page.route(/\/api\/v1\/conversations\/[0-9a-f-]{36}$/, (route: Route) => {
    const id = new URL(route.request().url()).pathname.split('/').at(-1) ?? '';
    return ok(route, {
      conversation: {
        id,
        title: id === A ? 'লম্বা হিসাব' : 'ছোট আলাপ',
        revision: 1,
        created_at: 1,
        updated_at: 3,
      },
      turns: [...turns(id, count.get(id) ?? 0), ...(sent.get(id) ?? [])],
      next_cursor: null,
    });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    if (opts.turnDelayMs) await new Promise((r) => setTimeout(r, opts.turnDelayMs));
    const tid = '00000000-0000-4000-8000-0000000000f1';
    const conv = new URL(route.request().url()).pathname.split('/').at(-2) ?? '';
    const body = route.request().postDataJSON() as { text?: string };
    // Later reloads of the chat include the stored turn, as the server would.
    sent.set(conv, [
      ...(sent.get(conv) ?? []),
      turn({
        id: tid,
        conversation_id: conv,
        input_text: body.text ?? '',
        output_text: `নতুন উত্তর: ${'অনেক লেখা। '.repeat(40)}`,
        created_at: 100,
      }),
    ]);
    return sse(route, [
      ['accepted', { turn_id: tid, conversation_revision: 2 }],
      ['delta', { turn_id: tid, text: `নতুন উত্তর: ${'অনেক লেখা। '.repeat(40)}` }],
      ['completed', { turn_id: tid, conversation_revision: 3, status: 'completed' }],
    ]);
  });
  return { count };
}

/** The last message's end is visible and not hidden behind the docked composer. */
async function latestVisible(page: Page) {
  const last = page
    .getByRole('list', { name: /বার্তা/ })
    .getByRole('listitem')
    .last();
  const form = page.locator('form').filter({ has: composer(page) });
  await expect
    .poll(async () => {
      const l = await last.boundingBox();
      const f = await form.boundingBox();
      if (!l || !f) return false;
      return l.y + l.height <= f.y + 2 && l.y + l.height > 0;
    })
    .toBe(true);
}

async function acceptNotice(page: Page) {
  const notice = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
  if (await notice.isVisible().catch(() => false))
    await notice.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
}

const scrollY = (page: Page) => page.evaluate(() => window.scrollY);

test.describe('smart chat scrolling (T127)', () => {
  test('opening a long chat shows the latest message above the composer', async ({ page }) => {
    await setup(page);
    await page.goto(`/chat/${A}`);
    await expect(page.getByText('উত্তর 20:', { exact: false })).toBeVisible();
    await latestVisible(page);
    await expect(latest(page)).toHaveCount(0);
  });

  test('sending from an older position jumps to the waiting line and the answer (T26 finding)', async ({
    page,
  }) => {
    await setup(page, { turnDelayMs: 1500 });
    await page.goto(`/chat/${A}`);
    await expect(page.getByText('উত্তর 20:', { exact: false })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(latest(page)).toBeVisible();
    await composer(page).fill('নতুন প্রশ্ন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await expect(page.getByRole('list', { name: 'বার্তাসমূহ' }).getByText('নতুন প্রশ্ন')).toBeVisible();
    await latestVisible(page); // the waiting line, not hidden under the composer
    await expect(page.getByText('নতুন উত্তর:', { exact: false })).toBeVisible({ timeout: 10_000 });
    await latestVisible(page); // and the answer once it arrives
    await expect(latest(page)).toHaveCount(0);
  });

  test('while reading older messages an arriving answer does not move the page', async ({ page }) => {
    await setup(page, { turnDelayMs: 1500 });
    await page.goto(`/chat/${A}`);
    await expect(page.getByText('উত্তর 20:', { exact: false })).toBeVisible();
    await composer(page).fill('আরেকটি প্রশ্ন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await latestVisible(page);
    // The person scrolls up to read while the answer is still coming.
    await page.evaluate(() => window.scrollTo(0, 300));
    const before = await scrollY(page);
    await expect(latest(page)).toBeVisible();
    await expect(page.getByText('নতুন উত্তর:', { exact: false })).toBeAttached({ timeout: 10_000 });
    await page.waitForTimeout(200);
    expect(Math.abs((await scrollY(page)) - before)).toBeLessThanOrEqual(2);
    await expect(latest(page)).toBeVisible();
    await latest(page).click();
    await latestVisible(page);
    await expect(latest(page)).toHaveCount(0);
  });

  test('returning to a chat restores the reading position; at the latest it stays at the latest', async ({
    page,
  }) => {
    await setup(page);
    await page.goto(`/chat/${A}`);
    await expect(page.getByText('উত্তর 20:', { exact: false })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 900));
    await page.waitForTimeout(150); // position saved on the next frame
    const reading = await scrollY(page);
    // Away to chat B (sidebar link; on mobile through the drawer) and back.
    const go = async (title: string) => {
      const toggle = page.getByRole('button', { name: 'মেনু খুলুন' });
      if (await toggle.isVisible()) await toggle.click();
      await page.locator('#primary-nav').getByRole('link', { name: title, exact: true }).click();
    };
    await go('ছোট আলাপ');
    await expect(page.getByText('উত্তর 6:', { exact: false })).toBeVisible();
    await latestVisible(page);
    await go('লম্বা হিসাব');
    await expect(page.getByText('উত্তর 20:', { exact: false })).toBeAttached();
    await expect.poll(() => scrollY(page)).toBeGreaterThan(reading - 3);
    expect(Math.abs((await scrollY(page)) - reading)).toBeLessThanOrEqual(3);
    // Back at B, which was left at the latest: still the latest.
    await go('ছোট আলাপ');
    await latestVisible(page);
  });

  test('a chat with new messages since leaving opens at the latest', async ({ page }) => {
    const { count } = await setup(page);
    await page.goto(`/chat/${A}`);
    await expect(page.getByText('উত্তর 20:', { exact: false })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 600));
    await page.waitForTimeout(150);
    count.set(A, 22); // another device added two turns
    await page.goto(`/chat/${B}`);
    await page.goto(`/chat/${A}`);
    await expect(page.getByText('উত্তর 22:', { exact: false })).toBeVisible();
    await latestVisible(page);
  });

  test('keyboard opening at the latest keeps the latest in view (with T126)', async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 780 });
    await setup(page);
    await page.goto(`/chat/${A}`);
    await latestVisible(page);
    await composer(page).click();
    await page.setViewportSize({ width: 360, height: 430 });
    await latestVisible(page);
    await page.setViewportSize({ width: 360, height: 780 });
    await latestVisible(page);
  });

  test('the latest button works from the keyboard and fits at 320 px', async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 640 });
    await setup(page);
    await page.goto(`/chat/${A}`);
    await expect(page.getByText('উত্তর 20:', { exact: false })).toBeVisible();
    await page.evaluate(() => window.scrollTo(0, 0));
    await expect(latest(page)).toBeVisible();
    const box = await latest(page).boundingBox();
    expect((box?.x ?? -1) >= 0 && (box?.x ?? 0) + (box?.width ?? 0) <= 320).toBe(true);
    await latest(page).focus();
    await page.keyboard.press('Enter');
    await latestVisible(page);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    expect(overflow).toBeLessThanOrEqual(0);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`with the latest button showing there are no serious axe violations (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await setup(page);
      await page.goto(`/chat/${A}`);
      await expect(page.getByText('উত্তর 20:', { exact: false })).toBeVisible();
      // Any scroller cuts some row at its edge. Stop where the docked composer does not cut through
      // or cover an answer's buttons, so target-size measures the layout and not this scroll offset.
      await page.evaluate(() => {
        const dock = document.querySelector('form:has([data-composer-input])');
        const cut = () =>
          [...document.querySelectorAll('article button')].some((b) => {
            const d = dock?.getBoundingClientRect();
            const r = b.getBoundingClientRect();
            return !!d && r.top < d.bottom && r.bottom > d.top;
          });
        for (let y = 0; y <= 300; y += 10) {
          window.scrollTo(0, y);
          if (!cut()) return;
        }
      });
      await expect(latest(page)).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious.map((v) => v.id)).toEqual([]);
    });
  }
});
