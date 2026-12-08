// SQLite Evacuation Kiosk dashboard -> SQLite API -> data/reliefnet.test.db.
import { expect, test, type Page } from '@playwright/test';
import { expectConnected, lastTx, startTransaction, tileValue, txBar } from './helpers';

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.goto('/sqlite');
  await expectConnected(page);
  await expect(tileValue(page, 'Packs in stock')).not.toHaveText('—');
});

async function issue(page: Page, familyCode: string, packType: string) {
  await page.getByRole('button', { name: 'Issue relief pack' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Issue relief pack' });
  const family = dialog.getByLabel('Family');
  const value = await family.locator('option', { hasText: familyCode }).getAttribute('value');
  await family.selectOption(value!);
  await dialog.getByLabel('Pack type').selectOption(packType);
  await dialog.getByRole('button', { name: 'Issue pack' }).click();
  return dialog;
}

test('duplicate pack violates UNIQUE and rolls back earlier pending changes', async ({ page }) => {
  const before = await tileValue(page, 'Packs in stock').textContent();
  await startTransaction(page);

  const ok = await issue(page, 'FAM-0002', 'water');
  await expect(ok).toBeHidden();
  await expect(txBar(page)).toContainText('1 pending change');
  await expect(tileValue(page, 'Packs in stock')).toHaveClass(/pending/);

  // FAM-0001 already received a food pack today (seed data).
  const dup = await issue(page, 'FAM-0001', 'food');
  await expect(dup.getByRole('alert')).toBeVisible();
  await dup.getByRole('button', { name: 'Cancel' }).click();

  await expect(lastTx(page)).toContainText('ROLLED BACK');
  await expect(tileValue(page, 'Packs in stock')).toHaveText(before!);
});

test('commit saves an issued pack', async ({ page }) => {
  const before = Number(await tileValue(page, 'Distributions today').textContent());
  await startTransaction(page);
  await issue(page, 'FAM-0003', 'hygiene');
  await expect(txBar(page)).toContainText('1 pending change');
  await page.getByRole('tab', { name: /Distributions/ }).click();
  await expect(page.locator('tr[data-state="pending-new"]')).toHaveCount(1);

  await txBar(page).getByRole('button', { name: 'Commit' }).click();
  await expect(lastTx(page)).toContainText('COMMITTED');
  await page.reload();
  await expect(tileValue(page, 'Distributions today')).toHaveText(String(before + 1));
});

test('autocommit write is saved immediately', async ({ page }) => {
  const before = Number(await tileValue(page, 'Distributions today').textContent());
  const dialog = await issue(page, 'FAM-0004', 'medical');
  await expect(dialog).toBeHidden();
  await expect(tileValue(page, 'Distributions today')).toHaveText(String(before + 1));
  await expect(page.getByRole('button', { name: 'Start transaction' })).toBeVisible();
});
