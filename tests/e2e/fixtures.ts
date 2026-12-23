import { test, type Page, type Route } from '@playwright/test';

export interface MockApi {
  calls: string[];
  /** Override a route: return a handler result or undefined to fall through to defaults. */
  handlers: Map<string, (route: Route) => Promise<void> | void>;
}

const json = (route: Route, status: number, body: unknown) =>
  route.fulfill({
    status,
    contentType: 'application/json; charset=utf-8',
    headers: { 'x-request-id': 'req-e2e-1' },
    body: JSON.stringify(body),
  });

export const ok = (route: Route, data: unknown) => json(route, 200, { data });
export const fail = (route: Route, status: number, code: string, retryable = false) =>
  json(route, status, { error: { code, message: 'x', request_id: 'req-e2e-1', retryable } });

/**
 * Installs a mock same-origin API. Defaults: an owner with Bengali/system settings.
 * Tests override paths through `api.handlers.set('GET /api/v1/me', ...)`.
 */
export async function mockApi(
  page: Page,
  settings: Record<string, unknown> = { theme: 'system', locale: 'bn', memory_enabled: true, revision: 0 },
): Promise<MockApi> {
  const api: MockApi = { calls: [], handlers: new Map() };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = `${request.method()} ${url.pathname}`;
    api.calls.push(key);
    const handler = api.handlers.get(key);
    if (handler) return handler(route);
    if (key === 'GET /api/v1/me')
      return ok(route, { owner: true, role: 'owner', display_name: 'Owner', photo_version: null });
    if (key === 'GET /api/v1/settings') return ok(route, settings);
    if (key === 'GET /api/v1/knowledge')
      return ok(route, {
        notes: [],
        usage: { chars: 0, limits: { notes: 200, body_chars: 2000, total_chars: 200000 } },
      });
    if (key === 'GET /api/v1/admin/children') return ok(route, { children: [], shared_notes: 0 });
    return fail(route, 404, 'NOT_FOUND');
  });
  await page.route('**/cdn-cgi/access/logout', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Logged out</h1>' }),
  );
  return api;
}

export const MODELS = {
  models: [
    {
      id: 'openrouter/free',
      label: 'Free Models Router',
      provider_id: 'openrouter',
      input_modalities: ['text'],
      free: true,
    },
    {
      id: 'vendor/good:free',
      label: 'Good Free',
      provider_id: 'openrouter',
      input_modalities: ['text'],
      free: true,
    },
  ],
  checked_at: 1,
};

/** T150: the model button; its current choice is in data-value ("auto" by default). */
export const modelPicker = (page: Page) => page.getByRole('combobox', { name: 'Model', exact: true });

export async function pickModel(page: Page, name: string | RegExp): Promise<void> {
  await modelPicker(page).click();
  await page.getByRole('option', { name }).click();
}

export function sseBody(events: [string, unknown][]): string {
  return events.map(([event, data]) => `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`).join('');
}

export const sse = (route: Route, events: [string, unknown][]) =>
  route.fulfill({ status: 200, contentType: 'text/event-stream; charset=utf-8', body: sseBody(events) });

export function turn(over: Record<string, unknown> = {}) {
  return {
    id: '00000000-0000-4000-8000-0000000000t1'.replace('t1', 'a1'),
    conversation_id: '00000000-0000-4000-8000-0000000000c1',
    input_text: 'প্রশ্ন',
    output_text: 'উত্তর',
    requested_model: 'openrouter/free',
    provider_id: 'openrouter',
    actual_model: 'vendor/routed:free',
    status: 'completed',
    error_code: null,
    created_at: 1,
    finished_at: 2,
    retry_of: null,
    ...over,
  };
}

/** T147: layout.touchMin is 36px on touch screens (T148) and 28px with a mouse (the desktop project). */
export const targetMin = () => (test.info().project.name === 'mobile' ? 36 : 28);
