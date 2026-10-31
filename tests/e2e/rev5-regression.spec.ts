/**
 * T82 revision5 regression: hostile or oversized inputs stay bounded in the
 * browser, notices appear before data leaves the device, and the new controls
 * work from the keyboard. Synthetic fixtures only.
 */
import { expect, test, type Page } from '@playwright/test';
import { encryptedPdf, xlsxSheets, XLSX_MIME } from './docFixtures';
import { MODELS, mockApi, ok, sse, turn } from './fixtures';

const CONV_ID = '00000000-0000-4000-8000-0000000000c9';

async function setup(page: Page) {
  const api = await mockApi(page);
  const bodies: Record<string, unknown>[] = [];
  api.handlers.set('GET /api/v1/models', (route) =>
    ok(route, {
      ...MODELS,
      models: MODELS.models.map((m) => ({ ...m, input_modalities: ['text', 'image'] })),
    }),
  );
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set('POST /api/v1/conversations', (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    bodies.push(route.request().postDataJSON() as Record<string, unknown>);
    const id = '00000000-0000-4000-8000-0000000000d1';
    return sse(route, [
      ['accepted', { turn_id: id, conversation_revision: 1 }],
      ['delta', { turn_id: id, text: 'ঠিক আছে' }],
      ['completed', { turn_id: id, conversation_revision: 2, status: 'completed', actual_model: 'm:free' }],
    ]);
  });
  return { api, bodies };
}

const chips = (page: Page) => page.getByRole('list', { name: 'যুক্ত file' }).first().getByRole('listitem');

async function choose(page: Page, item: RegExp, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await page.getByRole('button', { name: 'File যোগ করুন' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: item }).click();
  await (await chooser).setFiles(files);
}

test.describe('revision5 regression (T82)', () => {
  test('a huge workbook is bounded to 20 sheets and 5,000 rows per sheet, with a visible warning', async ({
    page,
  }) => {
    const { bodies } = await setup(page);
    await page.goto('/chat');
    const big = { name: 'Big', rows: [['h', 'v'], ...Array.from({ length: 6_000 }, () => ['1', '2'])] };
    const small = Array.from({ length: 24 }, (_, i) => ({ name: `S${i + 1}`, rows: [['x', i]] }));
    await choose(page, /^File — txt, csv/, [
      { name: 'huge.xlsx', mimeType: XLSX_MIME, buffer: xlsxSheets([big, ...small]) },
    ]);
    await expect(chips(page).first()).toContainText('বড় file', { timeout: 20_000 });
    await page.getByRole('textbox', { name: 'বার্তা' }).fill('সারাংশ');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await page
      .getByRole('dialog', { name: 'প্রথম বার্তার আগে' })
      .getByRole('button', { name: 'বুঝেছি, পাঠান' })
      .click();
    await expect.poll(() => bodies.length).toBe(1);
    const text = ((bodies[0] as { attachments: { text: string }[] }).attachments[0]?.text ?? '').split(
      '\n## ',
    );
    expect(text).toHaveLength(20); // 1 big sheet + 19 small ones
    expect(text[0]?.split('\n').filter((l) => l !== '')).toHaveLength(1 + 5_000); // "## Big" header + 5,000 rows (header row included)
  });

  test('an encrypted PDF is refused and blocks Send', async ({ page }) => {
    await setup(page);
    await page.goto('/chat');
    await page.getByRole('textbox', { name: 'বার্তা' }).fill('দেখুন');
    await choose(page, /^File — txt, csv/, [
      { name: 'locked.pdf', mimeType: 'application/pdf', buffer: encryptedPdf() },
    ]);
    await expect(chips(page).first()).toContainText(/Password দেওয়া file|নষ্ট/, { timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
  });

  test('a photo over 30 MB is refused before decoding', async ({ page }) => {
    await setup(page);
    await page.goto('/chat');
    await choose(page, /^ছবি — gallery/, [
      { name: 'huge.jpg', mimeType: 'image/jpeg', buffer: Buffer.alloc(30 * 1024 * 1024 + 1, 0xff) },
    ]);
    await expect(chips(page).first()).toContainText('ছবিটি অনেক বড়', { timeout: 15_000 });
  });

  test('the first-send notice names files, photos and memory before anything is sent', async ({ page }) => {
    const { bodies } = await setup(page);
    await page.goto('/chat');
    await page.getByRole('textbox', { name: 'বার্তা' }).fill('প্রথম বার্তা');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    const dialog = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
    await expect(dialog).toContainText('যুক্ত file-এর লেখা ও ছবি');
    await expect(dialog).toContainText('স্মৃতি');
    expect(bodies).toHaveLength(0);
    await dialog.getByRole('button', { name: 'বাতিল' }).click();
    expect(bodies).toHaveLength(0);
  });

  test('new controls work from the keyboard: mic, chip remove and Save to memory', async ({ page }) => {
    await page.addInitScript(() => {
      class Fake {
        lang = '';
        continuous = false;
        interimResults = false;
        maxAlternatives = 1;
        onresult = null;
        onerror = null;
        onend: (() => void) | null = null;
        start() {}
        stop() {
          setTimeout(() => this.onend?.(), 0);
        }
        abort() {
          setTimeout(() => this.onend?.(), 0);
        }
      }
      Object.defineProperty(window, 'SpeechRecognition', { value: Fake, configurable: true, writable: true });
      localStorage.setItem('rar-ai:dictation-notice-v1', '1');
    });
    const { api } = await setup(page);
    api.handlers.set(`GET /api/v1/conversations/${CONV_ID}`, (route) =>
      ok(route, {
        conversation: { id: CONV_ID, title: 'চ্যাট', revision: 2, created_at: 1, updated_at: 2 },
        turns: [turn({ conversation_id: CONV_ID })],
        next_cursor: null,
      }),
    );
    await page.goto(`/chat/${CONV_ID}`);
    const mic = page.getByRole('button', { name: 'কথা বলে লিখুন' });
    await mic.focus();
    await page.keyboard.press('Space');
    await expect(page.getByRole('button', { name: 'শোনা বন্ধ করুন' })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await page.keyboard.press('Enter');
    await expect(mic).toHaveAttribute('aria-pressed', 'false');

    await choose(page, /^File — txt, csv/, [
      { name: 'a.txt', mimeType: 'text/plain', buffer: Buffer.from('লেখা') },
    ]);
    const remove = page.getByRole('button', { name: 'a.txt সরান' });
    await remove.focus();
    await page.keyboard.press('Enter');
    await expect(chips(page)).toHaveCount(0);

    await page.getByRole('button', { name: 'স্মৃতিতে রাখুন' }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'স্মৃতিতে রাখবেন?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});
