import { expect, test, type Page } from '@playwright/test';
import { MODELS, mockApi, ok, turn } from './fixtures';

async function openChat(page: Page, output: string, local = true) {
  const api = await mockApi(page);
  const id = '00000000-0000-4000-8000-0000000000c1';
  const conversation = { id, title: 'Voice', revision: 2, created_at: 1, updated_at: 2 };
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) =>
    ok(route, { items: [conversation], next_cursor: null }),
  );
  api.handlers.set('GET /api/v1/conversations/' + id, (route) =>
    ok(route, { conversation, turns: [turn({ output_text: output })], next_cursor: null }),
  );
  await page.addInitScript((localService) => {
    const calls: string[] = [];
    let current: { onend: () => void } | undefined;
    Object.assign(window, { activity: calls, finish: () => current?.onend() });
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        getVoices: () => [
          { localService: false, lang: 'bn-BD' },
          { localService, lang: 'bn-BD' },
          { localService, lang: 'en-US' },
        ],
        speak: (item: SpeechSynthesisUtterance) => {
          calls.push([item.voice?.localService, item.lang, item.text].join('|'));
          current = item as unknown as { onend: () => void };
        },
        cancel: () => calls.push('stop'),
      },
    });
    Object.defineProperty(window, 'SpeechSynthesisUtterance', {
      value: class {
        constructor(public text: string) {}
      },
    });
    Object.defineProperty(window, 'SpeechRecognition', {
      value: class {
        onend?: () => void;
        start() {}
        stop() {
          this.onend?.();
        }
        abort() {}
      },
    });
    localStorage.setItem('rar-ai:dictation-notice-v1', '1');
  }, local);
  await page.goto('/chat/' + id);
  const read = page.getByRole('button', { name: 'উত্তর পড়ে শোনান' });
  await expect(read).toBeVisible();
  const log = () => page.evaluate(() => (window as unknown as { activity: string[] }).activity);
  expect(await log()).toEqual([]);
  await read.click();
  return { log, api, read };
}

test('Bangla local voice reads only visible answer and stops on request', async ({ page }) => {
  const { log, api } = await openChat(page, '**আজকের** [হিসাব](https://example.org/private)');
  expect(await log()).toEqual(['true|bn-BD|আজকের হিসাব']);
  await page.getByRole('button', { name: 'পড়া বন্ধ করুন' }).click();
  expect(await log()).toEqual(['true|bn-BD|আজকের হিসাব', 'stop']);
  expect(api.calls.some((key) => key.startsWith('POST'))).toBe(false);
});
test('no remote voice fallback, answer remains visible', async ({ page }) => {
  const { log } = await openChat(page, 'আমার উত্তর', false);
  await expect(page.getByText(/ডিভাইসের কণ্ঠ/)).toBeVisible();
  await expect(page.getByText('আমার উত্তর', { exact: true })).toBeVisible();
  expect(await log()).toEqual([]);
});
test('dictation stops a long English reply and ignores late speech callbacks', async ({ page }) => {
  const { log, read } = await openChat(page, 'Another sentence. '.repeat(25));
  expect((await log())[0]).toMatch(/^true\|en-US\|Another/);
  await page.getByRole('button', { name: 'কথা বলে লিখুন' }).click();
  await expect(read).toBeHidden();
  await page.evaluate(() => (window as unknown as { finish: () => void }).finish());
  expect(await log()).toHaveLength(2);
  expect((await log())[1]).toBe('stop');
  await page.getByRole('button', { name: 'শোনা বন্ধ করুন' }).click();
  await expect(read).toBeVisible();
});

test('one chunk plays at a time and pagehide cancels the rest', async ({ page }) => {
  const { log } = await openChat(page, 'Sentence. '.repeat(90));
  expect(await log()).toHaveLength(1);
  await page.evaluate(() => (window as unknown as { finish: () => void }).finish());
  expect(await log()).toHaveLength(2);
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.evaluate(() => (window as unknown as { finish: () => void }).finish());
  expect(await log()).toHaveLength(3);
  expect((await log())[2]).toBe('stop');
});
