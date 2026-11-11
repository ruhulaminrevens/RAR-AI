import AxeBuilder from '@axe-core/playwright';
import { readFile } from 'node:fs/promises';
import { expect, test, type Page } from '@playwright/test';
import { MODELS, mockApi, ok, turn } from './fixtures';

const CONV = '00000000-0000-4000-8000-0000000000e1';
const EVIL = '<script>window.__pwned=1</script><img src=x onerror="window.__pwned=2">';

/** A 130-turn chat served in two pages (100 newest, then 30 older), like the real API. */
async function setup(page: Page, opts: { share?: boolean } = {}) {
  const api = await mockApi(page);
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  const all = Array.from({ length: 130 }, (_, i) =>
    turn({
      id: `00000000-0000-4000-8000-${String(i + 1).padStart(12, '0')}`,
      conversation_id: CONV,
      input_text: i === 0 ? `প্রথম প্রশ্ন ${EVIL}` : `প্রশ্ন ${i + 1}`,
      output_text: i === 129 ? 'শেষ উত্তর ```js\nconst x = 1;\n```' : `উত্তর ${i + 1}`,
      created_at: Date.UTC(2026, 10, 10, 0, i),
    }),
  );
  const pages: string[] = [];
  api.handlers.set(`GET /api/v1/conversations/${CONV}`, (route) => {
    const url = new URL(route.request().url());
    const cursor = url.searchParams.get('cursor');
    pages.push(`${url.searchParams.get('limit') ?? ''}|${cursor ?? ''}`);
    const end = cursor ? Number(cursor) : all.length;
    const limit = Number(url.searchParams.get('limit') ?? 30);
    const start = Math.max(0, end - limit);
    return ok(route, {
      conversation: { id: CONV, title: 'বাজেট / হিসাব', revision: 3, created_at: 1, updated_at: 2 },
      turns: all.slice(start, end),
      next_cursor: start > 0 ? String(start) : null,
    });
  });
  await page.addInitScript((share) => {
    (window as unknown as { __printed: number }).__printed = 0;
    window.print = () => {
      (window as unknown as { __printed: number }).__printed += 1;
    };
    if (share) {
      const nav = navigator as unknown as Record<string, unknown>;
      nav.canShare = () => true;
      nav.share = async (data: { files: File[] }) => {
        (window as unknown as { __shared: string }).__shared =
          `${data.files[0]?.name}|${await data.files[0]?.text()}`;
      };
    }
  }, opts.share ?? false);
  return { pages };
}

async function openMenu(page: Page) {
  await page.goto(`/chat/${CONV}`);
  await page.getByRole('main').getByRole('button', { name: '“বাজেট / হিসাব”-এর আরও অপশন' }).click();
}

test.describe('single chat export (T19b)', () => {
  test('Markdown download holds every turn of a long chat, oldest first', async ({ page }) => {
    const { pages } = await setup(page);
    await openMenu(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'Markdown হিসেবে download' }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/^rar-ai-chat-\d{4}-\d{2}-\d{2}\.md$/);
    const text = await readFile((await download.path()) as string, 'utf8');
    expect(text.startsWith('# বাজেট / হিসাব')).toBe(true);
    expect(text.indexOf('প্রথম প্রশ্ন')).toBeLessThan(text.indexOf('প্রশ্ন 130'));
    expect(text).toContain('শেষ উত্তর ```js\nconst x = 1;\n```');
    expect((text.match(/^## আপনি/gm) ?? []).length).toBe(130);
    expect(text).not.toContain('আংশিক export');
    // Paged with the API maximum until there was no cursor.
    expect(pages.filter((p) => p.startsWith('100|'))).toEqual(['100|', '100|30']);
    await expect(page.getByText('Chat export হয়েছে।')).toBeVisible();
  });

  test('HTML download escapes chat text and never runs it', async ({ page, context }) => {
    await setup(page);
    await openMenu(page);
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      page.getByRole('button', { name: 'HTML হিসেবে download' }).click(),
    ]);
    const html = await readFile((await download.path()) as string, 'utf8');
    expect(html).not.toMatch(/<script/i);
    expect(html).toContain('&lt;script&gt;window.__pwned=1&lt;/script&gt;');
    // Opening the file itself runs nothing.
    const viewer = await context.newPage();
    await viewer.setContent(html);
    await expect(viewer.getByRole('heading', { level: 1 })).toHaveText('বাজেট / হিসাব');
    expect(await viewer.evaluate(() => (window as unknown as { __pwned?: number }).__pwned)).toBeUndefined();
    await viewer.close();
  });

  test('Print shows only the whole chat, then removes the print view', async ({ page }) => {
    await setup(page);
    await openMenu(page);
    await page.getByRole('button', { name: 'Print / PDF হিসেবে সংরক্ষণ' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __printed: number }).__printed))
      .toBe(1);
    await page.emulateMedia({ media: 'print' });
    const printView = page.locator('[class*="printRoot"]');
    await expect(printView).toContainText('প্রথম প্রশ্ন');
    await expect(printView).toContainText('শেষ উত্তর');
    await expect(page.getByRole('navigation', { name: 'Main navigation' })).toBeHidden();
    await page.evaluate(() => window.dispatchEvent(new Event('afterprint')));
    await expect(printView).toHaveCount(0);
    await expect
      .poll(() => page.evaluate(() => document.body.classList.contains('rar-print-chat')))
      .toBe(false);
  });

  test('Share is offered only where the device can share files and passes the Markdown file', async ({
    page,
  }) => {
    await setup(page, { share: true });
    await openMenu(page);
    await page.getByRole('button', { name: 'Share করুন' }).click();
    await expect
      .poll(() => page.evaluate(() => (window as unknown as { __shared?: string }).__shared ?? ''))
      .toMatch(/^rar-ai-chat-\d{4}-\d{2}-\d{2}\.md\|# বাজেট \/ হিসাব/);
  });

  test('no Share item without the Web Share API; the open menu has no serious axe violations', async ({
    page,
  }) => {
    await setup(page);
    await openMenu(page);
    await expect(page.getByRole('button', { name: 'Markdown হিসেবে download' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Share করুন' })).toHaveCount(0);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
  });

  test('a failed page read shows an error and downloads nothing', async ({ page }) => {
    await setup(page);
    await page.goto(`/chat/${CONV}`);
    await page.route(`**/api/v1/conversations/${CONV}?*`, (route) =>
      route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'DB_UNAVAILABLE', request_id: 'r1' } }),
      }),
    );
    let downloaded = false;
    page.on('download', () => {
      downloaded = true;
    });
    await page.getByRole('main').getByRole('button', { name: '“বাজেট / হিসাব”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'Markdown হিসেবে download' }).click();
    await expect(page.getByText('Chat export করা যায়নি। আবার চেষ্টা করুন।')).toBeVisible();
    expect(downloaded).toBe(false);
  });
});
