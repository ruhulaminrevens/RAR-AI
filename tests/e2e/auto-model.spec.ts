import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fail, mockApi, modelPicker, ok, sse } from './fixtures';

const entry = (id: string, provider_id: string, label = id) => ({
  id,
  label,
  provider_id,
  input_modalities: ['text'],
  free: true,
});
const LIST = {
  models: [
    entry('openrouter/free', 'openrouter', 'Free Models Router'),
    entry('gemini-3.1-flash-lite', 'gemini', 'Gemini 3.1 Flash Lite'),
    entry('gemini-3.5-flash', 'gemini', 'Gemini 3.5 Flash'),
    entry('openai/gpt-oss-120b', 'groq'),
  ],
  checked_at: 1,
};
const TURN_ID = '00000000-0000-4000-8000-0000000000a1';

async function setup(page: Page, refusals: { status: number; code: string }[] = []) {
  const api = await mockApi(page);
  const bodies: { model_id: string; request_id: string; auto?: boolean }[] = [];
  api.handlers.set('GET /api/v1/models', (route) => ok(route, LIST));
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set('POST /api/v1/conversations', (route) => {
    const body = route.request().postDataJSON() as { id: string; title: string };
    return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
  });
  await page.route('**/api/v1/conversations/*/turns', (route) => {
    const body = route.request().postDataJSON() as { model_id: string; request_id: string; auto?: boolean };
    bodies.push(body);
    const refused = refusals.shift();
    if (refused) return fail(route, refused.status, refused.code, true);
    return sse(route, [
      ['accepted', { turn_id: TURN_ID, conversation_revision: 1 }],
      ['delta', { turn_id: TURN_ID, text: 'উত্তর এসেছে' }],
      [
        'completed',
        { turn_id: TURN_ID, conversation_revision: 2, status: 'completed', actual_model: body.model_id },
      ],
    ]);
  });
  await page.goto('/chat');
  return bodies;
}

async function send(page: Page, text: string) {
  await page.getByRole('textbox', { name: 'বার্তা' }).fill(text);
  await page.getByRole('button', { name: 'পাঠান' }).click();
  await page.getByRole('button', { name: 'বুঝেছি, পাঠান' }).click();
}

test.describe('model list and Auto (T150)', () => {
  test('the list fits the screen, works by keyboard and touch, and its focus ring is not covered', async ({
    page,
  }) => {
    await setup(page);
    const picker = modelPicker(page);
    await picker.focus();
    await page.keyboard.press('ArrowDown');
    const list = page.getByRole('listbox', { name: 'Model' });
    await expect(list).toBeVisible();
    await expect(list.getByRole('option')).toHaveCount(5);
    const box = await list.boundingBox();
    const view = page.viewportSize();
    if (!box || !view) throw new Error('the list has no box');
    expect(box.x).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width).toBeLessThanOrEqual(view.width);
    expect(box.y).toBeGreaterThanOrEqual(0);
    expect(box.width).toBeLessThanOrEqual(300);
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    expect(results.violations.map((v) => v.id)).toEqual([]);
    await page.keyboard.press('End');
    await page.keyboard.press('Enter');
    await expect(list).toBeHidden();
    await expect(picker).toHaveAttribute('data-value', 'openai/gpt-oss-120b');
    await expect(picker).toHaveText('GPT OSS 120B');
    expect(await picker.evaluate((el) => parseFloat(getComputedStyle(el).outlineOffset))).toBeLessThan(0);
    await picker.click();
    await page.getByRole('option', { name: /^Auto/ }).click();
    await expect(picker).toHaveAttribute('data-value', 'auto');
    await picker.click();
    await page.keyboard.press('Escape');
    await expect(list).toBeHidden();
  });

  test('a hard question goes to the stronger model, and a used-up provider is skipped', async ({ page }) => {
    const bodies = await setup(page, [{ status: 429, code: 'LOCAL_QUOTA' }]);
    await send(page, 'লাস্ট কত বছর আগে শীতের মধ্যে রোজা হয়েছিল');
    await expect(page.getByText('উত্তর এসেছে')).toBeVisible();
    expect(bodies.map((b) => b.model_id)).toEqual(['gemini-3.5-flash', 'openai/gpt-oss-120b']);
    expect(new Set(bodies.map((b) => b.request_id)).size).toBe(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a provider that answered 429 a moment ago is skipped with all its models (T153)', async ({
    page,
  }) => {
    const bodies = await setup(page, [{ status: 429, code: 'PROVIDER_RATE_LIMIT' }]);
    await send(page, 'লাস্ট কত বছর আগে শীতের মধ্যে রোজা হয়েছিল');
    await expect(page.getByText('উত্তর এসেছে')).toBeVisible();
    // Gemini is skipped as a whole: its Flash Lite model is not tried either.
    expect(bodies.map((b) => b.model_id)).toEqual(['gemini-3.5-flash', 'openai/gpt-oss-120b']);
    expect(bodies.every((b) => b.auto === true)).toBe(true);
    expect(new Set(bodies.map((b) => b.request_id)).size).toBe(1);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('a model picked by hand does not send the Auto flag', async ({ page }) => {
    const bodies = await setup(page);
    await modelPicker(page).click();
    await page.getByRole('option', { name: /GPT OSS 120B/ }).click();
    await send(page, 'কেমন আছেন');
    await expect(page.getByText('উত্তর এসেছে')).toBeVisible();
    expect(bodies.map((b) => [b.model_id, b.auto])).toEqual([['openai/gpt-oss-120b', undefined]]);
  });

  test('while another answer is running the message waits and then goes by itself', async ({ page }) => {
    const bodies = await setup(page, [{ status: 409, code: 'BUSY' }]);
    await send(page, 'কেমন আছেন');
    await expect(page.getByText('আগের উত্তরটা শেষ হচ্ছে। তারপর এটা নিজে থেকেই যাবে।')).toBeVisible();
    await expect(page.getByText('উত্তর এসেছে')).toBeVisible();
    expect(bodies).toHaveLength(2);
    expect(bodies[0]).toEqual(bodies[1]);
    await expect(page.getByRole('alert')).toHaveCount(0);
  });

  test('Stop ends the wait and keeps the message', async ({ page }) => {
    const bodies = await setup(page, Array(50).fill({ status: 409, code: 'BUSY' }));
    await send(page, 'কেমন আছেন');
    await expect(page.getByText(/আগের উত্তরটা শেষ হচ্ছে/)).toBeVisible();
    await page.getByRole('button', { name: 'থামান' }).click();
    await expect(page.getByText(/আগের উত্তরটা শেষ হচ্ছে/)).toBeHidden();
    await expect(page.getByRole('textbox', { name: 'বার্তা' })).toHaveValue('কেমন আছেন');
    const sent = bodies.length;
    await page.waitForTimeout(3_000);
    expect(bodies).toHaveLength(sent);
  });
});
