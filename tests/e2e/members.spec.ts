import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, mockApi, ok, type MockApi } from './fixtures';

/** T91 — members admin page and the member experience (docs/03_UI_Spec.md Revision7). Synthetic people only. */

const RAHIM = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a01';
const KARIM = '0a0a0a0a-0a0a-4a0a-8a0a-0a0a0a0a0a02';

interface MemberFixture {
  id: string;
  email: string;
  display_name: string;
  status: 'active' | 'suspended';
  daily_free_limit: number;
  used_today: number;
  bound: boolean;
  last_active_at: number | null;
  created_at: number;
  revision: number;
}

function state() {
  const members: MemberFixture[] = [
    {
      id: RAHIM,
      email: 'rahim@example.com',
      display_name: 'রহিম',
      status: 'active',
      daily_free_limit: 10,
      used_today: 4,
      bound: true,
      last_active_at: Date.UTC(2026, 10, 5, 6, 0),
      created_at: 1,
      revision: 2,
    },
    {
      id: KARIM,
      email: 'karim@example.com',
      display_name: '',
      status: 'suspended',
      daily_free_limit: 5,
      used_today: 0,
      bound: false,
      last_active_at: null,
      created_at: 2,
      revision: 0,
    },
  ];
  const account = { free_daily_pool: 45, max_concurrent_generations: 3, revision: 0 };
  const assigned = () => members.reduce((s, m) => s + m.daily_free_limit, 0);
  const accountDto = () => ({
    ...account,
    pool_max: 45,
    effective_pool: account.free_daily_pool,
    assigned: assigned(),
    owner_reserve: account.free_daily_pool - assigned(),
    updated_at: 0,
  });
  const listDto = () => ({
    members,
    pool: {
      daily_pool: account.free_daily_pool,
      assigned: assigned(),
      owner_reserve: account.free_daily_pool - assigned(),
      max_members: 25,
    },
  });
  return { members, account, accountDto, listDto };
}

async function ownerSetup(page: Page) {
  const api = await mockApi(page);
  const s = state();
  const bodies: { key: string; body: Record<string, unknown> }[] = [];
  const record = (route: Route) => {
    const req = route.request();
    const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    bodies.push({ key: `${req.method()} ${new URL(req.url()).pathname}`, body });
    return body;
  };
  api.handlers.set('GET /api/v1/usage', (route) =>
    ok(route, {
      utc_day: '2026-11-05',
      attempts: 1,
      local_limit: 30,
      provider_limit_known: false,
      providers: [{ provider_id: 'openrouter', attempts: 1, local_limit: 30 }],
      share: null,
    }),
  );
  api.handlers.set('GET /api/v1/admin/members', (route) => ok(route, s.listDto()));
  api.handlers.set('GET /api/v1/admin/decision-memory', (route) => ok(route, { items: [], limit: 100 }));
  api.handlers.set('GET /api/v1/admin/command-center', (route) =>
    ok(route, {
      schema: 1,
      policy: 'rar-command-center-v1',
      generated_at: 1_770_000_000_000,
      safety_boundary: {
        authorization: false,
        execution: 'NOT_RUN',
        zero_ai_calls: true,
        read_only: true,
        p3_egress_blocked: true,
        owner_only: true,
        max_sequential_roles: 4,
        auto_policy_mutation: false,
        auto_deploy: false,
      },
      workspaces: [
        { id: 'decisions', status: 'idle', summary_metric: '0/0', route: '/settings/decisions' },
        { id: 'agent', status: 'not_configured', summary_metric: '0/0', route: '/agent' },
        { id: 'children', status: 'idle', summary_metric: '0/4', route: '/settings/providers' },
        { id: 'memory_knowledge', status: 'idle', summary_metric: '0/0', route: '/settings/memory' },
        {
          id: 'model_governance',
          status: 'not_configured',
          summary_metric: '0/0',
          route: '/settings/providers',
        },
      ],
      signals: [],
      telemetry: {
        generated_at: 1_770_000_000_000,
        decisions: {
          total: 0,
          review_required: 0,
          selected_advisory: 0,
          pending: 0,
          helpful: 0,
          not_helpful: 0,
          uncertain: 0,
          hotspots: [],
        },
        tasks: {
          total: 0,
          active: 0,
          queued: 0,
          waiting_device: 0,
          running: 0,
          needs_input: 0,
          paused_budget: 0,
          cancelling: 0,
          completed: 0,
          failed: 0,
          cancelled: 0,
          reconciliation_required: 0,
          waiting_approvals: 0,
        },
        devices: {
          total: 0,
          active: 0,
          revoked: 0,
          online: 0,
          stale: 0,
          offline: 0,
          local_stop_active: 0,
          pending_manifest: 0,
        },
        children: {
          total: 4,
          enabled: 0,
          used_today: 0,
          daily_limit_total: 0,
          monthly_reserved_micro_usd: 0,
          items: [],
        },
        knowledge: { total: 0, shared: 0, total_chars: 0 },
        memories: { has_profile: false, note_count: 0, total_chars: 0 },
        models: {
          catalog_total: 0,
          quarantined: 0,
          stale_count: 0,
          eval_runs: 0,
          eval_failures_total: 0,
          eval_provider_errors_total: 0,
          slow_p95_count: 0,
          max_p95_ms: null,
          latest_evals: [],
        },
      },
    }),
  );
  api.handlers.set('GET /api/v1/admin/jarvis/daily-brief', (route) =>
    ok(route, {
      schema: 1,
      policy: 'rar-jarvis-brief-v1',
      date: '2026-12-28',
      timezone: 'Asia/Dhaka',
      bangla_date_bn: '১৩ পৌষ ১৪৩৩',
      bangla_date_en: '13 Poush 1433',
      weekday_bn: 'সোমবার',
      weekday_en: 'Monday',
      generated_at: 1_798_430_400_000,
      day_start_ms: 1_798_394_400_000,
      day_end_ms: 1_798_480_800_000,
      auto_send: false,
      authorization: false,
      execution: 'NOT_RUN',
      safety_boundary: {
        authorization: false,
        execution: 'NOT_RUN',
        auto_send: false,
        zero_ai_calls: true,
        read_only: true,
        p3_egress_blocked: true,
        owner_only: true,
      },
      decisions_waiting: [],
      routine_completions: [],
      source_coverage: [],
      withheld_totals_notice: false,
      markdown_bn: '# ব্রিফ',
      markdown_en: '# Brief',
      dedup_key: '0'.repeat(64),
    }),
  );
  api.handlers.set('GET /api/v1/admin/rsi/studio', (route) =>
    ok(route, {
      schema: 1,
      policy: 'rar-rsi-studio-v1',
      generated_at: 1_798_430_400_000,
      authorization: false,
      execution: 'NOT_RUN',
      auto_apply: false,
      safety_boundary: {
        authorization: false,
        execution: 'NOT_RUN',
        auto_apply: false,
        auto_deploy: false,
        auto_policy_mutation: false,
        zero_ai_calls: true,
        read_only: true,
        p3_egress_blocked: true,
        owner_only: true,
      },
      constitution: [],
      signals: [],
      models_summary: {
        catalog_total: 0,
        quarantined: 0,
        stale_count: 0,
        eval_runs: 0,
        eval_failures_total: 0,
        eval_provider_errors_total: 0,
        slow_p95_count: 0,
        max_p95_ms: null,
        latest_evals: [],
      },
      decisions_summary: {
        total: 0,
        review_required: 0,
        selected_advisory: 0,
        pending: 0,
        helpful: 0,
        not_helpful: 0,
        uncertain: 0,
        hotspots: [],
      },
    }),
  );
  api.handlers.set('GET /api/v1/admin/account-settings', (route) => ok(route, s.accountDto()));
  api.handlers.set('PATCH /api/v1/admin/account-settings', (route) => {
    const body = record(route);
    if (body.expected_revision !== s.account.revision) return fail(route, 409, 'REVISION_CONFLICT');
    if (typeof body.free_daily_pool === 'number') s.account.free_daily_pool = body.free_daily_pool;
    if (typeof body.max_concurrent_generations === 'number')
      s.account.max_concurrent_generations = body.max_concurrent_generations;
    s.account.revision += 1;
    return ok(route, s.accountDto());
  });
  api.handlers.set('POST /api/v1/admin/members', (route) => {
    const body = record(route) as {
      id: string;
      email: string;
      display_name: string;
      daily_free_limit: number;
    };
    if (body.email === 'rahim@example.com') return fail(route, 409, 'MEMBER_EXISTS');
    if (body.daily_free_limit > s.account.free_daily_pool - s.listDto().pool.assigned)
      return fail(route, 409, 'POOL_EXCEEDED');
    const m: MemberFixture = {
      id: body.id,
      email: body.email,
      display_name: body.display_name,
      status: 'active',
      daily_free_limit: body.daily_free_limit,
      used_today: 0,
      bound: false,
      last_active_at: null,
      created_at: 3,
      revision: 0,
    };
    s.members.push(m);
    return ok(route, m);
  });
  for (const id of [RAHIM, KARIM]) {
    api.handlers.set(`PATCH /api/v1/admin/members/${id}`, (route) => {
      const body = record(route);
      const m = s.members.find((x) => x.id === id);
      if (!m) return fail(route, 404, 'NOT_FOUND');
      if (body.expected_revision !== m.revision) return fail(route, 409, 'REVISION_CONFLICT');
      if (typeof body.daily_free_limit === 'number') m.daily_free_limit = body.daily_free_limit;
      if (body.status === 'active' || body.status === 'suspended') m.status = body.status;
      m.revision += 1;
      return ok(route, m);
    });
    api.handlers.set(`DELETE /api/v1/admin/members/${id}`, (route) => {
      const body = record(route);
      const i = s.members.findIndex((x) => x.id === id);
      const m = s.members[i];
      if (!m) return fail(route, 404, 'NOT_FOUND');
      if (body.delete_data === true) {
        s.members.splice(i, 1);
        return ok(route, { deleted: true });
      }
      m.status = 'suspended';
      m.revision += 1;
      return ok(route, m);
    });
  }
  return { api, s, bodies };
}

const main = (page: Page) => page.getByRole('main');
/** T146: suspend, resume and remove live in the row's ⋯ menu. */
const rahimMenu = (page: Page) => page.getByRole('button', { name: 'রহিম-এর আরও অপশন' }).click();

test.describe('members admin (T91)', () => {
  test('owner reaches the page from Settings and sees counts, never content', async ({ page }) => {
    await ownerSetup(page);
    await page.goto('/settings');
    await page.getByRole('navigation', { name: 'সেটিংসের অংশ' }).getByRole('link', { name: 'সদস্য' }).click();
    await expect(page).toHaveURL(/\/settings\/members$/);
    await expect(page.getByRole('heading', { level: 1, name: 'সদস্য' })).toBeVisible();
    await expect(main(page)).toContainText('Cloudflare Access-এর "Family members" policy-তেও');
    await expect(main(page)).toContainText('পরিবারের free সীমা: ৪৫ · সদস্যদের দেওয়া: ১৫ · আপনার জন্য: ৩০');
    const table = page.getByRole('table', { name: 'সদস্য (২ / ২৫)' });
    const rahim = table.getByRole('row', { name: /রহিম/ });
    await expect(rahim).toContainText('rahim@example.com');
    await expect(rahim).toContainText('চালু');
    await expect(rahim).toContainText('৪ / ১০');
    const karim = table.getByRole('row', { name: /karim@example.com/ });
    await expect(karim).toContainText('(নাম নেই)');
    await expect(karim).toContainText('বন্ধ');
    await expect(karim).toContainText('এখনো login করেননি');
  });

  test('Settings tabs open each page and mark the current one', async ({ page }) => {
    await ownerSetup(page);
    await page.goto('/settings');
    const tabs = page.getByRole('navigation', { name: 'সেটিংসের অংশ' });
    await expect(tabs.getByRole('link')).toHaveCount(11);
    for (const [tab, url] of [
      ['স্মৃতি', /\/settings\/memory$/],
      ['কমান্ড সেন্টার', /\/settings\/command-center$/],
      ['অফিস OS', /\/settings\/office-os$/],
      ['ক্যাসকেড', /\/settings\/cascade$/],
      ['দৈনিক ব্রিফ', /\/settings\/daily-brief$/],
      ['অর্থনীতি', /\/settings\/economics$/],
      ['RSI স্টুডিও', /\/settings\/rsi-studio$/],
      ['সিদ্ধান্ত', /\/settings\/decisions$/],
      ['AI ও খরচ', /\/settings\/providers$/],
      ['সদস্য', /\/settings\/members$/],
      ['সাধারণ', /\/settings$/],
    ] as const) {
      await tabs.getByRole('link', { name: tab }).click();
      await expect(page).toHaveURL(url);
      await expect(tabs.locator('[aria-current="page"]')).toHaveText(tab);
      await expect(page.getByRole('heading', { level: 1 })).toHaveCount(1);
    }
  });

  test('invites with validation and shows server refusals; keeps the form on failure', async ({ page }) => {
    const { bodies } = await ownerSetup(page);
    await page.goto('/settings/members');
    const email = page.getByRole('textbox', { name: 'Gmail বা email ঠিকানা' });
    const limit = page.getByRole('textbox', { name: 'দিনে free উত্তর', exact: true });
    await email.fill('not-an-email');
    await limit.fill('৫');
    await page.getByRole('button', { name: 'আমন্ত্রণ দিন' }).click();
    await expect(page.getByText('সঠিক email ঠিকানা লিখুন।')).toBeVisible();
    expect(bodies).toHaveLength(0);

    await email.fill('rahim@example.com');
    await page.getByRole('button', { name: 'আমন্ত্রণ দিন' }).click();
    await expect(main(page).getByRole('alert')).toContainText('এই email আগেই আমন্ত্রিত');
    await expect(email).toHaveValue('rahim@example.com');

    await email.fill('nusrat@example.com');
    await page.getByRole('textbox', { name: 'নাম (ঐচ্ছিক)' }).fill('নুসরাত');
    await limit.fill('31');
    await page.getByRole('button', { name: 'আমন্ত্রণ দিন' }).click();
    await expect(main(page).getByRole('alert')).toContainText('free pool ছাড়িয়ে যাবে');

    await limit.fill('৬');
    await page.getByRole('button', { name: 'আমন্ত্রণ দিন' }).click();
    await expect(page.getByText('একই email Cloudflare Access-এ যোগ করুন')).toBeVisible();
    await expect(page.getByRole('row', { name: /নুসরাত/ })).toContainText('nusrat@example.com');
    await expect(email).toHaveValue('');
    const posts = bodies.filter((b) => b.key === 'POST /api/v1/admin/members');
    expect(posts.at(-1)?.body).toMatchObject({
      email: 'nusrat@example.com',
      display_name: 'নুসরাত',
      daily_free_limit: 6,
    });
    // The two refused attempts and the success reused one invitation ID; the next invite gets a new one.
    expect(new Set(posts.slice(1).map((p) => p.body.id)).size).toBe(1);
  });

  test('edits a limit, suspends with confirmation and resumes', async ({ page }) => {
    const { bodies } = await ownerSetup(page);
    await page.goto('/settings/members');
    await page.getByRole('textbox', { name: 'রহিম-এর দৈনিক সীমা' }).fill('১২');
    await page.getByRole('button', { name: 'সীমা সংরক্ষণ: রহিম' }).click();
    await expect(page.getByText('সংরক্ষণ হয়েছে')).toBeVisible();
    expect(bodies.at(-1)).toEqual({
      key: `PATCH /api/v1/admin/members/${RAHIM}`,
      body: { daily_free_limit: 12, expected_revision: 2 },
    });

    await rahimMenu(page);
    await main(page).getByRole('button', { name: 'বন্ধ করুন', exact: true }).click();
    const dialog = page.getByRole('dialog', { name: 'রহিম-কে বন্ধ করবেন?' });
    await expect(dialog).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'বাতিল' })).toBeFocused();
    await dialog.getByRole('button', { name: 'বন্ধ করুন' }).click();
    await expect(page.getByRole('row', { name: /রহিম/ })).toContainText('বন্ধ');
    expect(bodies.at(-1)?.body).toEqual({ status: 'suspended', expected_revision: 3 });

    await rahimMenu(page);
    await main(page).getByRole('button', { name: 'আবার চালু করুন', exact: true }).click();
    await expect(page.getByRole('row', { name: /রহিম/ })).toContainText('চালু');
  });

  test('remove keeps data unless the separate box is ticked', async ({ page }) => {
    const { bodies } = await ownerSetup(page);
    await page.goto('/settings/members');
    await rahimMenu(page);
    await main(page).getByRole('button', { name: 'সরান', exact: true }).click();
    let dialog = page.getByRole('dialog', { name: 'রহিম-কে সরাবেন?' });
    const box = dialog.getByRole('checkbox', { name: /তাঁদের সব data মুছে দিন/ });
    await expect(box).not.toBeChecked();
    await dialog.getByRole('button', { name: 'সরান' }).click();
    await expect(page.getByText('Data রাখা হয়েছে')).toBeVisible();
    expect(bodies.at(-1)?.body).toEqual({ expected_revision: 2, delete_data: false });

    await rahimMenu(page);
    await main(page).getByRole('button', { name: 'সরান', exact: true }).click();
    dialog = page.getByRole('dialog', { name: 'রহিম-কে সরাবেন?' });
    await dialog.getByRole('checkbox', { name: /তাঁদের সব data মুছে দিন/ }).check();
    await dialog.getByRole('button', { name: 'সরান' }).click();
    await expect(page.getByRole('row', { name: /রহিম/ })).toHaveCount(0);
    expect(bodies.at(-1)?.body).toEqual({ expected_revision: 3, delete_data: true });
  });

  test('changes the family pool and concurrency within bounds', async ({ page }) => {
    const { bodies } = await ownerSetup(page);
    await page.goto('/settings/members');
    const pool = page.getByRole('textbox', { name: 'সবার জন্য দিনে free উত্তর' });
    await pool.fill('10');
    await page.getByRole('button', { name: 'সংরক্ষণ', exact: true }).click();
    await expect(page.getByText('১৫ থেকে ৪৫-এর মধ্যে একটি পূর্ণ সংখ্যা লিখুন।')).toBeVisible();
    expect(bodies).toHaveLength(0);
    await pool.fill('30');
    await page.getByRole('combobox', { name: 'একসাথে কয়টি উত্তর' }).selectOption('2');
    await page.getByRole('button', { name: 'সংরক্ষণ', exact: true }).click();
    await expect(main(page)).toContainText('পরিবারের free সীমা: ৩০ · সদস্যদের দেওয়া: ১৫ · আপনার জন্য: ১৫');
    expect(bodies.at(-1)?.body).toEqual({
      free_daily_pool: 30,
      max_concurrent_generations: 2,
      expected_revision: 0,
    });
  });

  test('works from the keyboard and has no serious axe violations; fits a phone', async ({ page }) => {
    await ownerSetup(page);
    await page.goto('/settings/members');
    await expect(page.getByRole('table')).toBeVisible();
    const results = await new AxeBuilder({ page })
      .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
      .analyze();
    const serious = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
    expect(serious.map((v) => v.id)).toEqual([]);
    const own = page.viewportSize();
    for (const size of [own, { width: 768, height: 1024 }, { width: 320, height: 640 }]) {
      if (size) await page.setViewportSize(size);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${size?.width} px`).toBeLessThanOrEqual(0);
    }
    await page.getByRole('button', { name: 'রহিম-এর আরও অপশন' }).focus();
    await page.keyboard.press('Enter');
    await main(page).getByRole('button', { name: 'সরান', exact: true }).focus();
    await page.keyboard.press('Enter');
    const dialog = page.getByRole('dialog', { name: 'রহিম-কে সরাবেন?' });
    await expect(dialog).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
  });
});

async function memberSetup(page: Page): Promise<MockApi> {
  const api = await mockApi(page);
  api.handlers.set('GET /api/v1/me', (route) =>
    ok(route, { owner: false, role: 'member', display_name: 'রহিম' }),
  );
  api.handlers.set('GET /api/v1/usage', (route) =>
    ok(route, {
      utc_day: '2026-11-05',
      attempts: 4,
      local_limit: 10,
      provider_limit_known: false,
      providers: [
        { provider_id: 'openrouter', attempts: 4, local_limit: 10 },
        { provider_id: 'gemini', attempts: 0, local_limit: 6 },
      ],
      share: { used: 4, limit: 10 },
    }),
  );
  return api;
}

test.describe('member experience (T91)', () => {
  test('Settings shows their own share and role, without owner-only entries', async ({ page }) => {
    const api = await memberSetup(page);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'সেটিংস' })).toBeVisible();
    await expect(main(page)).toContainText('আজ আপনার free উত্তর: ৪ / ১০');
    // T149: the role is beside the Profile title and the name is in its field.
    await expect(main(page)).toContainText('Profile · সদস্য');
    await expect(main(page).getByLabel('আপনার নাম')).toHaveValue('রহিম');
    await expect(page.getByRole('heading', { name: 'সদস্য', exact: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'AI provider ও খরচ' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: /provider|সদস্য|খরচ/ })).toHaveCount(0);
    await expect(page.locator('a[href="/settings/decisions"]')).toHaveCount(0);
    await expect(page.locator('a[href="/settings/command-center"]')).toHaveCount(0);
    await expect(page.locator('a[href="/settings/office-os"]')).toHaveCount(0);
    await expect(page.locator('a[href="/settings/cascade"]')).toHaveCount(0);
    await expect(page.locator('a[href="/settings/daily-brief"]')).toHaveCount(0);
    await expect(page.locator('a[href="/settings/economics"]')).toHaveCount(0);
    await expect(page.locator('a[href="/settings/rsi-studio"]')).toHaveCount(0);
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
  });

  test('owner-only pages show a notice and never call the admin API', async ({ page }) => {
    const api = await memberSetup(page);
    for (const path of [
      '/settings/members',
      '/settings/providers',
      '/settings/decisions',
      '/settings/command-center',
      '/settings/office-os',
      '/settings/cascade',
      '/settings/daily-brief',
      '/settings/economics',
      '/settings/rsi-studio',
    ]) {
      await page.goto(path);
      await expect(page.getByRole('heading', { level: 1, name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
      await expect(main(page)).toContainText('এই পাতা শুধু owner খুলতে পারেন।');
    }
    expect(api.calls.filter((c) => c.includes('/admin/'))).toEqual([]);
    await expect(page).not.toHaveURL(/access-denied/);
  });

  test('a suspended or uninvited person gets the blocked page with no app data', async ({ page }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/me', (route) => fail(route, 403, 'FORBIDDEN'));
    await page.goto('/chat');
    await expect(page).toHaveURL(/\/access-denied$/);
    await expect(page.getByRole('heading', { level: 1, name: 'প্রবেশাধিকার নেই' })).toBeVisible();
    await expect(page.getByText('Owner-এর সাথে যোগাযোগ করুন')).toBeVisible();
    expect(api.calls).toEqual(['GET /api/v1/me']);
  });
});
