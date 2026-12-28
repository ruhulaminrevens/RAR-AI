import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { docx, DOCX_MIME, OLE_HEADER, pdf, xlsx, XLSX_MIME, zip } from './docFixtures';
import { fail, MODELS, mockApi, ok, sse, turn, type MockApi, targetMin } from './fixtures';

const TURN_ID = '00000000-0000-4000-8000-0000000000a1';
const CONV_ID = '00000000-0000-4000-8000-0000000000c7';

interface Ctx {
  api: MockApi;
  turnBodies: Record<string, unknown>[];
  /** Next POST /turns response; defaults to a completed answer. */
  next: { kind: 'ok' | 'error' | 'refused' };
}

async function setup(page: Page): Promise<Ctx> {
  const api = await mockApi(page);
  const ctx: Ctx = { api, turnBodies: [], next: { kind: 'ok' } };
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set('POST /api/v1/conversations', (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    const body = route.request().postDataJSON() as Record<string, unknown>;
    ctx.turnBodies.push(body);
    if (ctx.next.kind === 'refused') return fail(route, 507, 'STORAGE_LIMIT');
    const id = ctx.turnBodies.length === 1 ? TURN_ID : TURN_ID.replace('a1', `a${ctx.turnBodies.length}`);
    return sse(route, [
      ['accepted', { turn_id: id, conversation_revision: ctx.turnBodies.length * 2 - 1 }],
      ['delta', { turn_id: id, text: 'উত্তর' }],
      ctx.next.kind === 'error'
        ? ['error', { turn_id: id, code: 'PROVIDER_ERROR', message: 'x', request_id: 'r' }]
        : [
            'completed',
            {
              turn_id: id,
              conversation_revision: ctx.turnBodies.length * 2,
              status: 'completed',
              actual_model: 'm:free',
            },
          ],
    ]);
  });
  return ctx;
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'বার্তা' });
const chips = (page: Page) => page.getByRole('list', { name: 'যুক্ত file' }).first().getByRole('listitem');
const sendButton = (page: Page) => page.getByRole('button', { name: 'পাঠান' });

async function attach(page: Page, files: { name: string; mimeType: string; buffer: Buffer }[]) {
  await page.getByRole('button', { name: 'File যোগ করুন' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^File — txt, csv/ }).click();
  await (await chooser).setFiles(files);
}

const text = (name: string, content: string, mimeType = 'text/plain') => ({
  name,
  mimeType,
  buffer: Buffer.from(content, 'utf8'),
});

async function acceptNotice(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
}

test.describe('document attachments (T80)', () => {
  test('parsers are not downloaded until a file is attached', async ({ page }) => {
    const scripts: string[] = [];
    page.on('request', (r) => {
      if (r.resourceType() === 'script' || /\.m?js$/.test(new URL(r.url()).pathname)) scripts.push(r.url());
    });
    await setup(page);
    await page.goto('/chat');
    await expect(composer(page)).toBeVisible();
    await page.waitForLoadState('networkidle');
    const initial = scripts.filter((u) => u.includes('/assets/'));
    // The app entry may preload the shared runtime and localization module. Keep every
    // parser, Quick find and the admin routes off the initial path. All preloads count
    // toward the same limit in npm run check:bundle.
    const isIndex = (u: string) => /\/assets\/index-[\w-]+\.js$/.test(u);
    const isRuntime = (u: string) => /\/assets\/rolldown-runtime-[\w-]+\.js$/.test(u);
    // Shared by the shell and the lazy pages (session, API client, Page layout); counted in the same budget.
    const isSession = (u: string) => /\/assets\/(?:session|api|Page)-[\w-]+\.js$/.test(u);
    const isLocale = (u: string) => /\/assets\/i18n-[\w-]+\.js$/.test(u);
    expect(initial.filter(isLocale).length).toBeLessThanOrEqual(1);
    expect(initial.filter(isIndex)).toHaveLength(1);
    expect(initial.filter((u) => !isIndex(u) && !isRuntime(u) && !isLocale(u) && !isSession(u))).toEqual([]);
  });

  test('the + menu opens from the keyboard, Escape closes it and returns focus', async ({ page }) => {
    await setup(page);
    await page.goto('/chat');
    const plus = page.getByRole('button', { name: 'File যোগ করুন' });
    await plus.focus();
    await page.keyboard.press('Enter');
    await expect(plus).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByRole('button', { name: /^File — txt, csv/ })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(plus).toHaveAttribute('aria-expanded', 'false');
    await expect(plus).toBeFocused();
  });

  test('text, Markdown and CSV are extracted on the device and only their text is sent', async ({ page }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await attach(page, [
      text('নোট.txt', '\uFEFFআজকের বিক্রি ১,২০,০০০ টাকা\r\nবাকি ৩০,০০০'),
      text('plan.md', '# পরিকল্পনা\n\n- স্টক গণনা', 'text/markdown'),
      text('stock.csv', 'Item,Qty\nচাল,50\n', 'text/csv'),
    ]);
    await expect(chips(page)).toHaveCount(3);
    await expect(chips(page).nth(0)).toContainText('নোট.txt');
    await expect(chips(page).nth(0)).toContainText('লেখা');
    await expect(chips(page).nth(2)).toContainText('CSV');
    await expect(chips(page).nth(2)).toContainText('১৫ অক্ষর');
    await expect(page.getByText('আসল file কোথাও upload হয় না')).toBeVisible();

    await composer(page).fill('এগুলোর সারাংশ দিন');
    await sendButton(page).click();
    await acceptNotice(page);
    await expect(page.getByRole('main').getByText('উত্তর', { exact: true })).toBeVisible();
    const body = ctx.turnBodies[0] as { attachments: Record<string, unknown>[] };
    expect(body.attachments).toHaveLength(3);
    expect(body.attachments[0]).toMatchObject({
      kind: 'text',
      name: 'নোট.txt',
      mime: 'text/plain',
      text: 'আজকের বিক্রি ১,২০,০০০ টাকা\nবাকি ৩০,০০০',
      chars: 38,
    });
    expect(body.attachments[0]?.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(body.attachments[2]).toMatchObject({ mime: 'text/csv', text: 'Item,Qty\nচাল,50' });
    expect(Object.keys(body.attachments[0] ?? {}).sort()).toEqual(
      ['bytes', 'chars', 'id', 'kind', 'mime', 'name', 'sha256', 'text'].sort(),
    );
    // Chips leave the composer once accepted; the sent message shows them read-only.
    await expect(page.getByRole('list', { name: 'যুক্ত file' })).toHaveCount(1);
    await expect(page.getByRole('main').getByRole('list', { name: 'যুক্ত file' })).toContainText('plan.md');
  });

  test('PDF text layer, Word and Excel are extracted; Excel becomes tab-separated text per sheet', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await attach(page, [
      {
        name: 'report.pdf',
        mimeType: 'application/pdf',
        buffer: pdf(['Opening stock 1245000', 'Closing stock 1012300']),
      },
      { name: 'চিঠি.docx', mimeType: DOCX_MIME, buffer: docx(['প্রিয় সহকর্মী,', 'স্টক মিলানো হয়েছে।']) },
      {
        name: 'stock.xlsx',
        mimeType: XLSX_MIME,
        buffer: xlsx([
          ['Item', 'Qty'],
          ['চাল', 50],
          ['ডাল', 12.5],
        ]),
      },
    ]);
    await expect(chips(page).filter({ hasText: 'অক্ষর' })).toHaveCount(3, { timeout: 15_000 });
    await composer(page).fill('সারাংশ');
    await sendButton(page).click();
    await acceptNotice(page);
    await expect.poll(() => ctx.turnBodies.length).toBe(1);
    const [p, d, x] = (ctx.turnBodies[0] as { attachments: { text: string; mime: string }[] }).attachments;
    expect(p?.text).toContain('Opening stock 1245000');
    expect(p?.text).toContain('Closing stock 1012300');
    expect(d).toMatchObject({ mime: DOCX_MIME });
    expect(d?.text).toContain('প্রিয় সহকর্মী,');
    expect(d?.text).toContain('স্টক মিলানো হয়েছে।');
    expect(x).toMatchObject({ mime: XLSX_MIME, text: '## Stock\nItem\tQty\nচাল\t50\nডাল\t12.5' });
  });

  for (const [label, file, reason] of [
    [
      'a scanned PDF without text',
      { name: 'scan.pdf', mimeType: 'application/pdf', buffer: pdf(null) },
      'পড়ার মতো লেখা নেই',
    ],
    [
      'a legacy .doc',
      { name: 'old.doc', mimeType: 'application/msword', buffer: OLE_HEADER },
      'পুরনো .doc/.xls চলবে না',
    ],
    [
      'a password-protected .docx',
      { name: 'secret.docx', mimeType: DOCX_MIME, buffer: OLE_HEADER },
      'Password দেওয়া file',
    ],
    [
      'a zip bomb .xlsx',
      {
        name: 'bomb.xlsx',
        mimeType: XLSX_MIME,
        buffer: zip({ 'xl/a.xml': 'x' }, { declaredSize: 0x7fff0000 }),
      },
      'অনেক বড়',
    ],
    [
      'an encrypted zip entry',
      { name: 'enc.docx', mimeType: DOCX_MIME, buffer: docx(['x'], { encryptedFlag: true }) },
      'Password দেওয়া file',
    ],
    [
      'a corrupt PDF',
      { name: 'bad.pdf', mimeType: 'application/pdf', buffer: Buffer.from('not a pdf') },
      'নষ্ট',
    ],
    [
      'non-UTF-8 text',
      { name: 'ansi.txt', mimeType: 'text/plain', buffer: Buffer.from([0x41, 0xff, 0xfe, 0x42]) },
      'UTF-8 নয়',
    ],
    [
      'an image',
      { name: 'photo.png', mimeType: 'image/png', buffer: Buffer.from([0x89, 0x50, 0x4e, 0x47]) },
      'এই ধরনের file চলবে না',
    ],
    [
      'a file over 10 MB',
      { name: 'big.txt', mimeType: 'text/plain', buffer: Buffer.alloc(10 * 1024 * 1024 + 1, 0x61) },
      'সর্বোচ্চ ১০ MB',
    ],
  ] as const) {
    test(`rejects ${label} with a clear reason and blocks Send until removed`, async ({ page }) => {
      const ctx = await setup(page);
      await page.goto('/chat');
      await composer(page).fill('দেখুন');
      await attach(page, [file]);
      const chip = chips(page).first();
      await expect(chip).toContainText(reason, { timeout: 15_000 });
      await expect(sendButton(page)).toBeDisabled();
      const blockedLine = page.getByText('পাঠানোর আগে সমস্যাযুক্ত file সরিয়ে দিন।');
      await expect(blockedLine).toBeVisible();
      // Regression: on phones the reason once collapsed into a one-character-wide vertical strip.
      expect((await blockedLine.boundingBox())?.height ?? 999).toBeLessThan(60);
      await chip.getByRole('button', { name: `${file.name} সরান` }).click();
      await expect(chips(page)).toHaveCount(0);
      await expect(sendButton(page)).toBeEnabled();
      await expect(composer(page)).toHaveValue('দেখুন');
      expect(ctx.turnBodies).toHaveLength(0);
    });
  }

  test('at most three files: extras are refused with a message', async ({ page }) => {
    await setup(page);
    await page.goto('/chat');
    await attach(page, [
      text('1.txt', 'এক'),
      text('2.txt', 'দুই'),
      text('3.txt', 'তিন'),
      text('4.txt', 'চার'),
    ]);
    await expect(chips(page)).toHaveCount(3);
    await expect(page.getByText('একবারে সর্বোচ্চ ৩টি file দেওয়া যায়।')).toBeVisible();
    await expect(page.getByRole('button', { name: '4.txt সরান' })).toHaveCount(0);
  });

  test('a long file is cut to the 32,000-character budget with a visible warning and a marker', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await composer(page).fill('প'.repeat(2_000));
    await attach(page, [text('long.txt', 'ক'.repeat(40_000))]);
    await expect(chips(page).first()).toContainText('বড় file: প্রথম');
    await sendButton(page).click();
    await acceptNotice(page);
    await expect.poll(() => ctx.turnBodies.length).toBe(1);
    const a = (ctx.turnBodies[0] as { attachments: { text: string; chars: number }[] }).attachments[0];
    expect(a?.text.endsWith('[… truncated: the rest of this file was not sent]')).toBe(true);
    expect((a?.chars ?? 0) + 2_000).toBeLessThanOrEqual(32_000);
    expect(Array.from(a?.text ?? '').length).toBe(a?.chars);
  });

  test('a refused send keeps the chips; Retry after a failed answer resends the same files', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await composer(page).fill('প্রশ্ন');
    await attach(page, [text('a.txt', 'লেখা')]);
    await expect(chips(page).first()).toContainText('অক্ষর');
    ctx.next = { kind: 'refused' };
    await sendButton(page).click();
    await acceptNotice(page);
    await expect(page.getByRole('alert')).toBeVisible();
    await expect(chips(page)).toHaveCount(1);
    await expect(composer(page)).toHaveValue('প্রশ্ন');

    ctx.next = { kind: 'error' };
    await sendButton(page).click();
    await expect(page.getByRole('button', { name: 'আবার চেষ্টা' })).toBeVisible();
    ctx.next = { kind: 'ok' };
    await page.getByRole('button', { name: 'আবার চেষ্টা' }).click();
    await expect.poll(() => ctx.turnBodies.length).toBe(3);
    const [, failed, retried] = ctx.turnBodies as { attachments: unknown[]; retry_of?: string }[];
    expect(retried?.retry_of).toBeTruthy();
    expect(retried?.attachments).toEqual(failed?.attachments);
  });

  test('after a reload, Retry of a turn with files explains that the files must be attached again', async ({
    page,
  }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
    api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
    api.handlers.set(`GET /api/v1/conversations/${CONV_ID}`, (route) =>
      ok(route, {
        conversation: { id: CONV_ID, title: 'File', revision: 2, created_at: 1, updated_at: 2 },
        turns: [
          turn({
            conversation_id: CONV_ID,
            status: 'failed',
            output_text: '',
            error_code: 'PROVIDER_ERROR',
            attachments: [
              { id: 'x', kind: 'text', name: 'stock.csv', mime: 'text/csv', bytes: 120, chars: 80 },
            ],
          }),
        ],
        next_cursor: null,
      }),
    );
    await page.goto(`/chat/${CONV_ID}`);
    await expect(page.getByRole('main').getByText('stock.csv')).toBeVisible();
    await expect(page.getByRole('button', { name: 'আবার চেষ্টা' })).toBeDisabled();
    await expect(page.getByText('File এই ডিভাইসে আর নেই।', { exact: false })).toBeVisible();
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`chips and menu have no serious axe violations; 360px row fits (${theme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      await page.setViewportSize({ width: 360, height: 780 });
      await setup(page);
      await page.goto('/chat');
      await attach(page, [
        text('একটি খুব লম্বা নামের বাংলা file যা ছোট পর্দায় কেটে দেখাতে হবে.txt', 'লেখা'),
        { name: 'scan.pdf', mimeType: 'application/pdf', buffer: pdf(null) },
      ]);
      await expect(chips(page).nth(1)).toContainText('পড়ার মতো লেখা নেই', { timeout: 15_000 });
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
      for (const name of ['File যোগ করুন', 'কথা বলে লিখুন']) {
        const box = await page.getByRole('button', { name }).boundingBox();
        expect(box?.width ?? 0).toBeGreaterThanOrEqual(targetMin());
        expect(box?.height ?? 0).toBeGreaterThanOrEqual(targetMin());
      }
    });
  }
});
