// MySQL Central Command dashboard -> MySQL API -> reliefnet_test.
import { expect, test } from '@playwright/test';
import { expectConnected, lastTx, startTransaction, tileValue, txBar } from './helpers';

test.describe.configure({ mode: 'serial' });

test.beforeEach(async ({ page }) => {
  await page.goto('/mysql');
  await expectConnected(page);
  await expect(tileValue(page, 'Transfers')).not.toHaveText('—');
});

async function transfer(page: import('@playwright/test').Page, quantity: string) {
  await page.getByRole('button', { name: 'New stock transfer' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Stock transfer' });
  await dialog.getByLabel('Quantity *').fill(quantity);
  await dialog.getByRole('button', { name: 'Transfer stock' }).click();
  return dialog;
}

test('rollback discards a pending transfer', async ({ page }) => {
  const before = await tileValue(page, 'Transfers').textContent();
  await startTransaction(page);

  const dialog = await transfer(page, '5');
  await expect(dialog).toBeHidden();
  await expect(txBar(page)).toContainText('1 pending change');
  await expect(tileValue(page, 'Transfers')).toHaveClass(/pending/);
  await page.getByRole('tab', { name: /Transfers/ }).click();
  await expect(page.locator('tr[data-state="pending-new"]')).toHaveCount(1);

  await txBar(page).getByRole('button', { name: 'Rollback' }).click();
  await expect(lastTx(page)).toContainText('ROLLED BACK');
  await expect(tileValue(page, 'Transfers')).toHaveText(before!);
  await expect(page.getByRole('button', { name: 'Start transaction' })).toBeVisible();
});

test('failed statement rolls back the whole transaction', async ({ page }) => {
  const before = await tileValue(page, 'Units in stock').textContent();
  await startTransaction(page);
  await transfer(page, '3');
  await expect(txBar(page)).toContainText('1 pending change');

  // Far more than any warehouse holds: the CHECK (quantity >= 0) constraint rejects it.
  const dialog = await transfer(page, '999999');
  await expect(dialog.getByRole('alert')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancel' }).click();

  await expect(lastTx(page)).toContainText('ROLLED BACK');
  await expect(page.getByRole('button', { name: 'Start transaction' })).toBeVisible();
  await expect(tileValue(page, 'Units in stock')).toHaveText(before!);
});

test('commit saves a transfer', async ({ page }) => {
  const before = Number((await tileValue(page, 'Transfers').textContent())!.replace(/,/g, ''));
  await startTransaction(page);
  await transfer(page, '7');
  await expect(txBar(page)).toContainText('1 pending change');
  await txBar(page).getByRole('button', { name: 'Commit' }).click();
  await expect(lastTx(page)).toContainText('COMMITTED');
  await expect(tileValue(page, 'Transfers')).toHaveText(String(before + 1));

  // Committed data survives a reload (it comes from the database, not page state).
  await page.reload();
  await expect(tileValue(page, 'Transfers')).toHaveText(String(before + 1));
});

test('audit trail keeps rolled-back attempts', async ({ page }) => {
  await page.getByRole('tab', { name: 'Audit trail' }).click();
  await expect(page.getByText(/rolled.back/i).first()).toBeVisible();
  await expect(page.getByText(/committed/i).first()).toBeVisible();
});
