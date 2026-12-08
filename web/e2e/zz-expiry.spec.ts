// An abandoned transaction is rolled back by the server after the idle timeout (45 s),
// and the dashboard reports it. Named zz- so this slow test runs last.
import { expect, test } from '@playwright/test';
import { expectConnected, lastTx, startTransaction, tileValue, txBar } from './helpers';

test('idle transaction expires and is rolled back by the server', async ({ page }) => {
  test.setTimeout(120_000);
  await page.goto('/mysql');
  await expectConnected(page);
  await expect(tileValue(page, 'Transfers')).not.toHaveText('—');
  const committed = (await tileValue(page, 'Transfers').textContent())!;

  await startTransaction(page);
  await page.getByRole('button', { name: 'New stock transfer' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Stock transfer' });
  await dialog.getByLabel('Quantity *').fill('1');
  await dialog.getByRole('button', { name: 'Transfer stock' }).click();
  await expect(txBar(page)).toContainText('1 pending change');
  await expect(txBar(page).locator('.countdown')).toBeVisible();

  // Do nothing. The API's sweeper rolls the transaction back; the dashboard notices on its next poll.
  await expect(lastTx(page)).toContainText('EXPIRED', { timeout: 70_000 });
  await expect(lastTx(page)).toContainText(/Idle for more than 45 s/);
  await expect(tileValue(page, 'Transfers')).toHaveText(committed);

  // The expiry is in the database's audit trail.
  await page.getByRole('tab', { name: 'Audit trail' }).click();
  await expect(page.locator('.badge.expired').first()).toBeVisible();
});
