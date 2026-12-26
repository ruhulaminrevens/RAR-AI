import { expect, test } from '@playwright/test';
import { mockApi, ok, fail } from './fixtures';
import { evaluateDecisionOptions } from '../../shared/decision/intelligence';
import { prepareDecision, type DecisionRecord } from '../../shared/decision/workspace';

const path = '/api/v1/admin/decision-memory';
const settings = { theme: 'system', locale: 'en', memory_enabled: true, revision: 0 };

test('owner compares, explicitly saves, reloads, records feedback and deletes', async ({ page }) => {
  const api = await mockApi(page, settings);
  const records: DecisionRecord[] = [];
  api.handlers.set('GET ' + path, (route) => ok(route, { items: records, limit: 100 }));
  api.handlers.set('POST /api/v1/admin/decision-preview', (route) => {
    const body: unknown = route.request().postDataJSON();
    expect(JSON.stringify(body)).not.toContain('documentation');
    const result = evaluateDecisionOptions(body);
    return result ? ok(route, result) : fail(route, 400, 'VALIDATION');
  });
  api.handlers.set('POST ' + path, (route) => {
    const body = route.request().postDataJSON() as { id: string; draft: unknown };
    const parsed = prepareDecision(body.draft);
    if (!parsed.ok) return fail(route, 400, parsed.code);
    const record: DecisionRecord = {
      id: body.id,
      draft: parsed.draft,
      result: parsed.result,
      revision: 0,
      outcome: 'pending',
      feedback: '',
      created_at: Date.now(),
      updated_at: Date.now(),
    };
    records.push(record);
    api.handlers.set('PATCH ' + path + '/' + record.id, (r) => {
      const input = r.request().postDataJSON() as {
        outcome: DecisionRecord['outcome'];
        feedback: string;
        expected_revision: number;
      };
      expect(input.expected_revision).toBe(record.revision);
      Object.assign(record, {
        outcome: input.outcome,
        feedback: input.feedback,
        revision: record.revision + 1,
      });
      return ok(r, record);
    });
    api.handlers.set('DELETE ' + path + '/' + record.id, (r) => {
      expect(r.request().postDataJSON()).toEqual({ expected_revision: record.revision });
      records.splice(0, 1);
      return ok(r, { deleted: true });
    });
    return ok(route, record);
  });
  await page.goto('/settings/decisions');
  await expect(page.getByRole('heading', { name: 'Decision Intelligence' })).toBeVisible();
  await page
    .getByRole('textbox', { name: 'What decision do you need to make?', exact: true })
    .fill('Which documentation task?');
  await page.getByLabel('Decision domain').selectOption('planning');
  await page.getByLabel('Description 1').fill('Write documentation');
  await page.getByLabel('Description 2').fill('Format documentation');
  await page.getByLabel('Benefit (0–100) 1').fill('90');
  await page.getByLabel('Effort (0–100) 1').fill('20');
  await page.getByLabel('Verified evidence (0–100) 1').fill('85');
  await page.getByLabel('Risk 1').selectOption('low');
  await page.getByLabel('Reversible').first().check();
  await page.getByRole('button', { name: 'Evaluate decision' }).click();
  await expect(page.getByRole('button', { name: 'Save to Decision Memory' })).toBeVisible();
  expect(api.calls).not.toContain('POST ' + path);
  await page.getByRole('button', { name: 'Save to Decision Memory' }).click();
  await expect(page.getByText('Which documentation task?', { exact: true })).toBeVisible();
  await page.reload();
  await page.getByText('Which documentation task?', { exact: true }).click();
  await expect(page.getByText('Advisory only. No authorization or action is granted.')).toBeVisible();
  await page.getByRole('button', { name: 'Edit feedback' }).click();
  await page.getByLabel('Observed outcome').selectOption('helpful');
  await page.getByLabel('Outcome notes (optional)').fill('Reviewed the result.');
  await page.getByRole('button', { name: 'Save feedback' }).click();
  await expect(page.getByText('Reviewed the result.')).toBeVisible();
  await page.getByRole('button', { name: 'Use as new draft' }).click();
  await expect(page.getByLabel('Decision domain')).toHaveValue('unknown');
  await expect(page.getByLabel('Verified evidence (0–100) 1')).toHaveValue('0');
  await page.getByRole('button', { name: 'Delete record' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Delete record' }).click();
  await expect(page.getByText('No saved decisions yet.')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
});

test('AI alternatives require explicit Chat handoff; imported risk and evidence remain unverified', async ({
  page,
}) => {
  const api = await mockApi(page, settings);
  api.handlers.set('GET ' + path, (route) => ok(route, { items: [], limit: 100 }));
  await page.goto('/settings/decisions');
  await page
    .getByRole('textbox', { name: 'What decision do you need to make?', exact: true })
    .fill('Plan documentation tasks');
  await page.getByLabel('Decision domain').selectOption('finance');
  await page.getByText('AI-assisted alternatives', { exact: true }).click();
  await page.getByRole('button', { name: 'Prepare AI prompt' }).click();
  await expect(page.getByLabel('Review AI prompt before copying')).toHaveCount(0);
  await page.getByLabel('Decision domain').selectOption('planning');
  await page.getByRole('button', { name: 'Prepare AI prompt' }).click();
  await expect(page.getByLabel('Review AI prompt before copying')).toHaveValue(/Plan documentation tasks/);
  await page.getByLabel('Paste AI suggestion JSON').fill(
    JSON.stringify([
      { label: 'Draft one', benefit: 80, effort: 20, risk: 'low' },
      { label: 'Draft two', benefit: 60, effort: 30 },
    ]),
  );
  await page.getByRole('button', { name: 'Use suggestions' }).click();
  await expect(page.getByText('Expected a JSON array', { exact: false })).toBeVisible();
  await page.getByLabel('Paste AI suggestion JSON').fill(
    JSON.stringify([
      { label: 'Draft one', benefit: 80, effort: 20 },
      { label: 'Draft two', benefit: 60, effort: 30 },
    ]),
  );
  await page.getByRole('button', { name: 'Use suggestions' }).click();
  await expect(page.getByLabel('Description 1')).toHaveValue('Draft one');
  await expect(page.getByLabel('Decision domain')).toHaveValue('unknown');
  await expect(page.getByLabel('Risk 1')).toHaveValue('unknown');
  await expect(page.getByLabel('Verified evidence (0–100) 1')).toHaveValue('0');
  expect(api.calls.filter((key) => key.startsWith('POST '))).toEqual([]);
});
