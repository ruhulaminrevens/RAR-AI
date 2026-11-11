import { expect, test, type Page } from '@playwright/test';
import { FakeServer } from './fakeServer';

const focus = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')));
const composer = (page: Page) => page.getByRole('textbox', { name: 'বার্তা' });

test.describe('history, search and multi-device reconciliation (T18)', () => {
  let server: FakeServer;
  test.beforeEach(async ({ context }) => {
    server = new FakeServer();
    await server.install(context);
  });

  test('lists newest first, searches titles (debounced) and distinguishes empty states', async ({ page }) => {
    server.add('পুরনো বাজেট');
    server.add('Stock reconciliation');
    server.add('নতুন বিক্রয় রিপোর্ট');
    await page.goto('/history');
    const titles = page.locator('main li a span:first-child');
    await expect(titles).toHaveText(['নতুন বিক্রয় রিপোর্ট', 'Stock reconciliation', 'পুরনো বাজেট']);
    await page.getByRole('searchbox', { name: 'শিরোনাম খুঁজুন' }).fill('বাজেট');
    await expect(titles).toHaveText(['পুরনো বাজেট']);
    await page.getByRole('searchbox', { name: 'শিরোনাম খুঁজুন' }).fill('নেই এমন');
    await expect(page.getByText('আপনার খোঁজের সঙ্গে কোনো শিরোনাম মেলেনি।')).toBeVisible();
    await expect(page.getByText('এখনো কোনো কথোপকথন নেই।')).toHaveCount(0);
  });

  test('a query typed with the other Bangla encoding still finds the title (T18b)', async ({ page }) => {
    // Stored the way the server stores titles (NFC: য় as letter + nukta).
    server.add('আ\u09AF\u09BCের রিপোর্ট');
    server.add('অন্য বিষয়');
    await page.goto('/history');
    // Typed with the single-code-point য় (U+09DF); the fake server does not normalize, the page must.
    await page.getByRole('searchbox', { name: 'শিরোনাম খুঁজুন' }).fill('আ\u09DFের');
    await expect(page.getByRole('main').getByRole('link', { name: /রিপোর্ট/ })).toBeVisible();
    await expect(page.getByRole('main').getByRole('link', { name: /অন্য বিষয়/ })).toHaveCount(0);
  });

  test('shows the empty state with New chat when there is no history', async ({ page }) => {
    await page.goto('/history');
    await expect(page.getByText('এখনো কোনো কথোপকথন নেই।')).toBeVisible();
    await expect(page.getByRole('link', { name: 'নতুন চ্যাট' }).last()).toHaveAttribute('href', '/chat');
  });

  test('loads more pages and recovers from an invalid cursor by reloading the first page', async ({
    page,
  }) => {
    for (let i = 1; i <= 35; i += 1) server.add(`কথোপকথন ${i}`);
    await page.goto('/history');
    const items = page.locator('main ul > li');
    await expect(items).toHaveCount(30);
    await page.getByRole('button', { name: 'আরও দেখুন' }).click();
    await expect(items).toHaveCount(35);
    await expect(page.getByRole('button', { name: 'আরও দেখুন' })).toHaveCount(0);

    await page.reload();
    await expect(items).toHaveCount(30);
    server.failCursor = true;
    await page.getByRole('button', { name: 'আরও দেখুন' }).click();
    await expect(items).toHaveCount(30);
    await expect(page.getByRole('button', { name: 'আরও দেখুন' })).toBeVisible();
  });

  test('renames from the keyboard; empty title is an inline error; Escape cancels', async ({ page }) => {
    server.add('খসড়া');
    await page.goto('/history');
    await page.getByRole('main').getByRole('button', { name: '“খসড়া”-এর আরও অপশন' }).focus();
    await page.keyboard.press('Enter');
    await page.getByRole('button', { name: 'নাম বদলান' }).click();
    const dialog = page.getByRole('dialog', { name: 'কথোপকথনের নাম বদলান' });
    const field = dialog.getByRole('textbox', { name: 'শিরোনাম' });
    await expect(field).toHaveValue('খসড়া');
    await field.fill('   ');
    await field.press('Enter');
    await expect(dialog.getByText('একটি শিরোনাম লিখুন।')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await page.getByRole('main').getByRole('button', { name: '“খসড়া”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'নাম বদলান' }).click();
    await field.fill('চূড়ান্ত রিপোর্ট');
    await field.press('Enter');
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('main').getByRole('link', { name: /চূড়ান্ত রিপোর্ট/ })).toBeVisible();
  });

  test('a rename conflict from another device keeps the typed title and saves after Reload', async ({
    page,
    browser,
  }) => {
    const conv = server.add('মূল নাম');
    await page.goto('/history');
    await page.getByRole('main').getByRole('button', { name: '“মূল নাম”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'নাম বদলান' }).click();
    const dialog = page.getByRole('dialog', { name: 'কথোপকথনের নাম বদলান' });
    // Wait for the current title to be filled in before typing (a race made CI flaky once).
    await expect(dialog.getByRole('textbox', { name: 'শিরোনাম' })).toHaveValue('মূল নাম');
    await dialog.getByRole('textbox', { name: 'শিরোনাম' }).fill('আমার নাম');

    // Second device renames first.
    const other = await browser.newContext();
    await server.install(other);
    const otherPage = await other.newPage();
    await otherPage.goto(`/chat/${conv.id}`);
    await otherPage.getByRole('main').getByRole('button', { name: '“মূল নাম”-এর আরও অপশন' }).click();
    await otherPage.getByRole('button', { name: 'নাম বদলান' }).click();
    const otherDialog = otherPage.getByRole('dialog', { name: 'কথোপকথনের নাম বদলান' });
    await expect(otherDialog.getByRole('textbox', { name: 'শিরোনাম' })).toHaveValue('মূল নাম');
    await otherDialog.getByRole('textbox', { name: 'শিরোনাম' }).fill('অন্য device-এর নাম');
    await otherDialog.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(otherPage.getByRole('heading', { level: 1, name: 'অন্য device-এর নাম' })).toBeVisible();
    await other.close();

    await dialog.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(dialog.getByText('এই কথোপকথন অন্য device-এ বদলেছে', { exact: false })).toBeVisible();
    await expect(dialog.getByRole('textbox', { name: 'শিরোনাম' })).toHaveValue('আমার নাম');
    await dialog.getByRole('button', { name: 'আবার লোড করুন' }).click();
    await dialog.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(dialog).toBeHidden();
    expect(server.conversations.get(conv.id)?.title).toBe('আমার নাম');
  });

  test('delete confirms the exact title with Cancel focused, and explains BUSY without deleting', async ({
    page,
  }) => {
    const busy = server.add('চলমান উত্তর');
    busy.busy = true;
    server.add('মুছে ফেলার যোগ্য');
    await page.goto('/history');
    await page.getByRole('main').getByRole('button', { name: '“মুছে ফেলার যোগ্য”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'মুছুন' }).click();
    const dialog = page.getByRole('dialog', { name: 'কথোপকথন মুছবেন?' });
    await expect(dialog).toContainText('“মুছে ফেলার যোগ্য” ও এর সব বার্তা স্থায়ীভাবে মুছে যাবে।');
    await expect(dialog.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await dialog.getByRole('button', { name: 'মুছুন' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByText('মুছে ফেলার যোগ্য')).toHaveCount(0);

    await page.getByRole('main').getByRole('button', { name: '“চলমান উত্তর”-এর আরও অপশন' }).click();
    await page.getByRole('button', { name: 'মুছুন' }).click();
    await dialog.getByRole('button', { name: 'মুছুন' }).click();
    await expect(dialog.getByText('আরেকটি উত্তর এখনো লেখা হচ্ছে।', { exact: false })).toBeVisible();
    expect(server.conversations.has(busy.id)).toBe(true);
  });

  test('a revision change on another device is picked up on focus and keeps the unsent draft', async ({
    page,
  }) => {
    const conv = server.add('শেয়ার করা চ্যাট');
    await page.goto(`/chat/${conv.id}`);
    // Wait for the loaded conversation before simulating the other device.
    await expect(page.getByRole('heading', { level: 1, name: 'শেয়ার করা চ্যাট' })).toBeVisible();
    await composer(page).fill('অর্ধেক লেখা বার্তা');
    conv.title = 'অন্য device-এ বদলানো';
    conv.revision += 1;
    await focus(page);
    await expect(page.getByRole('heading', { level: 1, name: 'অন্য device-এ বদলানো' })).toBeVisible();
    await expect(composer(page)).toHaveValue('অর্ধেক লেখা বার্তা');
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
    await page.getByRole('button', { name: 'দেখে নিয়েছি' }).click();
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();
  });

  test('a conversation deleted on another device returns to a new chat with the draft kept', async ({
    page,
  }) => {
    const conv = server.add('মুছে যাবে');
    await page.goto(`/chat/${conv.id}`);
    // Wait for the loaded conversation before simulating the other device.
    await expect(page.getByRole('heading', { level: 1, name: 'মুছে যাবে' })).toBeVisible();
    await composer(page).fill('এই লেখা হারাবে না');
    server.conversations.delete(conv.id);
    await focus(page);
    await expect(page).toHaveURL(/\/chat$/);
    await expect(page.getByText('অন্য device-এ মুছে ফেলা হয়েছে', { exact: false })).toBeVisible();
    await expect(composer(page)).toHaveValue('এই লেখা হারাবে না');
  });
});
