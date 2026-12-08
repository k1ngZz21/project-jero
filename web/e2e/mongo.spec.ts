// MongoDB Field Reports dashboard -> MongoDB API -> reliefnet_test (replica set rs0).
import { expect, test, type Page } from '@playwright/test';
import { expectConnected, lastTx, startTransaction, tileValue, txBar } from './helpers';

test.describe.configure({ mode: 'serial' });

const FLOOD = 'Riverside flooding after continuous rain';
const FIRE = 'Residential fire in coastal community';

test.beforeEach(async ({ page }) => {
  await page.goto('/mongo');
  await expectConnected(page);
  await expect(tileValue(page, 'Dispatches')).not.toHaveText('—');
});

async function dispatch(page: Page, title: string, packs: string) {
  await page.getByRole('row').filter({ hasText: title }).getByRole('button', { name: 'Dispatch' }).click();
  const dialog = page.getByRole('dialog', { name: `Approve & dispatch: ${title}` });
  await dialog.getByLabel('Relief packs *').fill(packs);
  await dialog.getByLabel('Vehicle *').fill('Truck 3');
  await dialog.getByLabel('Team *').fill('Team Bravo');
  await dialog.getByRole('button', { name: 'Approve & dispatch' }).click();
  return dialog;
}

test('abortTransaction discards a pending dispatch', async ({ page }) => {
  const before = await tileValue(page, 'Dispatches').textContent();
  await startTransaction(page);
  const dialog = await dispatch(page, FIRE, '40');
  await expect(dialog).toBeHidden();
  await expect(txBar(page)).toContainText('pending change');
  await expect(tileValue(page, 'Dispatches')).toHaveClass(/pending/);

  await txBar(page).getByRole('button', { name: 'Rollback' }).click();
  await expect(lastTx(page)).toContainText('ROLLED BACK');
  await expect(tileValue(page, 'Dispatches')).toHaveText(before!);
});

test('commitTransaction saves dispatch and incident status together', async ({ page }) => {
  const before = Number(await tileValue(page, 'Dispatches').textContent());
  await startTransaction(page);
  await dispatch(page, FLOOD, '80');
  await expect(txBar(page)).toContainText('pending change');
  await txBar(page).getByRole('button', { name: 'Commit' }).click();
  await expect(lastTx(page)).toContainText('COMMITTED');

  await page.reload();
  await expect(tileValue(page, 'Dispatches')).toHaveText(String(before + 1));
  const row = page.getByRole('row').filter({ hasText: FLOOD });
  await expect(row).toContainText('dispatched');

  // Document viewer shows the stored document.
  await row.getByRole('button', { name: 'Document' }).click();
  const doc = page.getByRole('dialog', { name: FLOOD });
  await expect(doc).toContainText('"status"');
  await doc.getByRole('button', { name: 'Close' }).last().click();
});
