import { test, expect } from '@playwright/test';
import { mockApi, MODELS, ok } from './fixtures';

for (const [key, name, fragment] of [
  ['finance', 'NABIAD Smart Finance Suite', 'Cash & Bank'],
  ['smartdocs', 'RAR SmartDocs', 'নবায়ন'],
  ['wordpress', 'nabiad.com', 'WordPress'],
] as const) {
  test(key + ' uses a static editable template only on request', async ({ page }) => {
    const api = await mockApi(page);
    api.handlers.set('GET /api/v1/models', (r) => ok(r, MODELS));
    await page.goto('/chat#' + key);
    await expect(page.getByText(name + ' · কোনো ডেটা সংযুক্ত নেই। গোপন তথ্য দেবেন না।')).toBeVisible();
    const field = page.locator('[data-composer-input]');
    await expect(field).toHaveValue('');
    await page.getByRole('button', { name: 'খসড়া নিন' }).click();
    await expect(field).toBeFocused();
    expect(await field.inputValue()).toContain(fragment);
    await field.fill('private draft');
    await expect(page.getByRole('button', { name: 'খসড়া নিন' })).toBeHidden();
    expect(api.calls.filter((x) => !x.startsWith('GET '))).toEqual([]);
  });
}
test('forged launcher and member sessions do not get owner templates', async ({ page }) => {
  const api = await mockApi(page);
  for (const fragment of ['finance?amount=999', 'wordpress']) {
    await page.goto('about:blank');
    if (fragment === 'wordpress')
      api.handlers.set('GET /api/v1/me', (r) =>
        ok(r, { owner: false, role: 'member', display_name: 'Member' }),
      );
    await page.goto('/chat#' + fragment);
    await expect(page.getByRole('button', { name: 'Excel ফর্মুলা' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'খসড়া নিন' })).toHaveCount(0);
    await expect(page.locator('[data-composer-input]')).toHaveValue('');
  }
});
