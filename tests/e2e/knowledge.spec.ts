/** T151 — the Knowledge section of the Memory page. Synthetic notes only. */
import { readFile } from 'node:fs/promises';
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { fail, mockApi, ok } from './fixtures';

type Note = { id: string; title: string; body: string; updated_at: number };
const LIMITS = { notes: 200, body_chars: 2000, total_chars: 200_000 };

async function setup(page: Page, notes: Note[] = [], locale = 'bn') {
  const api = await mockApi(page);
  const posts: { title: string; body: string }[][] = [];
  const state = { failWith: null as string | null };
  api.handlers.set('GET /api/v1/settings', (route) =>
    ok(route, { theme: 'light', locale, memory_enabled: true, revision: 0 }),
  );
  api.handlers.set('GET /api/v1/memories', (route) =>
    ok(route, {
      profile: null,
      notes: [],
      enabled: true,
      usage: {
        chars: 0,
        count: 0,
        limits: { notes: 100, note_chars: 500, profile_chars: 1500, total_chars: 8000 },
      },
    }),
  );
  api.handlers.set('GET /api/v1/knowledge', (route) =>
    ok(route, {
      notes: [...notes].sort((a, b) => a.title.localeCompare(b.title)),
      usage: { chars: notes.reduce((n, x) => n + x.title.length + x.body.length, 0), limits: LIMITS },
    }),
  );
  api.handlers.set('POST /api/v1/knowledge', (route) => {
    if (state.failWith) return fail(route, 409, state.failWith);
    const body = route.request().postDataJSON() as { notes: { title: string; body: string }[] };
    posts.push(body.notes);
    for (const n of body.notes) {
      const old = notes.find((x) => x.title === n.title);
      if (old) old.body = n.body;
      else notes.push({ ...n, id: crypto.randomUUID(), updated_at: 1 });
    }
    return ok(route, { saved: body.notes.length });
  });
  await page.route(/\/api\/v1\/knowledge\/[0-9a-f-]{36}$/, (route) => {
    const id = route.request().url().split('/').at(-1);
    notes.splice(
      notes.findIndex((n) => n.id === id),
      1,
    );
    return ok(route, { deleted: true });
  });
  await page.goto('/settings/memory');
  return {
    section: page.getByRole('region', { name: locale === 'bn' ? 'কাজের knowledge' : 'Knowledge' }),
    posts,
    state,
  };
}

const note = (title: string, body: string): Note => ({ id: crypto.randomUUID(), title, body, updated_at: 1 });

test('adds a file as notes, in groups of 20, and opens one', async ({ page }) => {
  const { section, posts } = await setup(page);
  const text = Array.from({ length: 23 }, (_, i) => `# Demo ${String(i).padStart(2, '0')}\nলেখা ${i}\n`).join(
    '',
  );
  await section
    .locator('input[type=file]')
    .setInputFiles({ name: 'pack.md', mimeType: 'text/markdown', buffer: Buffer.from(text) });
  await expect(section.getByText('Demo 22', { exact: true })).toBeVisible();
  expect(posts.map((p) => p.length)).toEqual([20, 3]);
  await section.getByLabel('Knowledge-এ খুঁজুন').fill('demo 07');
  await expect(section.locator('summary')).toHaveCount(1);
  await section.getByText('Demo 07', { exact: true }).click();
  await expect(section.getByText('লেখা 7', { exact: true })).toBeVisible();
});

test('writes, edits, downloads and deletes a note', async ({ page }) => {
  const { section, posts } = await setup(page, [], 'en');
  await section.getByRole('button', { name: 'New note' }).click();
  await section.getByLabel('Title').fill('Office hours');
  await section.getByLabel('Text', { exact: true }).fill('Opens at 11.');
  await section.getByRole('button', { name: 'Save' }).click();
  await section.getByText('Office hours', { exact: true }).click();
  await section.getByRole('button', { name: 'Edit' }).click();
  await section.getByLabel('Text', { exact: true }).fill('Opens at 10.');
  await section.getByRole('button', { name: 'Save' }).click();
  await expect.poll(() => posts.at(-1)).toEqual([{ title: 'Office hours', body: 'Opens at 10.' }]);

  const waiting = page.waitForEvent('download');
  await section.getByRole('button', { name: 'Download' }).click();
  const file = await waiting;
  expect(await readFile(await file.path(), 'utf8')).toBe('# Office hours\n\nOpens at 10.\n');

  await section.getByText('Office hours', { exact: true }).click();
  await section.getByRole('button', { name: 'Delete' }).click();
  await page
    .getByRole('alertdialog')
    .or(page.getByRole('dialog'))
    .getByRole('button', { name: 'Delete' })
    .click();
  await expect(section.locator('summary')).toHaveCount(0);
});

test('a new note never silently replaces one, and a full store or empty file says so', async ({ page }) => {
  const { section, posts, state } = await setup(page, [note('Demo', 'old')], 'en');
  await section.getByRole('button', { name: 'New note' }).click();
  await section.getByLabel('Title').fill(' Demo ');
  await section.getByLabel('Text', { exact: true }).fill('new');
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(section.getByText('A note with this title already exists.')).toBeVisible();
  expect(posts).toEqual([]);
  state.failWith = 'MEMORY_LIMIT';
  await section.getByLabel('Title').fill('Other');
  await section.getByRole('button', { name: 'Save' }).click();
  await expect(section.getByText('Knowledge is full. Delete or shorten a note first.')).toBeVisible();
  await expect(section.getByLabel('Text', { exact: true })).toHaveValue('new');
  await section.getByRole('button', { name: 'Cancel' }).click();
  await section
    .locator('input[type=file]')
    .setInputFiles({ name: 'empty.md', mimeType: 'text/markdown', buffer: Buffer.from('\n') });
  await expect(section.getByText('There is no text in this file.')).toBeVisible();
});

test('fits a small phone and passes the accessibility check', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const { section } = await setup(
    page,
    Array.from({ length: 8 }, (_, i) =>
      note(`Demo project ${i}`, `https://demo-${i}.example/${'long'.repeat(20)}`),
    ),
  );
  await section.getByText('Demo project 3', { exact: true }).click();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  const result = await new AxeBuilder({ page }).analyze();
  expect(result.violations).toEqual([]);
});
