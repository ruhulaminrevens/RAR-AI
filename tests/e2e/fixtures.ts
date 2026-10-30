import type { Page, Route } from '@playwright/test';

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
  settings = { theme: 'system', locale: 'bn', revision: 0 },
): Promise<MockApi> {
  const api: MockApi = { calls: [], handlers: new Map() };
  await page.route('**/api/**', async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const key = `${request.method()} ${url.pathname}`;
    api.calls.push(key);
    const handler = api.handlers.get(key);
    if (handler) return handler(route);
    if (key === 'GET /api/v1/me') return ok(route, { owner: true, display_name: 'Owner' });
    if (key === 'GET /api/v1/settings') return ok(route, settings);
    return fail(route, 404, 'NOT_FOUND');
  });
  await page.route('**/cdn-cgi/access/logout', (route) =>
    route.fulfill({ status: 200, contentType: 'text/html', body: '<h1>Logged out</h1>' }),
  );
  return api;
}
