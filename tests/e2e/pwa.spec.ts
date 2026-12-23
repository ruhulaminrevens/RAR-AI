import { readFileSync, writeFileSync } from 'node:fs';
import { expect, test, type Page } from '@playwright/test';
import { mockApi, MODELS, ok } from './fixtures';

const swSource = () => readFileSync(new URL('../../dist/client/sw.js', import.meta.url), 'utf8');

async function cachedPaths(page: Page): Promise<string[]> {
  return page.evaluate(async () => {
    const out: string[] = [];
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) out.push(new URL(req.url).pathname);
    }
    return out.sort();
  });
}

test.describe('installable PWA and public-only offline shell (T20)', () => {
  test.describe.configure({ mode: 'serial' });
  test.skip(({ browserName }) => browserName !== 'chromium', 'service worker checks run in Chromium');

  test('manifest and icons are installable-ready', async ({ page, request }) => {
    await page.goto('/help');
    const link = page.locator('link[rel="manifest"]');
    await expect(link).toHaveAttribute('href', '/manifest.webmanifest');
    // Behind Cloudflare Access the manifest is fetched only with credentials (otherwise it is redirected to login).
    await expect(link).toHaveAttribute('crossorigin', 'use-credentials');
    const manifest = (await (await request.get('/manifest.webmanifest')).json()) as {
      name: string;
      start_url: string;
      scope: string;
      display: string;
      icons: { src: string; sizes: string; purpose: string }[];
    };
    expect(manifest).toMatchObject({ name: 'RAR-AI', start_url: '/chat', scope: '/', display: 'standalone' });
    expect(manifest.icons.map((i) => `${i.sizes}:${i.purpose}`)).toEqual([
      '192x192:any',
      '512x512:any',
      '512x512:maskable',
    ]);
    for (const icon of manifest.icons) {
      const res = await request.get(icon.src);
      expect(res.status(), icon.src).toBe(200);
      expect(res.headers()['content-type']).toContain('image/png');
    }
  });

  test('the service worker caches only public assets, never API or Access responses', async ({ page }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (route) => ok(route, MODELS));
    await page.goto('/chat');
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await expect(page.getByRole('combobox', { name: 'Model' })).toHaveValue('openrouter/free');
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    const paths = await cachedPaths(page);
    const precache = JSON.parse(/const PRECACHE = (\[.*\]);/.exec(swSource())?.[1] ?? '[]') as string[];
    expect(paths.length).toBeGreaterThan(0);
    for (const path of paths) {
      expect(precache, path).toContain(path);
      expect(path.startsWith('/api')).toBe(false);
      expect(path.startsWith('/cdn-cgi')).toBe(false);
    }
  });

  test('offline navigation shows the public shell only', async ({ page, context }) => {
    await mockApi(page);
    await page.goto('/help');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    await context.setOffline(true);
    await page.goto('/help');
    await expect(page.getByRole('heading', { level: 1, name: 'সহায়তা' })).toBeVisible();
    await expect(page.getByText('সংযোগ: অফলাইন')).toBeVisible();
    await context.setOffline(false);
  });

  test('a new build shows an update notice and applies it on request', async ({ page }, info) => {
    test.skip(info.project.name !== 'desktop', 'edits the served sw.js; run once');
    await mockApi(page);
    await page.goto('/chat');
    await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
    await page.reload();
    expect(await page.evaluate(() => Boolean(navigator.serviceWorker.controller))).toBe(true);
    await expect(page.getByText('নতুন update এসেছে')).toHaveCount(0);

    // Simulate the next deployment: the served sw.js changes byte-for-byte.
    const swPath = new URL('../../dist/client/sw.js', import.meta.url);
    const original = swSource();
    writeFileSync(swPath, `${original}\n// next build ${Date.now()}\n`);
    try {
      await page.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()));
      const notice = page.getByText('নতুন update এসেছে');
      await expect(notice).toBeVisible();
      // T149: a small box at the bottom that never covers the chat's text box, and can be closed.
      const popup = page.getByRole('status').filter({ has: notice });
      const box = await popup.locator('> div').boundingBox();
      if (!box) throw new Error('no popup box');
      const view = page.viewportSize() ?? { width: 0, height: 0 };
      expect(box.y).toBeGreaterThan(view.height / 2);
      expect(box.height).toBeLessThanOrEqual(64);
      await popup.getByRole('button', { name: 'পরে' }).click();
      await expect(notice).toHaveCount(0);
      // Settings > Check for update brings it back.
      await page.goto('/settings');
      await page.getByRole('button', { name: 'Update আছে কি না দেখুন' }).click();
      await expect(notice).toBeVisible();
      await page.getByRole('button', { name: 'Update করুন' }).click();
      await expect(notice).toHaveCount(0);
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
    } finally {
      writeFileSync(swPath, original);
    }
  });
});
