import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { MODELS, mockApi, ok, targetMin } from './fixtures';

/**
 * Replaces the browser's speech recognition with a scripted fake so no audio,
 * microphone or vendor service is involved. window.__speech drives events.
 */
const FAKE_SPEECH = () => {
  interface Fake {
    lang: string;
    continuous: boolean;
    interimResults: boolean;
    onresult: ((e: unknown) => void) | null;
    onerror: ((e: unknown) => void) | null;
    onend: (() => void) | null;
  }
  const state = { started: 0, last: null as Fake | null, langs: [] as string[] };
  class FakeRecognition {
    lang = '';
    continuous = false;
    interimResults = false;
    maxAlternatives = 1;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: unknown) => void) | null = null;
    onend: (() => void) | null = null;
    start() {
      state.started += 1;
      state.last = this;
      state.langs.push(this.lang);
    }
    stop() {
      setTimeout(() => this.onend?.(), 0);
    }
    abort() {
      setTimeout(() => this.onend?.(), 0);
    }
  }
  const w = window as unknown as Record<string, unknown>;
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    Object.defineProperty(window, name, { value: FakeRecognition, configurable: true, writable: true });
  }
  w.__speech = {
    state,
    emit(results: [string, boolean][]) {
      state.last?.onresult?.({
        resultIndex: 0,
        results: results.map(([transcript, isFinal]) => ({ isFinal, 0: { transcript } })),
      });
    },
    error(code: string) {
      state.last?.onerror?.({ error: code });
      setTimeout(() => state.last?.onend?.(), 0);
    },
  };
};

const NO_SPEECH = () => {
  const w = window as unknown as Record<string, unknown>;
  for (const name of ['SpeechRecognition', 'webkitSpeechRecognition']) {
    Object.defineProperty(window, name, { value: undefined, configurable: true, writable: true });
  }
  void w;
};

/** Uncaught page errors (e.g. a browser API called with the wrong `this`) fail the test. */
let pageErrors: string[] = [];

async function setup(page: Page, script: () => void = FAKE_SPEECH, locale = 'bn') {
  pageErrors = [];
  page.on('pageerror', (e) => pageErrors.push(e.message));
  await page.addInitScript(script);
  const api = await mockApi(page, { theme: 'system', locale, memory_enabled: true, revision: 0 });
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  await page.goto('/chat');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  return api;
}

const composer = (page: Page) => page.getByRole('textbox', { name: 'বার্তা' });
const mic = (page: Page) => page.getByRole('button', { name: 'কথা বলে লিখুন' });
/** With text in the box the button sends, so talking needs press and hold. */
const hold = (page: Page, name = 'পাঠান') => page.getByRole('button', { name }).click({ delay: 500 });
const stopMic = (page: Page) => page.getByRole('button', { name: 'শোনা বন্ধ করুন' });
const emit = (page: Page, results: [string, boolean][]) =>
  page.evaluate(
    (r) => (window as unknown as { __speech: { emit: (x: unknown) => void } }).__speech.emit(r),
    results,
  );
const started = (page: Page) =>
  page.evaluate(
    () => (window as unknown as { __speech: { state: { started: number } } }).__speech.state.started,
  );

async function acceptNotice(page: Page) {
  const dialog = page.getByRole('dialog', { name: 'কথা বলে লেখা' });
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('RAR-AI কোনো audio রাখে না');
  await dialog.getByRole('button', { name: 'বুঝেছি, শুরু করুন' }).click();
}

test.describe('voice dictation (T79)', () => {
  test.afterEach(() => expect(pageErrors).toEqual([]));

  test('browsers without speech recognition show no mic control', async ({ page }) => {
    await setup(page, NO_SPEECH);
    await expect(composer(page)).toBeVisible();
    await expect(mic(page)).toHaveCount(0);
  });

  test('first use explains vendor processing; Cancel starts nothing; accepting starts bn-BD once', async ({
    page,
  }) => {
    await setup(page);
    await mic(page).click();
    const dialog = page.getByRole('dialog', { name: 'কথা বলে লেখা' });
    await dialog.getByRole('button', { name: 'বাতিল' }).click();
    await expect(dialog).toBeHidden();
    expect(await started(page)).toBe(0);

    await mic(page).click();
    await acceptNotice(page);
    await expect(stopMic(page)).toHaveAttribute('aria-pressed', 'true');
    expect(await started(page)).toBe(1);
    expect(
      await page.evaluate(
        () => (window as unknown as { __speech: { state: { langs: string[] } } }).__speech.state.langs,
      ),
    ).toEqual(['bn-BD']);
    await stopMic(page).click();
    await expect(mic(page)).toHaveAttribute('aria-pressed', 'false');

    // Acknowledged on this device: the next start needs no dialog.
    await page.reload();
    await mic(page).click();
    await expect(page.getByRole('dialog', { name: 'কথা বলে লেখা' })).toBeHidden();
    await expect(stopMic(page)).toBeVisible();
  });

  test('recognised text goes in at the caret, interim text is shown, nothing is sent automatically', async ({
    page,
  }) => {
    const api = await setup(page);
    await composer(page).fill('মোট টাকা');
    await composer(page).evaluate((el: HTMLTextAreaElement) => el.setSelectionRange(3, 3));
    await hold(page);
    await acceptNotice(page);
    await expect(page.getByPlaceholder('শুনছি…')).toBeVisible();
    await expect(page.getByRole('button', { name: 'পাঠান' })).toHaveCount(0);
    await expect(composer(page)).toHaveAttribute('readonly', '');

    await emit(page, [['গতকালের', false]]);
    await expect(composer(page)).toHaveValue('মোট গতকালের টাকা');
    await emit(page, [
      ['গতকালের বিক্রি', true],
      ['কত', false],
    ]);
    await expect(composer(page)).toHaveValue('মোট গতকালের বিক্রি কত টাকা');
    await stopMic(page).click();

    // The unfinished guess ("কত") is dropped; the final words stay and the caret follows them.
    await expect(composer(page)).toHaveValue('মোট গতকালের বিক্রি টাকা');
    await expect(composer(page)).toBeFocused();
    expect(await composer(page).evaluate((el: HTMLTextAreaElement) => el.selectionStart)).toBe(18);
    await expect(composer(page)).not.toHaveAttribute('readonly', '');
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();
    expect(api.calls.filter((c) => c.startsWith('POST'))).toEqual([]);
  });

  test('an English app still listens in Bangla; one tap switches, drops the wrong words and is remembered', async ({
    page,
  }) => {
    // Owner report 2026-12-22: English UI turned Bangla speech into unrelated English words.
    await setup(page, FAKE_SPEECH, 'en');
    const langs = () =>
      page.evaluate(
        () => (window as unknown as { __speech: { state: { langs: string[] } } }).__speech.state.langs,
      );
    const box = page.getByRole('textbox', { name: 'Message' });
    await box.fill('Note:');
    await hold(page, 'Send');
    await page.getByRole('button', { name: 'Got it, start' }).click();
    await expect(page.getByText('Listening in Bangla', { exact: false })).toBeVisible();
    expect(await langs()).toEqual(['bn-BD']);

    await emit(page, [['গুড মর্নিং', true]]);
    await expect(box).toHaveValue('Note: গুড মর্নিং');
    await page.getByRole('button', { name: 'English', exact: true }).click();
    await expect(page.getByText('Listening in English', { exact: false })).toBeVisible();
    await expect(box).toHaveValue('Note:');
    await expect.poll(langs).toEqual(['bn-BD', 'en-US']);
    await emit(page, [['good morning', true]]);
    await page.getByRole('button', { name: 'Stop dictation' }).click();
    await expect(box).toHaveValue('Note: good morning');

    await page.reload();
    await page.getByRole('button', { name: 'Dictate', exact: true }).click();
    await expect(page.getByRole('button', { name: 'English', exact: true })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    expect(await langs()).toEqual(['en-US']);
  });

  test('a tap that stops listening never sends, even if the browser ends at once', async ({ page }) => {
    await page.addInitScript(() => localStorage.setItem('rar-ai:dictation-notice-v1', '1'));
    const api = await setup(page);
    await page.evaluate(() => {
      const w = window as unknown as { SpeechRecognition: { prototype: { stop: () => void } } };
      w.SpeechRecognition.prototype.stop = function (this: { onend?: () => void }) {
        this.onend?.();
      };
    });
    await mic(page).click();
    await emit(page, [['আজকের বিক্রি', true]]);
    await stopMic(page).click();
    await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();
    await expect(composer(page)).toHaveValue('আজকের বিক্রি');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    expect(api.calls.filter((c) => c.startsWith('POST'))).toEqual([]);
  });

  test('holding the button talks, releasing stops without sending, and the next press sends', async ({
    page,
  }) => {
    await page.addInitScript(() => localStorage.setItem('rar-ai:dictation-notice-v1', '1'));
    const api = await setup(page);
    const height = async () => (await page.locator('form').last().boundingBox())?.height ?? 0;
    const idle = await height();
    await mic(page).hover();
    await page.mouse.down();
    await expect(stopMic(page)).toBeVisible();
    expect(await height()).toBeLessThanOrEqual(idle); // listening needs no extra room
    await emit(page, [['আজকের বিক্রি', true]]);
    await page.mouse.up();
    const send = page.getByRole('button', { name: 'পাঠান' });
    await expect(send).toBeEnabled();
    await expect(composer(page)).toHaveValue('আজকের বিক্রি');
    expect(api.calls.filter((c) => c.startsWith('POST'))).toEqual([]);

    // Holding Send adds more at the caret.
    await send.hover();
    await page.mouse.down();
    await expect(stopMic(page)).toBeVisible();
    await emit(page, [['কত', true]]);
    await page.mouse.up();
    await expect(composer(page)).toHaveValue('আজকের বিক্রি কত');
    expect(await started(page)).toBe(2);
    await send.click();
    await expect(page.getByRole('dialog')).toBeVisible(); // first-send provider notice
    expect(await started(page)).toBe(2);
  });

  for (const [code, message] of [
    ['not-allowed', 'Microphone-এর অনুমতি নেই'],
    ['no-speech', 'কোনো কথা শোনা যায়নি'],
    ['network', 'Speech service-এ পৌঁছানো যায়নি'],
    ['audio-capture', 'কোনো microphone পাওয়া যায়নি'],
    ['language-not-supported', 'নির্বাচিত ভাষায় কথা চিনতে পারে না'],
  ] as const) {
    test(`${code} shows a specific message and keeps the draft`, async ({ page }) => {
      await setup(page);
      await composer(page).fill('খসড়া');
      await hold(page);
      await acceptNotice(page);
      await page.evaluate(
        (c) => (window as unknown as { __speech: { error: (x: string) => void } }).__speech.error(c),
        code,
      );
      const alert = page.getByRole('alert').filter({ hasText: message });
      await expect(alert).toBeVisible();
      await expect(composer(page)).toHaveValue('খসড়া');
      await expect(page.getByRole('button', { name: 'পাঠান' })).toBeEnabled();
      const describedBy = (await composer(page).getAttribute('aria-describedby')) ?? '';
      const alertId = (await alert.getAttribute('id')) ?? 'missing';
      expect(describedBy.split(' ')).toContain(alertId);
    });
  }

  test('listening state and notice dialog have no serious axe violations; 360px row fits', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 360, height: 760 });
    await setup(page);
    await mic(page).click();
    await expect(page.getByRole('dialog', { name: 'কথা বলে লেখা' })).toBeVisible();
    const tags = ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'];
    const serious = (r: { violations: { impact?: string | null }[] }) =>
      r.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious(await new AxeBuilder({ page }).withTags(tags).analyze())).toEqual([]);
    await acceptNotice(page);
    await expect(stopMic(page)).toBeVisible();
    expect(serious(await new AxeBuilder({ page }).withTags(tags).analyze())).toEqual([]);
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
    );
    expect(overflow).toBeLessThanOrEqual(0);
    for (const name of ['শোনা বন্ধ করুন', 'বাংলা', 'English']) {
      const box = await page.getByRole('button', { name }).boundingBox();
      expect(box?.width ?? 0).toBeGreaterThanOrEqual(targetMin());
      expect(box?.height ?? 0).toBeGreaterThanOrEqual(targetMin());
    }
  });
});
