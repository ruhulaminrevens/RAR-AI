import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { bigPng, jpegSize, jpegWithExif, TINY_JPEG } from './docFixtures';
import { mockApi, ok, sse, turn, type MockApi } from './fixtures';

const CONV_ID = '00000000-0000-4000-8000-0000000000c8';
const IMAGE_MODELS = {
  models: [
    {
      id: 'vendor/text-only:free',
      label: 'Text Only',
      provider_id: 'openrouter',
      input_modalities: ['text'],
      free: true,
    },
    {
      id: 'openrouter/free',
      label: 'Free Models Router',
      provider_id: 'openrouter',
      input_modalities: ['text', 'image'],
      free: true,
    },
  ],
  checked_at: 1,
};
const TEXT_MODELS = { models: [IMAGE_MODELS.models[0]], checked_at: 1 };

interface Ctx {
  api: MockApi;
  bodies: Record<string, unknown>[];
  next: 'ok' | 'error';
  violations: () => Promise<string[]>;
}

async function setup(page: Page, models: unknown = IMAGE_MODELS): Promise<Ctx> {
  await page.addInitScript(() => {
    const w = window as unknown as { __csp: string[] };
    w.__csp = [];
    document.addEventListener('securitypolicyviolation', (e) =>
      w.__csp.push(`${e.violatedDirective} ${e.blockedURI}`),
    );
  });
  const api = await mockApi(page);
  const ctx: Ctx = {
    api,
    bodies: [],
    next: 'ok',
    violations: () => page.evaluate(() => (window as unknown as { __csp: string[] }).__csp),
  };
  api.handlers.set('GET /api/v1/models', (route) => ok(route, models));
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set('POST /api/v1/conversations', (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    ctx.bodies.push(route.request().postDataJSON() as Record<string, unknown>);
    const id = `00000000-0000-4000-8000-0000000000b${ctx.bodies.length}`;
    return sse(route, [
      ['accepted', { turn_id: id, conversation_revision: ctx.bodies.length * 2 - 1 }],
      ['delta', { turn_id: id, text: 'রসিদে ৫০০ টাকা' }],
      ctx.next === 'error'
        ? ['error', { turn_id: id, code: 'PROVIDER_ERROR', message: 'x', request_id: 'r' }]
        : [
            'completed',
            {
              turn_id: id,
              conversation_revision: ctx.bodies.length * 2,
              status: 'completed',
              actual_model: 'v:free',
            },
          ],
    ]);
  });
  return ctx;
}

const chips = (page: Page) => page.getByRole('list', { name: 'যুক্ত file' }).first().getByRole('listitem');
const picker = (page: Page) => page.getByRole('combobox', { name: 'Model' });
const composer = (page: Page) => page.getByRole('textbox', { name: 'বার্তা' });

async function attachPhoto(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await page.getByRole('button', { name: 'File যোগ করুন' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^ছবি — gallery/ }).click();
  await (await chooser).setFiles(files);
}

async function acceptNotice(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
}

const decode = (dataUrl: string) => Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');

test.describe('gated image input (T81)', () => {
  test('the menu offers Camera on touch devices and Photo everywhere', async ({ page, isMobile }) => {
    await setup(page);
    await page.goto('/chat');
    await page.getByRole('button', { name: 'File যোগ করুন' }).click();
    await expect(page.getByRole('button', { name: /^ছবি — gallery/ })).toBeEnabled();
    await expect(page.getByRole('button', { name: /^Camera/ })).toHaveCount(isMobile ? 1 : 0);
    if (isMobile) await expect(page.getByTestId('camera-input')).toHaveAttribute('capture', 'environment');
  });

  test('without an image-capable free model the photo items are disabled with the reason', async ({
    page,
  }) => {
    await setup(page, TEXT_MODELS);
    await page.goto('/chat');
    await page.getByRole('button', { name: 'File যোগ করুন' }).click();
    const photo = page.getByRole('button', { name: /^ছবি — gallery/ });
    await expect(photo).toBeDisabled();
    await expect(page.getByText('এখন কোনো free model ছবি পড়তে পারে না।')).toBeVisible();
    await expect(page.getByRole('button', { name: /^File — txt, csv/ })).toBeEnabled();
  });

  test('a large photo is resized and re-encoded on the device; metadata is gone; the picker narrows', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await expect(picker(page)).toHaveAttribute('data-value', 'auto');
    await attachPhoto(page, [{ name: 'বড় ছবি.png', mimeType: 'image/png', buffer: await bigPng() }]);
    const chip = chips(page).first();
    await expect(chip).toContainText('location তথ্য মুছে ফেলা হয়েছে', { timeout: 15_000 });
    await expect(chip.locator('img')).toHaveAttribute('src', /^blob:/);
    // Only image-capable models remain selectable while a photo is attached.
    await picker(page).click();
    await expect(page.getByRole('option')).toHaveText([/^Auto/, /^Free Models Router/]);
    await page.keyboard.press('Escape');

    await composer(page).fill('এটা কী?');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await expect.poll(() => ctx.bodies.length).toBe(1);
    const body = ctx.bodies[0] as { model_id: string; attachments: Record<string, unknown>[] };
    expect(body.model_id).toBe('openrouter/free');
    const image = body.attachments[0] as {
      kind: string;
      mime: string;
      bytes: number;
      sha256: string;
      data_url: string;
      name: string;
    };
    expect(image).toMatchObject({ kind: 'image', mime: 'image/jpeg', name: 'বড় ছবি.png' });
    expect(image.data_url.startsWith('data:image/jpeg;base64,')).toBe(true);
    const jpeg = decode(image.data_url);
    expect(jpeg.length).toBe(image.bytes);
    expect(jpeg.length).toBeLessThanOrEqual(1_572_864);
    expect(jpegSize(jpeg)).toEqual({ width: 1600, height: 1067 });
    const { createHash } = await import('node:crypto');
    expect(createHash('sha256').update(jpeg).digest('hex')).toBe(image.sha256);
    // The sent message keeps only a placeholder; the composer chip is gone.
    await expect(page.getByRole('main').getByText('ছবি — সংরক্ষিত নয়')).toBeVisible();
    expect(await ctx.violations()).toEqual([]);
  });

  test('EXIF location in the original never reaches the server', async ({ page }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await attachPhoto(page, [{ name: 'gps.jpg', mimeType: 'image/jpeg', buffer: jpegWithExif() }]);
    await expect(chips(page).first()).toContainText('প্রস্তুত', { timeout: 15_000 });
    await composer(page).fill('দেখুন');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await expect.poll(() => ctx.bodies.length).toBe(1);
    const img = (ctx.bodies[0] as { attachments: { data_url: string }[] }).attachments[0];
    const sent = decode(img?.data_url ?? '');
    expect(sent.includes(Buffer.from('GPS-SECRET'))).toBe(false);
    expect(sent.includes(Buffer.from('Exif'))).toBe(false);
  });

  test('one photo per message; a broken photo shows a reason and blocks Send', async ({ page }) => {
    await setup(page);
    await page.goto('/chat');
    await composer(page).fill('দুটি ছবি');
    await attachPhoto(page, [{ name: 'a.jpg', mimeType: 'image/jpeg', buffer: TINY_JPEG }]);
    await expect(chips(page).first()).toContainText('প্রস্তুত', { timeout: 15_000 });
    await attachPhoto(page, [{ name: 'b.jpg', mimeType: 'image/jpeg', buffer: TINY_JPEG }]);
    await expect(chips(page).nth(1)).toContainText('প্রতি বার্তায় একটি ছবি দেওয়া যায়।');
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
    await page.getByRole('button', { name: 'b.jpg সরান' }).click();
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();

    await page.getByRole('button', { name: 'a.jpg সরান' }).click();
    await attachPhoto(page, [
      { name: 'broken.jpg', mimeType: 'image/jpeg', buffer: Buffer.from('not an image') },
    ]);
    await expect(chips(page).first()).toContainText('খোলা যাচ্ছে না', { timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeDisabled();
  });

  test('Retry after a failed answer resends the same photo from this tab', async ({ page }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await composer(page).fill('রসিদ');
    await attachPhoto(page, [{ name: 'r.jpg', mimeType: 'image/jpeg', buffer: TINY_JPEG }]);
    await expect(chips(page).first()).toContainText('প্রস্তুত', { timeout: 15_000 });
    ctx.next = 'error';
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await acceptNotice(page);
    await expect(page.getByRole('button', { name: 'আবার চেষ্টা' })).toBeVisible();
    ctx.next = 'ok';
    await page.getByRole('button', { name: 'আবার চেষ্টা' }).click();
    await expect.poll(() => ctx.bodies.length).toBe(2);
    expect((ctx.bodies[1] as { attachments: unknown[] }).attachments).toEqual(
      (ctx.bodies[0] as { attachments: unknown[] }).attachments,
    );
  });

  test('history shows the not-kept placeholder; Retry needs the photo again', async ({ page }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (route) => ok(route, IMAGE_MODELS));
    api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
    api.handlers.set(`GET /api/v1/conversations/${CONV_ID}`, (route) =>
      ok(route, {
        conversation: { id: CONV_ID, title: 'রসিদ', revision: 2, created_at: 1, updated_at: 2 },
        turns: [
          turn({
            conversation_id: CONV_ID,
            status: 'failed',
            output_text: '',
            error_code: 'PROVIDER_ERROR',
            attachments: [
              { id: 'i', kind: 'image', name: 'r.jpg', mime: 'image/jpeg', bytes: 2048, chars: 0 },
            ],
          }),
        ],
        next_cursor: null,
      }),
    );
    await page.goto(`/chat/${CONV_ID}`);
    await expect(page.getByRole('main').getByText('ছবি — সংরক্ষিত নয়')).toBeVisible();
    await expect(page.getByRole('main').getByText('r.jpg', { exact: false })).toBeVisible();
    await expect(page.getByRole('button', { name: 'আবার চেষ্টা' })).toBeDisabled();
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`photo chip and menu have no serious axe violations at 360px (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 360, height: 780 });
      const ctx = await setup(page);
      await page.goto('/chat');
      await attachPhoto(page, [
        {
          name: 'একটি লম্বা নামের রসিদের ছবি যা কেটে দেখাতে হবে.jpg',
          mimeType: 'image/jpeg',
          buffer: TINY_JPEG,
        },
      ]);
      await expect(chips(page).first()).toContainText('প্রস্তুত', { timeout: 15_000 });
      const tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
      const serious = (r: { violations: { impact?: string | null }[] }) =>
        r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(serious(await new AxeBuilder({ page }).withTags(tags).analyze())).toEqual([]);
      await page.getByRole('button', { name: 'File যোগ করুন' }).click();
      expect(serious(await new AxeBuilder({ page }).withTags(tags).analyze())).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);
      expect(await ctx.violations()).toEqual([]);
    });
  }
});
