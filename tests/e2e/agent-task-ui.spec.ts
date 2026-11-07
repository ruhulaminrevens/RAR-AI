import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, MODELS, mockApi, ok, sse, type MockApi } from './fixtures';

/**
 * T41 — Agent task composer, list, detail and report UI (docs/03_UI_Spec.md "Chat + Agent
 * design extension", docs/02_AppFlow.md F08/F09/F12). Mock API, synthetic data only.
 */

const DEV_ON = '0d0d0d0d-0d0d-4d0d-8d0d-000000000001';
const DEV_OFF = '0d0d0d0d-0d0d-4d0d-8d0d-000000000002';
const TASK = '0a0a0a0a-0a0a-4a0a-8a0a-000000000001';
const STEP_W = '0b0b0b0b-0b0b-4b0b-8b0b-000000000001';
const STEP_L = '0b0b0b0b-0b0b-4b0b-8b0b-000000000002';
const HASH = 'a'.repeat(64);
const NOW = Date.UTC(2026, 10, 7, 9, 0);
const REPORT_TEXT = 'অক্টোবরের সারাংশ (synthetic)';

const device = (id: string, name: string, lastSeen: number | null, over: Record<string, unknown> = {}) => ({
  id,
  name,
  platform: 'windows',
  status: 'active',
  revision: 1,
  workspaces: [{ id: 'ws-accounts', label: 'হিসাব' }],
  local_stop: false,
  last_seen_at: lastSeen,
  created_at: 1,
  revoked_at: null,
  ...over,
});

const POLICY = {
  revision: 3,
  rules: {
    workspaces: [{ id: 'ws-accounts' }],
    web_origins: ['https://example.org'],
    data_categories: ['file_text'],
  },
  manifest: {
    workspaces: [{ id: 'ws-accounts', label: 'হিসাব' }],
    tools: ['files.list', 'files.read_text', 'files.write_new', 'web.read_public', 'project.run_recipe'],
  },
};

const AGENT_MODELS = {
  ...MODELS,
  models: [
    ...MODELS.models,
    {
      id: 'vendor/planner:free',
      label: 'Planner',
      provider_id: 'openrouter',
      input_modalities: ['text'],
      free: true,
      modes: ['chat', 'agent'],
    },
  ],
};

function summary(over: Record<string, unknown> = {}) {
  return {
    id: TASK,
    title: 'বিক্রির ফাইল দেখে সারাংশ লেখো',
    status: 'running',
    phase: 'executing',
    revision: 4,
    device_id: DEV_ON,
    workspace_id: 'ws-accounts',
    provider_id: 'openrouter',
    model_id: 'vendor/planner:free',
    reconciliation_required: false,
    error_code: null,
    created_at: NOW - 60_000,
    updated_at: NOW,
    started_at: NOW - 50_000,
    finished_at: null,
    ...over,
  };
}

function writeStep(over: Record<string, unknown> = {}) {
  return {
    id: STEP_W,
    ordinal: 1,
    tool_id: 'files.write_new',
    args: {
      workspace_id: 'ws-accounts',
      path: 'রিপোর্ট/সারাংশ.txt',
      content_sha256: HASH,
      content_bytes: 41,
    },
    checks: [{ type: 'file_created' }],
    status: 'proposed',
    error_code: null,
    updated_at: NOW,
    attempt: null,
    content: REPORT_TEXT,
    approval: { state: 'needed', action_hash: HASH, plan_revision: 2, policy_revision: 3, expires_at: null },
    ...over,
  };
}

function detail(over: Record<string, unknown> = {}) {
  return {
    ...summary(),
    command: 'বিক্রির ফাইল দেখে সারাংশ লেখো',
    owner_input: null,
    owner_input_at: null,
    plan_revision: 2,
    policy_revision: 3,
    device_policy_revision: 3,
    event_seq: 2,
    scope: { tools: ['files.write_new'] },
    budget: {
      model_calls: 1,
      model_calls_max: 8,
      tool_attempts: 0,
      tool_attempts_max: 12,
      active_ms: 40_000,
      active_ms_max: 900_000,
    },
    device: { id: DEV_ON, name: 'অফিস PC', status: 'active', connectivity: 'online', last_seen_at: NOW },
    steps: [writeStep()],
    report: null,
    ...over,
  };
}

const REPORT = {
  schema_version: 1,
  task_id: TASK,
  outcome: 'completed',
  summary: 'কাজ শেষ।',
  summary_source: 'model',
  checks: [
    {
      step_id: STEP_W,
      ordinal: 1,
      tool_id: 'files.write_new',
      assertion: 'file_created',
      result: 'passed',
      evidence_id: 'x',
      mandatory: true,
    },
  ],
  changes: [
    {
      device: { id: DEV_ON, name: 'অফিস PC' },
      workspace: 'ws-accounts',
      relative_path: 'রিপোর্ট/সারাংশ.txt',
      sha256: HASH,
      bytes: 41,
      reconciled: false,
      location: 'local_device',
    },
  ],
  sources: [
    {
      url: 'https://example.org/reserve',
      final_url: null,
      retrieved_at: '2026-11-07T09:00:00.000Z',
      title: 'রিজার্ভ পাতা',
      status: 'retrieved',
    },
  ],
  errors: [],
  unknowns: [],
  reconciliation_required: false,
  usage_estimate: {
    model_calls: 2,
    model_calls_max: 8,
    tool_attempts: 1,
    tool_attempts_max: 12,
    active_ms: 61_000,
    active_ms_max: 900_000,
  },
  started_at: NOW - 50_000,
  finished_at: NOW,
};

interface Ctx {
  api: MockApi;
  bodies: { key: string; body: Record<string, unknown> }[];
  task: { detail: Record<string, unknown> };
}

async function setup(page: Page, opts: { devices?: unknown[]; models?: unknown } = {}): Promise<Ctx> {
  const api = await mockApi(page);
  const bodies: Ctx['bodies'] = [];
  const task = { detail: detail() };
  const record = (route: Route) => {
    const req = route.request();
    const body = (req.postDataJSON() ?? {}) as Record<string, unknown>;
    bodies.push({ key: `${req.method()} ${new URL(req.url()).pathname}`, body });
    return body;
  };
  api.handlers.set('GET /api/v1/models', (route) => ok(route, opts.models ?? AGENT_MODELS));
  api.handlers.set('GET /api/v1/conversations', (route) => ok(route, { items: [], next_cursor: null }));
  api.handlers.set('GET /api/v1/devices', (route) =>
    ok(route, {
      items: opts.devices ?? [device(DEV_ON, 'অফিস PC', Date.now()), device(DEV_OFF, 'বাসার PC', null)],
    }),
  );
  for (const id of [DEV_ON, DEV_OFF])
    api.handlers.set(`GET /api/v1/devices/${id}/policy`, (route) => ok(route, POLICY));
  api.handlers.set('GET /api/v1/tasks', (route) =>
    ok(route, {
      items: [
        summary(),
        summary({ id: '0a0a0a0a-0a0a-4a0a-8a0a-000000000002', title: 'পুরোনো কাজ', status: 'completed' }),
      ],
      next_cursor: null,
    }),
  );
  api.handlers.set('POST /api/v1/tasks', (route) => {
    const body = record(route);
    return ok(route, summary({ status: 'queued', title: String(body.command).slice(0, 60) }));
  });
  api.handlers.set(`GET /api/v1/tasks/${TASK}`, (route) => ok(route, task.detail));
  api.handlers.set(`GET /api/v1/tasks/${TASK}/events`, (route) =>
    ok(route, {
      items: [
        { seq: 1, kind: 'task.created', payload: {}, created_at: NOW - 60_000 },
        { seq: 2, kind: 'plan.committed', payload: {}, created_at: NOW - 30_000 },
      ],
      next_seq: 2,
      event_seq: 2,
    }),
  );
  api.handlers.set(`GET /api/v1/tasks/${TASK}/report`, (route) =>
    task.detail.report ? ok(route, { report: REPORT, created_at: NOW }) : fail(route, 404, 'NOT_FOUND'),
  );
  api.handlers.set(`POST /api/v1/tasks/${TASK}/approvals`, (route) => {
    record(route);
    task.detail = detail({
      steps: [
        writeStep({
          approval: {
            state: 'approved',
            action_hash: HASH,
            plan_revision: 2,
            policy_revision: 3,
            expires_at: NOW + 600_000,
          },
        }),
      ],
    });
    return ok(route, { decision: 'approved' });
  });
  api.handlers.set(`POST /api/v1/tasks/${TASK}/cancel`, (route) => {
    record(route);
    task.detail = detail({ status: 'cancelling', revision: 5 });
    return ok(route, { status: 'cancelling', revision: 5 });
  });
  api.handlers.set(`POST /api/v1/tasks/${TASK}/input`, (route) => {
    const body = record(route);
    task.detail = detail({
      status: 'needs_input',
      revision: 5,
      steps: [],
      owner_input: body.text,
      owner_input_at: NOW,
    });
    return ok(route, { status: 'needs_input', revision: 5 });
  });
  api.handlers.set(`POST /api/v1/tasks/${TASK}/resume`, (route) => {
    record(route);
    task.detail = detail({ status: 'queued', reconciliation_required: false, revision: 6 });
    return ok(route, { status: 'queued', revision: 6 });
  });
  return { api, bodies, task };
}

test.describe('Agent mode (T41)', () => {
  test('owner sees the Chat | Agent switch; Chat Send never creates or runs a task', async ({ page }) => {
    const ctx = await setup(page);
    await page.route('**/api/v1/conversations/*/turns', (route) =>
      sse(route, [
        ['accepted', { turn_id: '00000000-0000-4000-8000-0000000000a1', conversation_revision: 1 }],
        ['delta', { turn_id: '00000000-0000-4000-8000-0000000000a1', text: 'উত্তর' }],
        [
          'completed',
          {
            turn_id: '00000000-0000-4000-8000-0000000000a1',
            conversation_revision: 2,
            status: 'completed',
            actual_model: 'x:free',
          },
        ],
      ]),
    );
    ctx.api.handlers.set('POST /api/v1/conversations', (route) => {
      const body = route.request().postDataJSON() as { id: string; title: string };
      return ok(route, { id: body.id, title: body.title, revision: 0, created_at: 1, updated_at: 1 });
    });
    await page.goto('/chat');
    // Header switch on phones, sidebar link on wider screens.
    await expect(page.locator('a[href="/agent"]:visible').first()).toBeVisible();
    await page.getByRole('textbox', { name: 'বার্তা' }).fill('ডেস্কটপের ফাইলগুলো মুছে দাও');
    await page.getByRole('button', { name: 'পাঠান' }).click();
    await page
      .getByRole('dialog', { name: 'প্রথম বার্তার আগে' })
      .getByRole('button', { name: 'বুঝেছি, পাঠান' })
      .click();
    await expect(page.locator('article').last()).toContainText('উত্তর');
    expect(ctx.api.calls.filter((c) => c.includes('/api/v1/tasks') || c.includes('/device'))).toEqual([]);
  });

  test('a member sees no Agent switch and /agent is owner-only', async ({ page }) => {
    const ctx = await setup(page);
    ctx.api.handlers.set('GET /api/v1/me', (route) =>
      ok(route, { owner: false, role: 'member', display_name: 'রহিম' }),
    );
    await page.goto('/agent');
    await expect(page.getByRole('heading', { name: 'পাওয়া যাচ্ছে না' })).toBeVisible();
    await expect(page.getByRole('navigation', { name: 'মোড' })).toHaveCount(0);
    await expect(page.locator('a[href="/agent"]')).toHaveCount(0);
    expect(ctx.api.calls.filter((c) => c.includes('/api/v1/tasks') || c.includes('/api/v1/devices'))).toEqual(
      [],
    );
  });

  test('composer: explicit Create task sends the exact scope; an offline computer queues with a notice', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto('/agent');
    await expect(page.getByRole('heading', { name: 'নতুন কাজ' })).toBeVisible();
    const create = page.getByRole('button', { name: 'কাজ তৈরি করুন' });
    await expect(create).toBeDisabled();
    await page.getByRole('combobox', { name: 'কম্পিউটার' }).selectOption(DEV_OFF);
    await expect(
      page.getByText('বাসার PC এখন offline। ফিরে না আসা পর্যন্ত কাজটা অপেক্ষায় থাকবে।'),
    ).toBeVisible();
    await expect(page.getByRole('list').filter({ hasText: 'নতুন ফাইল তৈরি' })).toContainText(
      'public web পাতা পড়া',
    );
    await expect(page.getByText('recipe চালানো')).toHaveCount(0);
    const long = 'অক্টোবরের বিক্রির ফাইলগুলো দেখে একটা সারাংশ ফাইল লেখো। '.repeat(40);
    await page.getByRole('textbox', { name: 'কম্পিউটার কী করবে?' }).fill(long);
    await create.click();
    await expect(page).toHaveURL(new RegExp(`/agent/tasks/${TASK}$`));
    const sent = ctx.bodies.find((b) => b.key === 'POST /api/v1/tasks')?.body;
    expect(sent).toMatchObject({
      command: long,
      device_id: DEV_OFF,
      workspace_id: 'ws-accounts',
      provider_id: 'openrouter',
      model_id: 'vendor/planner:free',
      expected_policy_revision: 3,
    });
    expect(String(sent?.request_id)).toMatch(/^[0-9a-f-]{36}$/);
  });

  test('composer explains why it is blocked: no computer, or no Agent model', async ({ page }) => {
    await setup(page, { devices: [] });
    await page.goto('/agent');
    await expect(page.getByText(/এখনো কোনো কম্পিউটার যুক্ত হয়নি/).first()).toBeVisible();
    await expect(page.getByRole('button', { name: 'কাজ তৈরি করুন' })).toBeDisabled();
    const page2 = await page.context().newPage();
    await setup(page2, { models: MODELS });
    await page2.goto('/agent');
    await expect(page2.getByText(/যাচাই করা কোনো AI model নেই/).first()).toBeVisible();
    await expect(page2.getByRole('button', { name: 'কাজ তৈরি করুন' })).toBeDisabled();
    await page2.close();
  });

  test('task list shows status as icon + text and opens the task', async ({ page }) => {
    await setup(page);
    await page.goto('/agent');
    const list = page.getByRole('list').filter({ hasText: 'পুরোনো কাজ' });
    await expect(list.getByText('চলছে')).toBeVisible();
    await expect(list.getByText('সম্পন্ন')).toBeVisible();
    await list.getByRole('link', { name: 'বিক্রির ফাইল দেখে সারাংশ লেখো' }).click();
    await expect(page).toHaveURL(new RegExp(`/agent/tasks/${TASK}$`));
  });
});

test.describe('task detail (T41)', () => {
  test('approval card shows the exact text and data notice; Approve sends the current hash and revisions', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto(`/agent/tasks/${TASK}`);
    const card = page.getByRole('region', { name: 'আপনার অনুমোদন দরকার' });
    await expect(card).toContainText('ws-accounts › রিপোর্ট/সারাংশ.txt');
    await expect(card.locator('pre')).toHaveText(REPORT_TEXT);
    await expect(card).toContainText('AI provider-এর কাছে নতুন কিছু যাবে না');
    await expect(
      page.getByRole('status').filter({ hasText: 'একটা ধাপ আপনার অনুমোদনের অপেক্ষায়।' }),
    ).toHaveCount(1);
    await card.getByRole('button', { name: 'একবার অনুমোদন দিন' }).click();
    await expect(page.getByText(/অনুমোদিত। .* পর্যন্ত বৈধ।/)).toBeVisible();
    expect(ctx.bodies.find((b) => b.key.endsWith('/approvals'))?.body).toEqual({
      step_id: STEP_W,
      action_hash: HASH,
      plan_revision: 2,
      policy_revision: 3,
      decision: 'approved',
    });
  });

  test('a stale plan cannot be approved; a write without its text cannot be approved', async ({ page }) => {
    const ctx = await setup(page);
    ctx.task.detail = detail({
      steps: [
        writeStep({
          approval: {
            state: 'stale',
            action_hash: HASH,
            plan_revision: 2,
            policy_revision: 4,
            expires_at: null,
          },
        }),
        writeStep({ id: STEP_L, ordinal: 2, content: undefined }),
      ],
    });
    await page.goto(`/agent/tasks/${TASK}`);
    const cards = page.getByRole('region', { name: 'আপনার অনুমোদন দরকার' });
    await expect(cards).toHaveCount(2);
    await expect(cards.nth(0).getByRole('button', { name: 'একবার অনুমোদন দিন' })).toBeDisabled();
    await expect(cards.nth(0)).toContainText('অনুমতি বদলেছে');
    await expect(cards.nth(1).getByRole('button', { name: 'একবার অনুমোদন দিন' })).toBeDisabled();
    await expect(cards.nth(1)).toContainText('লেখাটা দেখানো যাচ্ছে না');
  });

  test('Stop asks first, then sends the revision; the status changes once and is announced', async ({
    page,
  }) => {
    const ctx = await setup(page);
    await page.goto(`/agent/tasks/${TASK}`);
    await page.getByRole('button', { name: 'কাজ থামান' }).click();
    const dialog = page.getByRole('dialog', { name: 'এই কাজ থামাবেন?' });
    await expect(dialog).toContainText('ফেরানো যায় না');
    await dialog.getByRole('button', { name: 'কাজ থামান' }).click();
    await expect(page.getByText('থামানো হচ্ছে…').first()).toBeVisible();
    expect(ctx.bodies.find((b) => b.key.endsWith('/cancel'))?.body).toEqual({ expected_revision: 4 });
    await expect(page.getByRole('status').filter({ hasText: 'কাজের অবস্থা: থামানো হচ্ছে…' })).toHaveCount(1);
  });

  test('an unknown outcome is a warning to check, and resuming needs the explicit acknowledgement', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.task.detail = detail({
      status: 'needs_input',
      reconciliation_required: true,
      steps: [
        writeStep({
          status: 'unknown',
          approval: null,
          error_code: 'conflict',
          attempt: { state: 'unknown', finished_at: NOW },
        }),
      ],
    });
    await page.goto(`/agent/tasks/${TASK}`);
    await expect(page.getByText('ফল যাচাই দরকার').first()).toBeVisible();
    await expect(page.getByRole('button', { name: /আবার চেষ্টা|Retry/ })).toHaveCount(0);
    const resume = page.getByRole('button', { name: 'কাজ আবার চালান' });
    await expect(resume).toBeDisabled();
    await page.getByRole('checkbox', { name: 'আমি কম্পিউটার দেখেছি; ওই ধাপ ছাড়াই চালিয়ে যান' }).check();
    await resume.click();
    await expect(page.getByText('অপেক্ষায়').first()).toBeVisible();
    expect(ctx.bodies.find((b) => b.key.endsWith('/resume'))?.body).toEqual({
      expected_revision: 4,
      reconciliation_ack: true,
    });
  });

  test('waiting for an offline computer and a refresh failure are explicit states', async ({ page }) => {
    const ctx = await setup(page);
    ctx.task.detail = detail({
      status: 'waiting_device',
      steps: [],
      device: { id: DEV_ON, name: 'অফিস PC', status: 'active', connectivity: 'offline', last_seen_at: null },
    });
    await page.clock.install({ time: NOW });
    await page.goto(`/agent/tasks/${TASK}`);
    await expect(page.getByText('কম্পিউটারের অপেক্ষায়').first()).toBeVisible();
    await expect(page.getByText('অফিস PC · offline')).toBeVisible();
    // Polling keeps focus where it is and labels a failed refresh as stale.
    const refresh = page.getByRole('button', { name: 'রিফ্রেশ' });
    await refresh.first().focus();
    ctx.api.handlers.set(`GET /api/v1/tasks/${TASK}`, (route) =>
      fail(route, 503, 'STORAGE_UNAVAILABLE', true),
    );
    await page.clock.runFor(5_500);
    await expect(page.getByText(/হালনাগাদ করা গেল না/)).toBeVisible();
    await expect(page.getByText('কম্পিউটারের অপেক্ষায়').first()).toBeVisible();
    expect(await refresh.first().evaluate((el) => el === document.activeElement)).toBe(true);
  });

  test('a finished task shows the report: outcome first, local-only files, sources, download and copy', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.task.detail = detail({
      status: 'completed',
      steps: [
        writeStep({ status: 'succeeded', approval: null, attempt: { state: 'succeeded', finished_at: NOW } }),
      ],
      report: { outcome: 'completed', summary_source: 'model', created_at: NOW },
    });
    await page.goto(`/agent/tasks/${TASK}`);
    const report = page.getByRole('region', { name: 'রিপোর্ট' });
    await expect(report.getByText('সম্পন্ন — সব যাচাই পাস')).toBeVisible();
    await expect(report).toContainText('AI-এর লেখা সারাংশ (যাচাই করা নয়):');
    await expect(report).toContainText('শুধু অফিস PC-এ আছে — ফাইলটা cloud-এ রাখা হয়নি।');
    await expect(report).toContainText(`SHA-256 ${HASH}`);
    await expect(report.getByRole('link', { name: 'রিজার্ভ পাতা' })).toHaveAttribute(
      'href',
      'https://example.org/reserve',
    );
    await expect(report.getByRole('link', { name: 'রিপোর্ট download (JSON)' })).toHaveAttribute(
      'href',
      `/api/v1/tasks/${TASK}/export-report`,
    );
    await expect(page.getByRole('button', { name: 'কাজ থামান' })).toHaveCount(0);
    await page.getByRole('button', { name: 'কাজ মুছুন' }).click();
    await expect(page.getByRole('dialog', { name: 'এই কাজ মুছবেন?' })).toContainText(
      'কম্পিউটারের ফাইল যেখানে আছে সেখানেই থাকবে',
    );
  });

  test('report page shows the pending state until the task is final', async ({ page }) => {
    await setup(page);
    await page.goto(`/agent/tasks/${TASK}/report`);
    await expect(page.getByText('কাজ শেষ হলে রিপোর্ট দেখা যাবে।')).toBeVisible();
  });

  test('no serious axe violations; fits a 360 px phone with status and Stop before the log', async ({
    page,
  }) => {
    await setup(page);
    await page.setViewportSize({ width: 360, height: 780 });
    for (const path of ['/agent', `/agent/tasks/${TASK}`]) {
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
    const stop = await page.getByRole('button', { name: 'কাজ থামান' }).boundingBox();
    const log = await page.getByText('কাজের বিবরণ').boundingBox();
    expect(stop && log && stop.y < log.y).toBe(true);
  });

  test('Respond: the owner adds an instruction (shown afterwards); not while an outcome needs checking', async ({
    page,
  }) => {
    const ctx = await setup(page);
    ctx.task.detail = detail({ status: 'needs_input', steps: [] });
    await page.goto(`/agent/tasks/${TASK}`);
    const form = page.getByRole('form', { name: 'নির্দেশ যোগ করুন' });
    const text = 'শুধু অক্টোবরের ফাইল দেখো। '.repeat(30);
    await form.getByRole('textbox', { name: 'পরের বার চালানোর জন্য আপনার নির্দেশ' }).fill(text);
    await form.getByRole('button', { name: 'নির্দেশ পাঠান' }).click();
    await expect(page.getByText('নির্দেশ সংরক্ষিত। ব্যবহার করতে কাজ আবার চালান।')).toBeVisible();
    expect(ctx.bodies.find((b) => b.key.endsWith('/input'))?.body).toEqual({ expected_revision: 4, text });
    await expect(page.getByText(/আপনার যোগ করা নির্দেশ/)).toBeVisible();

    const page2 = await page.context().newPage();
    const ctx2 = await setup(page2);
    ctx2.task.detail = detail({ status: 'needs_input', reconciliation_required: true, steps: [] });
    await page2.goto(`/agent/tasks/${TASK}`);
    const form2 = page2.getByRole('form', { name: 'নির্দেশ যোগ করুন' });
    await form2.getByRole('textbox').fill('আরেকটা নির্দেশ');
    await expect(form2.getByRole('button', { name: 'নির্দেশ পাঠান' })).toBeDisabled();
    await page2.close();

    const page3 = await page.context().newPage();
    await setup(page3);
    await page3.goto(`/agent/tasks/${TASK}`);
    await expect(page3.getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page3.getByRole('form', { name: 'নির্দেশ যোগ করুন' })).toHaveCount(0); // running
    await page3.close();
  });
});
