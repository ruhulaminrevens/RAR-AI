import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, MODELS, mockApi, ok, turn, type MockApi } from './fixtures';

const CONV_ID = '00000000-0000-4000-8000-0000000000c1';
const LIMITS = { notes: 100, note_chars: 500, profile_chars: 1500, total_chars: 8000 };

interface Note {
  id: string;
  text: string;
  created_at: number;
  updated_at: number;
  revision: number;
}

/** Stateful synthetic memory store mirroring the Worker contract (CAS revisions, idempotent create). */
class MemoryStore {
  notes: Note[] = [];
  profile: { text: string; updated_at: number; revision: number } | null = null;
  settings = { theme: 'system', locale: 'bn', memory_enabled: true, revision: 0 };
  clock = 10;
  bodies: { key: string; body: unknown }[] = [];
  /** One-shot failure for the next matching write. */
  failNext: { key: string; status: number; code: string } | null = null;

  list() {
    const chars =
      this.notes.reduce((n, x) => n + Array.from(x.text).length, 0) +
      (this.profile ? Array.from(this.profile.text).length : 0);
    return {
      profile: this.profile,
      notes: [...this.notes].sort((a, b) => b.updated_at - a.updated_at),
      enabled: this.settings.memory_enabled,
      usage: { chars, count: this.notes.length, limits: LIMITS },
    };
  }

  private failed(route: Route, key: string) {
    if (this.failNext?.key !== key) return false;
    const { status, code } = this.failNext;
    this.failNext = null;
    void fail(route, status, code);
    return true;
  }

  install(api: MockApi, page: Page) {
    api.handlers.set('GET /api/v1/settings', (route) => ok(route, this.settings));
    api.handlers.set('PATCH /api/v1/settings', (route) => {
      const body = route.request().postDataJSON() as {
        memory_enabled: boolean;
        expected_revision: number;
      };
      this.bodies.push({ key: 'PATCH settings', body });
      if (this.failed(route, 'PATCH settings')) return;
      if (body.expected_revision !== this.settings.revision) return fail(route, 409, 'REVISION_CONFLICT');
      this.settings = {
        ...this.settings,
        memory_enabled: body.memory_enabled,
        revision: this.settings.revision + 1,
      };
      return ok(route, this.settings);
    });
    api.handlers.set('GET /api/v1/memories', (route) => ok(route, this.list()));
    api.handlers.set('POST /api/v1/memories', (route) => {
      const body = route.request().postDataJSON() as { id: string; text: string };
      this.bodies.push({ key: 'POST memories', body });
      if (this.failed(route, 'POST memories')) return;
      const existing = this.notes.find((n) => n.id === body.id);
      if (existing) return ok(route, existing);
      this.clock += 1;
      const note = {
        id: body.id,
        text: body.text,
        created_at: this.clock,
        updated_at: this.clock,
        revision: 0,
      };
      this.notes.push(note);
      return route.fulfill({ status: 201, json: { data: note } });
    });
    api.handlers.set('PUT /api/v1/memories/profile', (route) => {
      const body = route.request().postDataJSON() as { text: string; expected_revision: number };
      this.bodies.push({ key: 'PUT profile', body });
      if ((this.profile?.revision ?? 0) !== body.expected_revision)
        return fail(route, 409, 'REVISION_CONFLICT');
      this.clock += 1;
      this.profile = {
        text: body.text,
        updated_at: this.clock,
        revision: this.profile ? this.profile.revision + 1 : 0,
      };
      return ok(route, { profile: this.profile });
    });
    return page.route(/\/api\/v1\/memories\/[0-9a-f-]{36}$/, (route) => {
      const id = new URL(route.request().url()).pathname.split('/').at(-1) ?? '';
      const method = route.request().method();
      const body = route.request().postDataJSON() as { text?: string; expected_revision: number };
      this.bodies.push({ key: `${method} note`, body });
      const note = this.notes.find((n) => n.id === id);
      if (!note) return fail(route, 404, 'NOT_FOUND');
      if (note.revision !== body.expected_revision) return fail(route, 409, 'REVISION_CONFLICT');
      if (method === 'DELETE') {
        this.notes = this.notes.filter((n) => n.id !== id);
        return ok(route, { deleted: true });
      }
      this.clock += 1;
      Object.assign(note, { text: body.text, revision: note.revision + 1, updated_at: this.clock });
      return ok(route, note);
    });
  }
}

/** The Knowledge section on the same page has a file field of its own (T151). */
const notesSection = (page: Page) => page.getByRole('region', { name: 'সংরক্ষিত নোট' });

async function setup(page: Page) {
  const api = await mockApi(page);
  const store = new MemoryStore();
  await store.install(api, page);
  api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) =>
    ok(route, {
      items: [{ id: CONV_ID, title: 'বাজেট', revision: 2, created_at: 1, updated_at: 2 }],
      next_cursor: null,
    }),
  );
  api.handlers.set(`GET /api/v1/conversations/${CONV_ID}`, (route) =>
    ok(route, {
      conversation: { id: CONV_ID, title: 'বাজেট', revision: 2, created_at: 1, updated_at: 2 },
      turns: [
        turn({
          input_text: 'আমি Nabiad Distribution-এর inventory accounting দেখি। টাকা BDT-তে লিখবেন।',
          output_text: 'ঠিক আছে।',
        }),
      ],
      next_cursor: null,
    }),
  );
  return { api, store };
}

const main = (page: Page) => page.getByRole('main');

test.describe('memory UI (T78)', () => {
  test('T128c keeps drafts, offers no override and only saves after review', async ({ page }) => {
    const { store } = await setup(page);
    await page.goto('/settings/memory');
    const profile = main(page).getByRole('textbox', { name: 'আমার সম্পর্কে ও কীভাবে উত্তর দেবে' });
    const warning = page.getByTestId('secret-warning');
    await profile.fill('password: example-value');
    await main(page).getByRole('button', { name: 'Profile সংরক্ষণ' }).click();
    await expect(warning).toBeVisible();
    await expect(warning).not.toContainText('example-value');
    await expect(warning.getByText('গোপন না — পাঠান')).toHaveCount(0);
    await warning.getByText('সম্পাদনা').click();
    await expect(profile).toBeFocused();
    await expect(profile).toHaveValue('password: example-value');
    await profile.fill('');
    const note = main(page).getByRole('textbox', { name: 'নতুন নোট' });
    const add = main(page).getByRole('button', { name: 'নোট যোগ করুন' });
    await note.fill('text sk-' + 'x'.repeat(33));
    await add.click();
    await warning.getByText('Mask করুন').click();
    await expect(note).toHaveValue('text [সরানো হয়েছে]');
    expect(store.bodies).toEqual([]);
    await add.click();
    await expect(main(page).getByText('text [সরানো হয়েছে]')).toBeVisible();
    expect(store.notes).toHaveLength(1);
    await main(page).getByRole('button', { name: 'নোট বদলান' }).click();
    await main(page).getByRole('textbox', { name: 'নোট বদলান' }).fill('হিসাব নম্বর: ১২৩৪৫৬৭৮');
    await main(page).getByRole('button', { name: 'সংরক্ষণ', exact: true }).click();
    await expect(warning).toBeVisible();
    expect(store.bodies).toHaveLength(1);
  });

  test('settings tab opens the memory page; profile and notes are created, edited and deleted', async ({
    page,
  }) => {
    const { store } = await setup(page);
    await page.goto('/settings');
    await main(page).getByRole('link', { name: 'স্মৃতি', exact: true }).click();
    await expect(page).toHaveURL(/\/settings\/memory$/);
    await expect(page.getByRole('heading', { level: 1, name: 'স্মৃতি' })).toBeVisible();
    await expect(main(page).getByText('এখনো কোনো নোট নেই।')).toBeVisible();

    const profile = main(page).getByRole('textbox', { name: 'আমার সম্পর্কে ও কীভাবে উত্তর দেবে' });
    await profile.fill('আমি inventory accounting manager। বাংলায় সংক্ষেপে উত্তর দিন।');
    await main(page).getByRole('button', { name: 'Profile সংরক্ষণ' }).click();
    await expect(page.getByRole('status').filter({ hasText: 'স্মৃতিতে সংরক্ষিত হয়েছে' })).toBeVisible();
    expect(store.profile?.text).toBe('আমি inventory accounting manager। বাংলায় সংক্ষেপে উত্তর দিন।');

    await main(page).getByRole('textbox', { name: 'নতুন নোট' }).fill('টাকার অঙ্ক BDT-তে, লাখ-কোটি format-এ।');
    await main(page).getByRole('button', { name: 'নোট যোগ করুন' }).click();
    const notes = main(page).getByRole('list').last().getByRole('listitem');
    await expect(notes).toHaveCount(1);
    await expect(notes.first()).toContainText('লাখ-কোটি');
    await expect(main(page).getByRole('textbox', { name: 'নতুন নোট' })).toHaveValue('');

    await notes.first().getByRole('button', { name: 'নোট বদলান' }).click();
    const edit = notes.first().getByRole('textbox', { name: 'নোট বদলান' });
    await edit.fill('টাকার অঙ্ক BDT-তে।');
    await notes.first().getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(notes.first()).toContainText('টাকার অঙ্ক BDT-তে।');
    expect(store.bodies.find((b) => b.key === 'PATCH note')?.body).toEqual({
      text: 'টাকার অঙ্ক BDT-তে।',
      expected_revision: 0,
    });

    await notes.first().getByRole('button', { name: 'মুছুন' }).click();
    const dialog = page.getByRole('dialog', { name: 'নোট মুছবেন?' });
    await expect(dialog.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await dialog.getByRole('button', { name: 'মুছুন' }).click();
    await expect(main(page).getByText('এখনো কোনো নোট নেই।')).toBeVisible();
    expect(store.notes).toHaveLength(0);
  });

  test('the on/off switch saves memory_enabled with the current revision and keeps theme/locale', async ({
    page,
  }) => {
    const { store } = await setup(page);
    await page.goto('/settings/memory');
    const toggle = main(page).getByRole('checkbox', { name: 'নতুন বার্তায় স্মৃতি ব্যবহার করুন' });
    await expect(toggle).toBeChecked();
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    expect(store.bodies.find((b) => b.key === 'PATCH settings')?.body).toEqual({
      theme: 'system',
      locale: 'bn',
      memory_enabled: false,
      expected_revision: 0,
    });
    await toggle.press('Space');
    await expect(toggle).toBeChecked();
    expect(store.settings.revision).toBe(2);
  });

  test('a revision conflict or limit is shown and the list reloads from the server', async ({ page }) => {
    const { store } = await setup(page);
    store.notes.push({
      id: '00000000-0000-4000-8000-0000000000b1',
      text: 'পুরনো',
      created_at: 1,
      updated_at: 1,
      revision: 0,
    });
    await page.goto('/settings/memory');
    const note = main(page).getByRole('list').last().getByRole('listitem').first();
    await expect(note).toContainText('পুরনো');
    // Another device edits the note first.
    Object.assign(store.notes[0] ?? {}, { text: 'অন্য device-এর লেখা', revision: 1, updated_at: 2 });
    await note.getByRole('button', { name: 'নোট বদলান' }).click();
    await note.getByRole('textbox', { name: 'নোট বদলান' }).fill('আমার লেখা');
    await note.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(main(page).getByRole('alert')).toBeVisible();
    // The owner's unsaved edit is kept; cancelling shows the other device's text.
    await expect(note.getByRole('textbox', { name: 'নোট বদলান' })).toHaveValue('আমার লেখা');
    await note.getByRole('button', { name: 'বাতিল' }).click();
    await expect(main(page).getByText('অন্য device-এর লেখা')).toBeVisible();

    store.failNext = { key: 'POST memories', status: 409, code: 'MEMORY_LIMIT' };
    await main(page).getByRole('textbox', { name: 'নতুন নোট' }).fill('আরেকটি');
    await main(page).getByRole('button', { name: 'নোট যোগ করুন' }).click();
    await expect(main(page).getByRole('alert')).toBeVisible();
    await expect(main(page).getByRole('textbox', { name: 'নতুন নোট' })).toHaveValue('আরেকটি');
  });

  test('Save to memory from a chat turn opens an editable prefilled dialog and saves one note', async ({
    page,
  }) => {
    const { store } = await setup(page);
    await page.goto(`/chat/${CONV_ID}`);
    await expect(main(page).getByRole('link', { name: 'স্মৃতি চালু' })).toHaveAttribute(
      'href',
      '/settings/memory',
    );
    await main(page).getByRole('button', { name: 'স্মৃতিতে রাখুন' }).click();
    const dialog = page.getByRole('dialog', { name: 'স্মৃতিতে রাখবেন?' });
    const field = dialog.getByRole('textbox', { name: 'নতুন নোট' });
    await expect(field).toHaveValue(
      'আমি Nabiad Distribution-এর inventory accounting দেখি। টাকা BDT-তে লিখবেন।',
    );
    await field.fill('password: example-value');
    await dialog.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(dialog.getByTestId('secret-warning')).toBeVisible();
    expect(store.bodies).toHaveLength(0);
    await expect(field).toHaveValue('password: example-value');
    await field.fill('টাকা BDT-তে লিখবেন।');
    await dialog.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.getByRole('status').filter({ hasText: 'স্মৃতিতে সংরক্ষিত হয়েছে' })).toBeVisible();
    expect(store.notes.map((n) => n.text)).toEqual(['টাকা BDT-তে লিখবেন।']);

    // Escape cancels without a write.
    await main(page).getByRole('button', { name: 'স্মৃতিতে রাখুন' }).click();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    expect(store.notes).toHaveLength(1);
  });

  test('the indicator says off when memory is off but has notes, and is hidden when off and empty', async ({
    page,
  }) => {
    const { store } = await setup(page);
    store.settings.memory_enabled = false;
    store.notes.push({
      id: '00000000-0000-4000-8000-0000000000b1',
      text: 'নোট',
      created_at: 1,
      updated_at: 1,
      revision: 0,
    });
    await page.goto(`/chat/${CONV_ID}`);
    await expect(main(page).getByRole('link', { name: 'স্মৃতি বন্ধ' })).toBeVisible();
    store.notes = [];
    await page.reload();
    await expect(main(page).getByRole('button', { name: 'স্মৃতিতে রাখুন' })).toBeVisible();
    await expect(main(page).getByRole('link', { name: /স্মৃতি (চালু|বন্ধ)/ })).toHaveCount(0);
  });

  for (const theme of ['light', 'dark'] as const) {
    test(`memory page and dialog have no serious axe violations; 360px has no overflow (${theme})`, async ({
      page,
    }) => {
      await page.emulateMedia({ colorScheme: theme, reducedMotion: 'reduce' });
      const { store } = await setup(page);
      store.settings.theme = theme;
      store.notes.push({
        id: '00000000-0000-4000-8000-0000000000b1',
        text: 'খুব লম্বা একটি নোট যাতে https://example.invalid/very/long/path/that/should/wrap/without/overflowing আছে',
        created_at: 1,
        updated_at: 1,
        revision: 0,
      });
      await page.setViewportSize({ width: 360, height: 780 });
      await page.goto('/settings/memory');
      await expect(main(page).getByRole('list').last().getByRole('listitem')).toHaveCount(1);
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical')).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow).toBeLessThanOrEqual(0);

      await page.goto(`/chat/${CONV_ID}`);
      await main(page).getByRole('button', { name: 'স্মৃতিতে রাখুন' }).click();
      await expect(page.getByRole('dialog', { name: 'স্মৃতিতে রাখবেন?' })).toBeVisible();
      const dialogResults = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        dialogResults.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
      ).toEqual([]);
    });
  }
});

async function saveFromTurn(page: Page) {
  await page.goto(`/chat/${CONV_ID}`);
  await main(page).getByRole('button', { name: 'স্মৃতিতে রাখুন' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'সংরক্ষণ' }).click();
  await expect(main(page).getByRole('link', { name: 'স্মৃতি দেখুন' })).toBeVisible();
}

test('Undo is explicit and deletes only the new note, keeping the chat', async ({ page }) => {
  const { store } = await setup(page);
  await saveFromTurn(page);
  const undo = main(page).getByRole('button', { name: 'সেভ ফিরিয়ে নিন' });
  await undo.click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(store.notes).toHaveLength(1);
  await undo.click();
  await page.getByRole('dialog').getByRole('button', { name: 'মুছুন' }).click();
  await expect(main(page).getByText('নোট মুছে ফেলা হয়েছে')).toBeVisible();
  expect(store.notes).toHaveLength(0);
  await expect(main(page).getByText('ঠিক আছে।')).toBeVisible();
});
test('Undo cannot overwrite a newer revision from a second device', async ({ page }) => {
  const { store } = await setup(page);
  await saveFromTurn(page);
  Object.assign(store.notes[0] ?? {}, { revision: 1, text: 'Updated elsewhere' });
  await main(page).getByRole('button', { name: 'সেভ ফিরিয়ে নিন' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'মুছুন' }).click();
  await expect(main(page).getByText(/অন্য ডিভাইসে নোটটি/)).toBeVisible();
  await main(page).getByRole('link', { name: 'স্মৃতি দেখুন' }).click();
  await expect(main(page).getByText('Updated elsewhere')).toBeVisible();
});
test('an idempotent replay has review but no undo', async ({ page }) => {
  const { api } = await setup(page);
  api.handlers.set('POST /api/v1/memories', (route) =>
    ok(route, { ...(route.request().postDataJSON() as Note), revision: 0 }),
  );
  await saveFromTurn(page);
  await expect(main(page).getByRole('button', { name: 'সেভ ফিরিয়ে নিন' })).toHaveCount(0);
});
test('reconnect refreshes searchable memory without replacing an unsaved profile', async ({ page }) => {
  const { store } = await setup(page);
  await page.goto('/settings/memory');
  await expect(main(page).getByText('এখনো কোনো নোট নেই।')).toBeVisible();
  const profile = main(page).getByRole('textbox', { name: 'আমার সম্পর্কে ও কীভাবে উত্তর দেবে' });
  await profile.fill('Draft');
  store.notes.push({ id: CONV_ID, text: 'Niramoy হিসাব', created_at: 1, updated_at: 1, revision: 0 });
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(profile).toHaveValue('Draft');
  await main(page).getByRole('button', { name: 'বাতিল' }).click();
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  const search = main(page).getByRole('searchbox');
  await search.fill('missing');
  await expect(main(page).getByText('মিল আছে এমন নোট পাওয়া যায়নি।')).toBeVisible();
  await search.fill('niramoy');
  await expect(main(page).getByText('Niramoy হিসাব')).toBeVisible();
});
test('memory refresh updates the switch and ignores changes while a note is being edited', async ({
  page,
}) => {
  const { store } = await setup(page);
  store.notes.push({ id: CONV_ID, text: 'Blue', created_at: 1, updated_at: 1, revision: 0 });
  await page.goto('/settings/memory');
  await main(page).getByRole('button', { name: 'নোট বদলান' }).click();
  const edit = main(page).getByRole('textbox', { name: 'নোট বদলান' });
  await edit.fill('Local draft');
  Object.assign(store.notes[0] ?? {}, { text: 'Amber', revision: 1 });
  Object.assign(store.settings, { memory_enabled: false, revision: 1 });
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(edit).toHaveValue('Local draft');
  await main(page).getByRole('button', { name: 'বাতিল' }).click();
  await main(page).getByRole('button', { name: 'স্মৃতি রিফ্রেশ করুন' }).click();
  await expect(main(page).getByText('Amber')).toBeVisible();
  await expect(main(page).getByRole('checkbox')).not.toBeChecked();
});

test('personal documents stay local until a reviewed passage is saved', async ({ page }) => {
  const { store } = await setup(page);
  await page.goto('/settings/memory');
  const select = page.waitForEvent('filechooser');
  await main(page).getByRole('button', { name: 'ফাইল থেকে তথ্য খুঁজুন' }).click();
  await (
    await select
  ).setFiles({
    name: 'guide.txt',
    mimeType: 'text/plain',
    buffer: Buffer.from('Unrelated '.repeat(55) + 'বাংলা DemoTerm'),
  });
  const search = main(page).getByRole('searchbox', { name: 'ফাইলের লেখায় খুঁজুন' });
  await search.fill('DEMOTERM');
  await expect(main(page).getByRole('blockquote')).toContainText('বাংলা DemoTerm');
  await main(page).getByRole('button', { name: 'নোটের খসড়া দেখুন' }).click();
  const draft = main(page).getByRole('textbox', { name: 'নতুন নোট' });
  await expect(draft).toHaveValue(/^\[guide\.txt · #2\] .*DemoTerm$/);
  await main(page).getByRole('button', { name: 'ফাইল বন্ধ করুন' }).click();
  await expect(search).toHaveCount(0);
  expect(store.bodies).toHaveLength(0);
  await draft.fill('[guide.txt · #2] বাংলা DemoTerm');
  await main(page).getByRole('button', { name: 'নোট যোগ করুন' }).click();
  await expect(main(page).getByText('[guide.txt · #2] বাংলা DemoTerm', { exact: true })).toBeVisible();
  expect(store.notes.map((n) => n.text)).toEqual(['[guide.txt · #2] বাংলা DemoTerm']);
});
test('file text is inert, does not overwrite drafts and cannot bypass the memory guard', async ({ page }) => {
  const { store } = await setup(page);
  await page.goto('/settings/memory');
  const draft = main(page).getByRole('textbox', { name: 'নতুন নোট' });
  await draft.fill('Keep this');
  await notesSection(page)
    .locator('input[type=file]')
    .setInputFiles({
      name: 'demo.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('password: example-value'),
    });
  await expect(main(page).getByRole('blockquote')).toContainText('password: example-value');
  const review = main(page).getByRole('button', { name: 'নোটের খসড়া দেখুন' });
  await expect(review).toHaveCount(0);
  await expect(draft).toHaveValue('Keep this');
  await draft.fill('');
  await review.click();
  await main(page).getByRole('button', { name: 'নোট যোগ করুন' }).click();
  await expect(main(page).getByTestId('secret-warning')).toBeVisible();
  expect(store.bodies).toHaveLength(0);
});

test('document review skips long blank spans and keeps a bounded Unicode draft', async ({ page }) => {
  const { store } = await setup(page);
  await page.goto('/settings/memory');
  await notesSection(page)
    .locator('input[type=file]')
    .setInputFiles({
      name: '📗'.repeat(115) + '.txt',
      mimeType: 'text/plain',
      buffer: Buffer.from('Start' + ' '.repeat(900) + 'বাংলা'.repeat(62)),
    });
  await main(page).getByRole('searchbox', { name: 'ফাইলের লেখায় খুঁজুন' }).fill('বাংলা');
  await main(page).getByRole('button', { name: 'নোটের খসড়া দেখুন' }).click();
  const draft = await main(page).getByRole('textbox', { name: 'নতুন নোট' }).inputValue();
  expect(draft).toMatch(/^\[📗+… · #2\] (বাংলা)+$/u);
  expect(draft.length).toBeLessThanOrEqual(500);
  expect(store.bodies).toHaveLength(0);
});

test('a reviewed CSV passage survives a lost response without a second insert', async ({ page }) => {
  const { store, api } = await setup(page);
  const post = api.handlers.get('POST /api/v1/memories');
  let first = true;
  api.handlers.set('POST /api/v1/memories', (route) => {
    if (!first && post) return post(route);
    first = false;
    const body = route.request().postDataJSON() as { id: string; text: string };
    store.notes.push({ ...body, created_at: 1, updated_at: 1, revision: 0 });
    return route.abort();
  });
  await page.goto('/settings/memory');
  await notesSection(page)
    .locator('input[type=file]')
    .setInputFiles({
      name: 'demo.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('example,colour\nfield,blue'),
    });
  await main(page).getByRole('button', { name: 'নোটের খসড়া দেখুন' }).click();
  const save = main(page).getByRole('button', { name: 'নোট যোগ করুন' });
  await save.click();
  await expect(main(page).getByRole('alert')).toBeVisible();
  await save.click();
  await expect(main(page).getByRole('textbox', { name: 'নতুন নোট' })).toHaveValue('');
  expect(store.notes).toHaveLength(1);
  expect(store.notes[0]?.text).toContain('field,blue');
});

test('invalid PDF cannot create a draft and allows a second file selection', async ({ page }) => {
  const { store } = await setup(page);
  await page.goto('/settings/memory');
  const picker = notesSection(page).locator('input[type=file]');
  await picker.setInputFiles({
    name: 'bad.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from('not a PDF'),
  });
  await expect(main(page).getByRole('alert')).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'নোটের খসড়া দেখুন' })).toHaveCount(0);
  await picker.setInputFiles({
    name: 'guide.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from('Demo note'),
  });
  await expect(main(page).getByRole('blockquote')).toContainText('Demo note');
  expect(store.bodies).toHaveLength(0);
});
