import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page, type Route } from '@playwright/test';
import { fail, mockApi, ok, type MockApi } from './fixtures';

/** T149: own photo and name, app install and link, app information. Synthetic data only. */

interface Me {
  owner: boolean;
  role: string;
  display_name: string;
  photo_version: number | null;
}

async function openSettings(page: Page) {
  const api = await mockApi(page);
  const me: Me = { owner: true, role: 'owner', display_name: 'Demo Person', photo_version: null };
  let photo: Buffer | null = null;
  const sent: Record<string, unknown>[] = [];
  const reply = (route: Route, change: Partial<Me>) => {
    if (route.request().postData()) sent.push(route.request().postDataJSON() as Record<string, unknown>);
    return ok(route, Object.assign(me, change));
  };
  api.handlers.set('GET /api/v1/me', (route) => ok(route, me));
  api.handlers.set('PATCH /api/v1/me', (route) =>
    reply(route, { display_name: (route.request().postDataJSON() as Me).display_name }),
  );
  api.handlers.set('PUT /api/v1/me/photo', (route) => {
    const { data_url } = route.request().postDataJSON() as { data_url: string };
    photo = Buffer.from(data_url.split(',')[1] ?? '', 'base64');
    return reply(route, { photo_version: (me.photo_version ?? 0) + 1 });
  });
  api.handlers.set('DELETE /api/v1/me/photo', (route) => reply(route, { photo_version: null }));
  api.handlers.set('GET /api/v1/me/photo', (route) =>
    photo ? route.fulfill({ contentType: 'image/jpeg', body: photo }) : fail(route, 404, 'NOT_FOUND'),
  );
  await page.goto('/settings');
  await expect(page.getByRole('heading', { level: 2, name: 'Profile' })).toBeVisible();
  return { api, sent, photo: () => photo };
}

const section = (page: Page, id: string) => page.locator(`[aria-labelledby="${id}"]`);

/** A wide two-colour PNG drawn in the page, so the crop can be checked. */
async function widePng(page: Page): Promise<Buffer> {
  const url = await page.evaluate(() => {
    const canvas = document.createElement('canvas');
    canvas.width = 900;
    canvas.height = 300;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no canvas');
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(0, 0, 900, 300);
    ctx.fillStyle = '#0000ff';
    ctx.fillRect(300, 0, 300, 300);
    return canvas.toDataURL('image/png');
  });
  return Buffer.from(url.split(',')[1] ?? '', 'base64');
}

function callsOf(api: MockApi, key: string) {
  return api.calls.filter((c) => c === key).length;
}

test.describe('Settings: profile and app (T149)', () => {
  test('a new name is saved and shows in the sidebar at once', async ({ page }, info) => {
    const { sent } = await openSettings(page);
    const profile = section(page, 'account-heading');
    const save = profile.getByRole('button', { name: 'সংরক্ষণ' });
    await expect(save).toBeDisabled();
    await profile.getByLabel('আপনার নাম').fill('  Nadia Demo ');
    await save.click();
    await expect(page.getByText('Profile বদলানো হয়েছে।')).toBeVisible();
    expect(sent).toEqual([{ display_name: 'Nadia Demo' }]);
    await expect(profile.getByLabel('আপনার নাম')).toHaveValue('Nadia Demo');
    await expect(save).toBeDisabled();
    if (info.project.name === 'mobile') await page.getByRole('button', { name: 'মেনু খুলুন' }).click();
    await expect(page.getByRole('navigation').getByRole('button', { name: /Nadia Demo/ })).toBeVisible();
  });

  test('a photo is cropped to a small square JPEG on the device, shown, and removed', async ({ page }) => {
    const { photo } = await openSettings(page);
    const profile = section(page, 'account-heading');
    await expect(profile.getByRole('button', { name: 'ছবি সরান' })).toHaveCount(0);
    await profile
      .locator('input[type=file]')
      .setInputFiles({ name: 'me.png', mimeType: 'image/png', buffer: await widePng(page) });
    const image = profile.locator('img');
    await expect(image).toBeVisible();
    const jpeg = photo();
    expect(jpeg?.subarray(0, 3)).toEqual(Buffer.from([0xff, 0xd8, 0xff]));
    expect(jpeg?.length).toBeLessThanOrEqual(65_536);
    const corner = await image.evaluate((img: HTMLImageElement) => {
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      canvas.getContext('2d')?.drawImage(img, 0, 0);
      return {
        size: [img.naturalWidth, img.naturalHeight],
        pixel: [...(canvas.getContext('2d')?.getImageData(4, 4, 1, 1).data ?? [])],
      };
    });
    expect(corner.size).toEqual([256, 256]);
    // Only the blue middle third is left.
    expect(corner.pixel[0]).toBeLessThan(40);
    expect(corner.pixel[2]).toBeGreaterThan(200);
    await expect(page.locator('nav img[src*="/api/v1/me/photo"]')).toHaveCount(1);

    await profile.getByRole('button', { name: 'ছবি সরান' }).click();
    await expect(image).toHaveCount(0);
    await expect(profile.getByText('D', { exact: true })).toBeVisible();
  });

  test('a file that is not a picture, and a failed save, keep the old profile', async ({ page }) => {
    const { api } = await openSettings(page);
    const profile = section(page, 'account-heading');
    await profile
      .locator('input[type=file]')
      .setInputFiles({ name: 'x.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') });
    await expect(profile.getByText('ছবিটা খোলা যায়নি। JPG বা PNG ছবি বেছে নিন।')).toBeVisible();
    expect(callsOf(api, 'PUT /api/v1/me/photo')).toBe(0);
    api.handlers.set('PATCH /api/v1/me', (route) => fail(route, 503, 'STORAGE_UNAVAILABLE', true));
    await profile.getByLabel('আপনার নাম').fill('Other');
    await profile.getByRole('button', { name: 'সংরক্ষণ' }).click();
    await expect(profile.getByRole('alert')).toBeVisible();
    await expect(profile.getByLabel('আপনার নাম')).toHaveValue('Other');
    // The sidebar still has the old name.
    await expect(page.locator('nav').getByText('Demo Person')).toHaveCount(1);
  });

  test('the app card installs, shows steps and copies the link', async ({ page, context, browserName }) => {
    if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await openSettings(page);
    const app = section(page, 'app-heading');
    await app.getByRole('button', { name: 'Install-এর ধাপ' }).click();
    await expect(app.getByRole('listitem').first()).toBeVisible();
    await app.getByRole('button', { name: 'Copy করুন' }).click();
    if (browserName === 'chromium') {
      await expect(page.getByText('Link copy হয়েছে।')).toBeVisible();
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(
        `${new URL(page.url()).origin}/help`,
      );
    }
    await page.evaluate(() => {
      const event = new Event('beforeinstallprompt', { cancelable: true }) as Event & {
        prompt: () => Promise<void>;
        userChoice: Promise<{ outcome: string }>;
      };
      event.prompt = async () => undefined;
      event.userChoice = Promise.resolve({ outcome: 'accepted' });
      window.dispatchEvent(event);
    });
    await app.getByRole('button', { name: 'App install করুন' }).click();
    await page.evaluate(() => window.dispatchEvent(new Event('appinstalled')));
    await expect(app.getByText('Install করা আছে')).toBeVisible();
  });

  test('app information follows the connection and lists what is new', async ({ page, context }) => {
    await openSettings(page);
    const info = section(page, 'info-heading');
    await expect(info.getByText(/^1\.\d+ · /).first()).toBeVisible();
    await info.getByRole('button', { name: 'নতুন কী আছে' }).click();
    await expect(info.getByRole('listitem').first()).toBeVisible();
    await context.setOffline(true);
    await expect(info.getByText('বন্ধ', { exact: true })).toBeVisible();
    await expect(info.getByRole('button', { name: 'মুছে reload' })).toBeDisabled();
    await info.getByRole('button', { name: 'Update দেখুন' }).click();
    await expect(page.getByText('দেখা যায়নি।', { exact: false })).toBeVisible();
    await context.setOffline(false);
    await expect(info.getByText('চালু', { exact: true })).toBeVisible();
  });

  test('clear and reload removes only the cached app files, after a confirmation', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'service worker checks run in Chromium');
    await openSettings(page);
    await page.evaluate(async () => {
      await navigator.serviceWorker.ready;
      localStorage.setItem('zz-kept', '1');
      await caches.open('rar-ai-shell-old');
      await caches.open('other-cache');
    });
    await page.reload();
    const info = section(page, 'info-heading');
    await expect(info.getByText('প্রস্তুত', { exact: true })).toBeVisible();
    await info.getByRole('button', { name: 'মুছে reload' }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: 'বাতিল' }).click();
    expect(await page.evaluate(() => caches.has('rar-ai-shell-old'))).toBe(true);
    await info.getByRole('button', { name: 'মুছে reload' }).click();
    await Promise.all([
      page.waitForEvent('load'),
      dialog.getByRole('button', { name: 'মুছে reload' }).click(),
    ]);
    await expect(page.getByRole('heading', { level: 2, name: 'Profile' })).toBeVisible();
    expect(
      await page.evaluate(async () => [
        await caches.has('rar-ai-shell-old'),
        await caches.has('other-cache'),
        localStorage.getItem('zz-kept'),
      ]),
    ).toEqual([false, true, '1']);
  });

  for (const scheme of ['light', 'dark'] as const)
    test(`no serious axe violations and no sideways scroll at 320 px (${scheme})`, async ({ page }) => {
      await page.emulateMedia({ colorScheme: scheme });
      await page.setViewportSize({ width: 320, height: 780 });
      await openSettings(page);
      await page.getByRole('button', { name: 'নতুন কী আছে' }).click();
      await page.getByRole('button', { name: 'Install-এর ধাপ' }).click();
      const { violations } = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'])
        .analyze();
      expect(
        violations.filter((v) => v.impact === 'serious' || v.impact === 'critical').map((v) => v.id),
      ).toEqual([]);
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    });
});
