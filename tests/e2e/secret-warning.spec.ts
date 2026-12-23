import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { MODELS, mockApi, ok, sse, targetMin } from './fixtures';

// T128b: composer secret warning panel. Synthetic fixtures only, split so no scanner sees a key.
const TURN_ID = '00000000-0000-4000-8000-0000000000a1';
const GROQ = `${'gs'}k_${'Q'.repeat(44)}`;
const CARD = `${'4111'} ${'1111'} ${'1111'} ${'1111'}`;

interface Ctx {
  conversations: { title: string }[];
  turns: Record<string, unknown>[];
  /** Next POST /turns answer. */
  next: { kind: 'ok' } | { kind: 'secret'; code: string; details: unknown };
}

const secretFail = (route: Route, code: string, details: unknown) =>
  route.fulfill({
    status: 422,
    contentType: 'application/json',
    body: JSON.stringify({
      error: { code, message: 'x', request_id: 'req-e2e-1', retryable: false, details },
    }),
  });

async function setup(page: Page, locale: 'bn' | 'en' = 'bn', theme = 'system'): Promise<Ctx> {
  const api = await mockApi(page, { theme, locale, memory_enabled: true, revision: 0 });
  const ctx: Ctx = { conversations: [], turns: [], next: { kind: 'ok' } };
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set('POST /api/v1/conversations', (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    ctx.conversations.push(body);
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', async (route) => {
    ctx.turns.push(route.request().postDataJSON() as Record<string, unknown>);
    const next = ctx.next;
    if (next.kind === 'secret') return secretFail(route, next.code, next.details);
    return sse(route, [
      ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
      ['delta', { turn_id: TURN_ID, text: 'উত্তর' }],
      [
        'completed',
        { turn_id: TURN_ID, conversation_revision: 2, status: 'completed', actual_model: 'm:free' },
      ],
    ]);
  });
  return ctx;
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'বার্তা' });
const panel = (page: Page) => page.getByTestId('secret-warning');
const send = (page: Page) => page.getByRole('button', { name: 'পাঠান', exact: true });

async function acceptNotice(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'প্রথম বার্তার আগে' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
}

async function attach(page: Page, name: string, content: string) {
  await page.getByRole('button', { name: 'File যোগ করুন' }).click();
  const chooser = page.waitForEvent('filechooser');
  await page.getByRole('button', { name: /^File — txt, csv/ }).click();
  await (await chooser).setFiles([{ name, mimeType: 'text/plain', buffer: Buffer.from(content, 'utf8') }]);
}

test.describe('composer secret warning panel (T128b)', () => {
  test('an API key blocks: no confirm, Mask replaces it locally and nothing is sent until Send', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await composer(page).fill(`এই key দিয়ে চালাও ${GROQ}`);
    await send(page).click();

    const box = panel(page);
    await expect(box).toBeVisible();
    await expect(box).toHaveAttribute('role', 'alert');
    await expect(page.getByRole('alert', { name: 'Key বা token পাওয়া গেছে — পাঠানো হয়নি' })).toBeVisible();
    await expect(box.getByRole('list', { name: 'যা পাওয়া গেছে' })).toHaveText('API key: ১');
    await expect(box.getByRole('button', { name: 'Mask করুন' })).toBeFocused();
    await expect(box.getByRole('button', { name: 'গোপন না — পাঠান' })).toHaveCount(0);
    expect(await box.innerText()).not.toContain(GROQ.slice(0, 12));
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(ctx.conversations).toEqual([]);

    await box.getByRole('button', { name: 'Mask করুন' }).click();
    await expect(box).toBeHidden();
    await expect(composer(page)).toHaveValue('এই key দিয়ে চালাও [সরানো হয়েছে]');
    await expect(composer(page)).toBeFocused();
    await expect(page.getByRole('status').filter({ hasText: '১টি অংশ সরানো হয়েছে' }).first()).toBeAttached();
    expect(ctx.turns).toEqual([]);

    await send(page).click();
    await acceptNotice(page);
    await expect.poll(() => ctx.turns.length).toBe(1);
    expect(ctx.turns[0]?.['text']).toBe('এই key দিয়ে চালাও [সরানো হয়েছে]');
    expect(ctx.turns[0]).not.toHaveProperty('secret_override');
    expect(JSON.stringify(ctx)).not.toContain(GROQ);
  });

  test('a card number can be confirmed once: the override is bound to that exact message', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await composer(page).fill(`এটা পরীক্ষার নম্বর ${CARD}`);
    await send(page).click();
    const box = panel(page);
    await expect(
      page.getByRole('alert', { name: 'গোপন তথ্য থাকতে পারে — পাঠানোর আগে দেখে নিন' }),
    ).toBeVisible();
    await expect(box.getByRole('list')).toHaveText('Card নম্বর: ১');
    await box.getByRole('button', { name: 'গোপন না — পাঠান' }).click();
    await acceptNotice(page);
    await expect.poll(() => ctx.turns.length).toBe(1);
    const override = ctx.turns[0]?.['secret_override'] as { kinds: string[]; text_sha256: string };
    expect(override.kinds).toEqual(['card_number']);
    expect(override.text_sha256).toMatch(/^[0-9a-f]{64}$/);
    // The title is derived on the device, so it is masked even when the person confirmed.
    expect(ctx.conversations[0]?.title).not.toContain('4111');
    await expect(composer(page)).toHaveValue('');
  });

  test('editing the message or a file closes the panel; Cancel and Escape keep the draft', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    const draft = `নম্বর ${CARD}`;
    await composer(page).fill(draft);
    await send(page).click();
    await expect(panel(page)).toBeVisible();
    await composer(page).press('End');
    await composer(page).pressSequentially(' ঠিক');
    await expect(panel(page)).toBeHidden();

    await send(page).click();
    await expect(panel(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(panel(page)).toBeHidden();
    await expect(composer(page)).toHaveValue(`${draft} ঠিক`);

    await send(page).click();
    await panel(page).getByRole('button', { name: 'বাতিল' }).click();
    await expect(panel(page)).toBeHidden();
    await expect(composer(page)).toBeFocused();

    await send(page).click();
    await panel(page).getByRole('button', { name: 'সম্পাদনা' }).click();
    await expect(panel(page)).toBeHidden();
    await expect(composer(page)).toBeFocused();

    await send(page).click();
    await expect(panel(page)).toBeVisible();
    await attach(page, 'note.txt', 'সাধারণ লেখা');
    await expect(panel(page)).toBeHidden();
    expect(ctx.turns).toEqual([]);
  });

  test('a key inside an attached file is found and masked in the file text before sending', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/chat');
    await attach(page, 'config.txt', `token=${GROQ}\nport=8080`);
    await expect(page.getByRole('list', { name: 'যুক্ত file' }).first().getByRole('listitem')).toHaveCount(1);
    await composer(page).fill('এই config দেখো');
    await send(page).click();
    await expect(panel(page).getByRole('list')).toHaveText('API key: ১');
    await panel(page).getByRole('button', { name: 'Mask করুন' }).click();
    await expect(composer(page)).toHaveValue('এই config দেখো');
    await send(page).click();
    await acceptNotice(page);
    await expect.poll(() => ctx.turns.length).toBe(1);
    const files = ctx.turns[0]?.['attachments'] as { text: string }[];
    expect(files[0]?.text).toContain('[সরানো হয়েছে]');
    expect(JSON.stringify(ctx.turns)).not.toContain(GROQ);
  });

  test('a server refusal opens the panel and keeps the draft; server Block has no confirm', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.next = { kind: 'secret', code: 'SECRET_BLOCKED', details: { kinds: ['bearer_token'], counts: [2] } };
    await page.goto('/chat');
    await composer(page).fill('সাধারণ প্রশ্ন');
    await send(page).click();
    await acceptNotice(page);
    await expect(panel(page)).toBeVisible();
    await expect(panel(page).getByRole('list')).toHaveText('Login token: ২');
    await expect(panel(page).getByRole('button', { name: 'গোপন না — পাঠান' })).toHaveCount(0);
    await expect(composer(page)).toHaveValue('সাধারণ প্রশ্ন');

    // Malformed details never open a panel with invented findings.
    ctx.next = {
      kind: 'secret',
      code: 'SECRET_CONFIRM_REQUIRED',
      details: { kinds: ['raw value'], counts: [1] },
    };
    await panel(page).getByRole('button', { name: 'বাতিল' }).click();
    await send(page).click();
    await expect.poll(() => ctx.turns.length).toBe(2);
    await expect(panel(page)).toBeHidden();
    await expect(composer(page)).toHaveValue('সাধারণ প্রশ্ন');
  });

  for (const theme of ['light', 'dark'] as const) {
    for (const locale of ['bn', 'en'] as const) {
      test(`360px ${locale} ${theme}: fits, full-size targets, no serious axe violations`, async ({
        page,
      }, info) => {
        await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
        await page.setViewportSize({ width: 360, height: 780 });
        await setup(page, locale, theme);
        await page.goto('/chat');
        const input = page.getByRole('textbox', { name: locale === 'bn' ? 'বার্তা' : 'Message' });
        await input.fill(`password: Dhaka2026! ${CARD}`);
        await page.getByRole('button', { name: locale === 'bn' ? 'পাঠান' : 'Send', exact: true }).click();
        const box = panel(page);
        await expect(box).toBeVisible();
        if (locale === 'en') {
          await expect(
            page.getByRole('alert', { name: 'Possible private information — check before sending' }),
          ).toBeVisible();
          await expect(box.getByRole('list', { name: 'Found' })).toContainText('Password or PIN: 1');
        }
        const tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
        const results = await new AxeBuilder({ page })
          .include('[data-testid="secret-warning"]')
          .withTags(tags)
          .analyze();
        expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual(
          [],
        );
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
        );
        expect(overflow).toBeLessThanOrEqual(0);
        // With the keyboard closed every action is visible without scrolling the panel.
        await expect(box.getByRole('button')).toHaveCount(4);
        for (const button of await box.getByRole('button').all()) {
          const b = await button.boundingBox();
          expect(b?.height ?? 0).toBeGreaterThanOrEqual(targetMin());
          await expect(button).toBeInViewport({ ratio: 1 });
        }
        // The composer stays visible below the panel.
        const panelBox = await box.boundingBox();
        const inputBox = await input.boundingBox();
        expect((panelBox?.y ?? 0) + (panelBox?.height ?? 0)).toBeLessThanOrEqual(inputBox?.y ?? 0);
        await expect(input).toBeInViewport();
        await page.screenshot({ path: info.outputPath(`secret-warning-360-${locale}-${theme}.png`) });
      });
    }
  }

  test('desktop English: block panel next to the composer', async ({ page }, info) => {
    await page.setViewportSize({ width: 1280, height: 800 });
    await setup(page, 'en', 'light');
    await page.goto('/chat');
    await page.getByRole('textbox', { name: 'Message' }).fill(`deploy with ${GROQ}`);
    await page.getByRole('button', { name: 'Send', exact: true }).click();
    await expect(page.getByRole('alert', { name: 'Key or token found — not sent' })).toBeVisible();
    await expect(panel(page).getByRole('button', { name: 'Mask' })).toBeFocused();
    await expect(panel(page).getByRole('button', { name: 'Not a secret — send' })).toHaveCount(0);
    await page.screenshot({ path: info.outputPath('secret-warning-desktop-en.png') });
  });
});
