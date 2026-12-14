import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, mockApi, ok, type MockApi } from './fixtures';

/**
 * T42 — pairing confirmation, computers and permissions UI (docs/03_UI_Spec.md
 * PairDeviceDialog, DeviceCard, WorkspaceGrant, DomainGrant; docs/02_AppFlow.md F10/F11).
 * Mock API, synthetic data only.
 */

const DEV = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const DEV2 = '0d0d0d0d-0d0d-4d0d-8d0d-000000000002';
const HANDLE = 'ABCDEFGHJKMNPQRSTVWXYZ2345'.slice(0, 26);
const HASH = 'b'.repeat(64);

function device(id: string, name: string, over: Record<string, unknown> = {}) {
  return {
    id,
    name,
    platform: 'windows',
    status: 'active',
    revision: 2,
    workspaces: [
      { id: 'ws-accounts', label: 'হিসাব' },
      { id: 'ws-reports', label: 'রিপোর্ট' },
    ],
    local_stop: false,
    last_seen_at: Date.now(),
    created_at: 1,
    revoked_at: null,
    // Fields a server must never send; the UI must not render anything it does not know.
    credential_hash: 'c'.repeat(64),
    root: 'C:\\Users\\owner\\Documents',
    ...over,
  };
}

function bundle(over: Record<string, unknown> = {}) {
  return {
    device_id: DEV,
    device_revision: 2,
    status: 'active',
    revision: 5,
    local_revision: 1,
    device_local_revision: 1,
    rules: {
      schema_version: 1,
      workspaces: [{ id: 'ws-accounts', read: ['', 'বিক্রি'], write_new: [] }],
      web_origins: ['https://www.bb.org.bd'],
      recipes: [],
      providers: ['openrouter'],
      data_categories: ['file_names'],
    },
    manifest: {
      workspaces: [
        { id: 'ws-accounts', label: 'হিসাব' },
        { id: 'ws-reports', label: 'রিপোর্ট' },
      ],
      tools: ['files.list', 'files.read_text', 'files.write_new', 'web.read_public'],
    },
    pending_manifest: null,
    updated_at: Date.UTC(2026, 10, 7, 9),
    ...over,
  };
}

interface Ctx {
  api: MockApi;
  bodies: { key: string; body: unknown }[];
  state: { policy: ReturnType<typeof bundle>; devices: ReturnType<typeof device>[] };
}

async function setup(page: Page): Promise<Ctx> {
  const api = await mockApi(page);
  const bodies: Ctx['bodies'] = [];
  const state = {
    policy: bundle(),
    devices: [
      device(DEV, 'অফিস PC'),
      device(DEV2, 'বাসার PC', { last_seen_at: null, local_stop: true }),
      device('0d0d0d0d-0d0d-4d0d-8d0d-000000000003', 'পুরোনো PC', { status: 'revoked', revoked_at: 5 }),
    ],
  };
  const record = (route: Route) => {
    const req = route.request();
    const body = req.postDataJSON() as unknown;
    bodies.push({ key: `${req.method()} ${new URL(req.url()).pathname}`, body });
    return body as Record<string, unknown>;
  };
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set('GET /api/v1/devices', (route) => ok(route, { items: state.devices }));
  api.handlers.set(`GET /api/v1/pairing/${HANDLE}`, (route) =>
    ok(route, {
      pairing_id: HANDLE,
      device_name: 'নতুন ল্যাপটপ',
      fingerprint: 'K7QX2M3P',
      expires_at: Date.now() + 300_000,
    }),
  );
  api.handlers.set(`POST /api/v1/pairing/${HANDLE}/confirm`, (route) => {
    record(route);
    state.devices = [...state.devices, device('0d0d0d0d-0d0d-4d0d-8d0d-000000000004', 'নতুন ল্যাপটপ')];
    return ok(route, { confirmed: true });
  });
  api.handlers.set(`POST /api/v1/pairing/${HANDLE}/reject`, (route) => {
    record(route);
    return ok(route, { rejected: true });
  });
  api.handlers.set(`DELETE /api/v1/devices/${DEV}`, (route) => {
    record(route);
    state.devices = state.devices.map((d) => (d.id === DEV ? { ...d, status: 'revoked' } : d));
    return ok(route, { revoked: true });
  });
  api.handlers.set(`GET /api/v1/devices/${DEV}/policy`, (route) => ok(route, state.policy));
  api.handlers.set(`PATCH /api/v1/devices/${DEV}/policy`, (route) => {
    const body = record(route);
    if (body.expected_revision !== state.policy.revision) return fail(route, 409, 'REVISION_CONFLICT');
    state.policy = bundle({ revision: state.policy.revision + 1, rules: body.rules });
    return ok(route, { revision: state.policy.revision, rules: body.rules });
  });
  api.handlers.set(`POST /api/v1/devices/${DEV}/manifest/accept`, (route) => {
    record(route);
    state.policy = bundle({ revision: 6, device_revision: 3 });
    return ok(route, { accepted: true, policy_revision: 6 });
  });
  return { api, bodies, state };
}

test.describe('pairing and computers (T42)', () => {
  test('pairing: the code is normalized, name and check code are shown to compare, Confirm sends them', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/devices');
    const code = page.getByRole('textbox', { name: 'কম্পিউটারে দেখানো pairing code' });
    await code.fill('not a code');
    await page.getByRole('button', { name: 'খুঁজুন', exact: true }).click();
    await expect(page.getByText('এটা pairing code নয়। কম্পিউটারে আবার দেখুন।')).toBeVisible();
    expect(ctx.api.calls.filter((c) => c.includes('/pairing/'))).toEqual([]);

    await code.fill(
      HANDLE.toLowerCase()
        .match(/.{1,5}/g)
        ?.join('-') ?? '',
    );
    await page.getByRole('button', { name: 'খুঁজুন', exact: true }).click();
    const compare = page.getByRole('region', { name: 'নিশ্চিত করার আগে মিলিয়ে দেখুন' });
    await expect(compare).toContainText('নতুন ল্যাপটপ');
    await expect(compare).toContainText('K7QX-2M3P');
    await compare.getByRole('button', { name: 'এই কম্পিউটার নিশ্চিত করুন' }).click();
    await expect(page.getByText(/নিশ্চিত হয়েছে/)).toBeVisible();
    expect(ctx.bodies.find((b) => b.key.endsWith('/confirm'))?.body).toEqual({
      device_name: 'নতুন ল্যাপটপ',
      fingerprint: 'K7QX2M3P',
    });
    await expect(page.getByText('নতুন ল্যাপটপ').first()).toBeVisible();
  });

  test('pairing: expired code, refusing a pairing and the computer limit are explained', async ({ page }) => {
    const ctx = await setup(page);
    await page.goto('/devices');
    const code = page.getByRole('textbox', { name: 'কম্পিউটারে দেখানো pairing code' });
    ctx.api.handlers.set(`GET /api/v1/pairing/${HANDLE}`, (route) => fail(route, 404, 'NOT_FOUND'));
    await code.fill(HANDLE);
    await page.getByRole('button', { name: 'খুঁজুন', exact: true }).click();
    await expect(page.getByText(/হয়তো মেয়াদ \(৫ মিনিট\) শেষ/)).toBeVisible();

    ctx.api.handlers.set(`GET /api/v1/pairing/${HANDLE}`, (route) =>
      ok(route, {
        pairing_id: HANDLE,
        device_name: 'অচেনা PC',
        fingerprint: 'K7QX2M3P',
        expires_at: Date.now() + 300_000,
      }),
    );
    await page.getByRole('button', { name: 'খুঁজুন', exact: true }).click();
    await page.getByRole('button', { name: 'এটা আমার কম্পিউটার নয়' }).click();
    await expect(page.getByText(/Pairing বাতিল/)).toBeVisible();
    expect(ctx.bodies.find((b) => b.key.endsWith('/reject'))?.body).toEqual({});

    ctx.api.handlers.set(`POST /api/v1/pairing/${HANDLE}/confirm`, (route) =>
      fail(route, 409, 'DEVICE_LIMIT'),
    );
    await code.fill(HANDLE);
    await page.getByRole('button', { name: 'খুঁজুন', exact: true }).click();
    await page.getByRole('button', { name: 'এই কম্পিউটার নিশ্চিত করুন' }).click();
    await expect(page.getByText('সর্বোচ্চ ৩টি কম্পিউটার যুক্ত করা যায়। আগে একটা সরান।')).toBeVisible();
  });

  test('computers: connectivity, emergency stop, offered folders; remove asks first; nothing secret is shown', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/devices');
    const list = page.getByRole('list').filter({ hasText: 'অফিস PC' }).first();
    await expect(list).toContainText('যে ফোল্ডার দেয়: হিসাব, রিপোর্ট');
    await expect(list.getByText('online')).toBeVisible();
    await expect(page.getByText('এই কম্পিউটারে emergency stop চালু।')).toBeVisible();
    await expect(page.getByText('সরানো হয়েছে').first()).toBeVisible();
    const text = await page.locator('main').innerText();
    for (const secret of ['cccccccc', 'C:\\Users', 'rard_', 'rarp_']) expect(text).not.toContain(secret);

    await page.getByRole('button', { name: 'অফিস PC সরান' }).click();
    const dialog = page.getByRole('dialog', { name: 'অফিস PC সরাবেন?' });
    await expect(dialog).toContainText('নতুন করে যুক্ত করতে হবে');
    await expect(dialog.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await dialog.getByRole('button', { name: 'সরান' }).click();
    await expect(page.getByText('অফিস PC সরানো হয়েছে।')).toBeVisible();
    expect(ctx.bodies.find((b) => b.key === `DELETE /api/v1/devices/${DEV}`)?.body).toEqual({
      expected_revision: 2,
    });
  });

  test('a member cannot open computers', async ({ page }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম' }),
    );
    await page.goto('/devices');
    await expect(page.getByRole('heading', { name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    expect(ctx.api.calls.filter((c) => c.includes('/api/v1/devices'))).toEqual([]);
  });
});

test.describe('permissions (T42)', () => {
  test('shows the computer offer and the grant; Save sends exactly the validated rules with the revision', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto(`/devices/${DEV}/permissions`);
    await expect(page.getByRole('heading', { level: 1, name: 'অনুমতি: অফিস PC' })).toBeVisible();
    await expect(page.getByText('যে ফোল্ডার দেয়: হিসাব, রিপোর্ট')).toBeVisible();
    const read = page.getByRole('textbox', { name: 'হিসাব-এর যে ফোল্ডার পড়তে পারবে' });
    await expect(read).toHaveValue('.\nবিক্রি');
    await page
      .getByRole('textbox', { name: 'রিপোর্ট-এর যে ফোল্ডারে নতুন ফাইল তৈরি করতে পারবে' })
      .fill('সারাংশ');
    await page
      .getByRole('textbox', { name: 'যে website পড়তে পারবে' })
      .fill('https://www.bb.org.bd/\nhttps://example.org');
    await page.getByRole('checkbox', { name: 'পড়া ফাইলের লেখা' }).check();
    await page.getByRole('checkbox', { name: 'Gemini' }).check();
    await page.getByRole('button', { name: 'অনুমতি সংরক্ষণ করুন' }).click();
    await expect(page.getByText('অনুমতি সংরক্ষিত।')).toBeVisible();
    expect(ctx.bodies.find((b) => b.key.startsWith('PATCH'))?.body).toEqual({
      expected_revision: 5,
      rules: {
        schema_version: 1,
        workspaces: [
          { id: 'ws-accounts', read: ['', 'বিক্রি'], write_new: [] },
          { id: 'ws-reports', read: [], write_new: ['সারাংশ'] },
        ],
        web_origins: ['https://www.bb.org.bd', 'https://example.org'],
        recipes: [],
        providers: ['gemini', 'openrouter'],
        data_categories: ['file_names', 'file_text'],
      },
    });
    await expect(page.getByText(/Revision ৬/)).toBeVisible();
  });

  test('bad lines are named before sending; a refusal and a conflict are explained', async ({ page }) => {
    const ctx = await setup(page);
    await page.goto(`/devices/${DEV}/permissions`);
    const read = page.getByRole('textbox', { name: 'হিসাব-এর যে ফোল্ডার পড়তে পারবে' });
    await read.fill('বিক্রি\n../গোপন\nC:\\Windows');
    await page.getByRole('button', { name: 'অনুমতি সংরক্ষণ করুন' }).click();
    await expect(page.getByText('কিছু লাইন ঠিক নেই: ../গোপন, C:\\Windows')).toBeVisible();
    expect(ctx.bodies.filter((b) => b.key.startsWith('PATCH'))).toEqual([]);

    await read.fill('বিক্রি');
    ctx.api.handlers.set(`PATCH /api/v1/devices/${DEV}/policy`, (route) => fail(route, 400, 'VALIDATION'));
    await page.getByRole('button', { name: 'অনুমতি সংরক্ষণ করুন' }).click();
    await expect(page.getByText(/কম্পিউটার দেয় না। সেগুলো সরান/)).toBeVisible();

    ctx.state.policy = bundle({ revision: 9 });
    ctx.api.handlers.set(`PATCH /api/v1/devices/${DEV}/policy`, (route) =>
      fail(route, 409, 'REVISION_CONFLICT'),
    );
    await page.getByRole('button', { name: 'অনুমতি সংরক্ষণ করুন' }).click();
    await expect(page.getByText(/অনুমতি অন্য কোথাও বদলেছে/)).toBeVisible();
    await expect(page.getByText(/Revision ৯/)).toBeVisible();
    await expect(read).toHaveValue('.\nবিক্রি');
  });

  test('only offered tools are editable; a changed offer can only be accepted, which narrows', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.state.policy = bundle({
      manifest: { workspaces: [{ id: 'ws-accounts', label: 'হিসাব' }], tools: ['files.list'] },
      pending_manifest: {
        workspaces: [{ id: 'ws-accounts', label: 'হিসাব' }],
        tools: [],
        manifest_hash: HASH,
      },
    });
    await page.goto(`/devices/${DEV}/permissions`);
    await expect(page.getByText('কম্পিউটার যা দেয় তা বদলেছে')).toBeVisible();
    // Loaded: the read field exists; tools the computer does not offer have no field.
    await expect(page.getByRole('textbox', { name: 'হিসাব-এর যে ফোল্ডার পড়তে পারবে' })).toBeVisible();
    await expect(page.getByRole('textbox', { name: /নতুন ফাইল তৈরি করতে পারবে/ })).toHaveCount(0);
    await expect(page.getByRole('textbox', { name: 'যে website পড়তে পারবে' })).toHaveCount(0);
    await page.getByRole('button', { name: 'নতুন প্রস্তাব গ্রহণ করুন' }).click();
    await expect(page.getByText('কম্পিউটার যা দেয় তা বদলেছে')).toHaveCount(0);
    expect(ctx.bodies.find((b) => b.key.endsWith('/manifest/accept'))?.body).toEqual({
      expected_revision: 2,
      manifest_hash: HASH,
    });
  });

  test('Refresh keeps focus and unsaved edits; no serious axe violations and fits a phone', async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width: 360, height: 780 });
    await page.goto(`/devices/${DEV}/permissions`);
    const read = page.getByRole('textbox', { name: 'হিসাব-এর যে ফোল্ডার পড়তে পারবে' });
    await read.fill('বিক্রি/২০২৬');
    const refresh = page.getByRole('button', { name: 'রিফ্রেশ' });
    await refresh.focus();
    await page.keyboard.press('Enter');
    await expect(refresh).toBeFocused();
    await expect(read).toHaveValue('বিক্রি/২০২৬');
    for (const path of [`/devices/${DEV}/permissions`, '/devices']) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
      const results = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
      expect(
        serious.map((v) => v.id),
        path,
      ).toEqual([]);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
});
