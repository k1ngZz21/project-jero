// Phase 5 features on all three dashboards: Isolation Lens, Failure Injection,
// Before/After snapshots and the Transaction Timeline. Runs against the TEST databases.
import { expect, test, type Page } from '@playwright/test';
import { expectConnected, lastTx, startTransaction, tileValue, txBar } from './helpers';

test.describe.configure({ mode: 'serial' });

const inspector = (page: Page) => page.getByRole('region', { name: 'Transaction inspector' });

/** `committedBefore` is the tile value read BEFORE the transaction started. */
async function injectAndCheck(page: Page, watchTile: string, committedBefore: string) {
  await page.getByRole('region', { name: 'Failure injection' }).getByRole('button', { name: 'Inject failure' }).click();

  // The database rejected the operation and the API rolled the whole transaction back.
  await expect(lastTx(page)).toContainText('ROLLED BACK');
  await expect(page.getByRole('button', { name: 'Start transaction' })).toBeVisible();
  await expect(tileValue(page, watchTile)).toHaveText(committedBefore);

  // Before / after: the inspector switches to it and shows the database is unchanged.
  const diff = inspector(page).getByTestId('before-after');
  await expect(diff).toContainText('ROLLED BACK');
  await expect(diff).toContainText('identical to the BEFORE snapshot');

  // Timeline: BEGIN, the pending operation, the failed operation, ROLLBACK.
  await inspector(page).getByRole('tab', { name: 'Timeline' }).click();
  const tl = inspector(page).getByTestId('timeline');
  await expect(tl.locator('li')).toHaveCount(4);
  await expect(tl.locator('li').first()).toContainText('BEGIN');
  await expect(tl.locator('li.tl-failed')).toHaveCount(1);
  await expect(tl.locator('li').last()).toContainText('ROLLBACK');
}

test('MySQL: lens shows a pending transfer only inside the transaction; injection rolls back', async ({ page }) => {
  await page.goto('/mysql');
  await expectConnected(page);
  await expect(tileValue(page, 'Units in stock')).not.toHaveText('—');
  const committedBefore = (await tileValue(page, 'Units in stock').textContent())!;
  await startTransaction(page);

  await page.getByRole('button', { name: 'New stock transfer' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Stock transfer' });
  await dialog.getByLabel('Quantity *').fill('4');
  await dialog.getByRole('button', { name: 'Transfer stock' }).click();
  await expect(txBar(page)).toContainText('1 pending change');

  const lens = inspector(page).getByTestId('lens');
  await expect(lens).toContainText('differences between your transaction and committed data');
  await expect(lens.locator('tr[data-lens="new"]')).toHaveCount(1); // the transfer row
  await expect(lens.locator('tr[data-lens="changed"]')).toHaveCount(2); // source and destination stock

  await injectAndCheck(page, 'Units in stock', committedBefore);
});

test('SQLite: injection of a duplicate pack rolls back', async ({ page }) => {
  await page.goto('/sqlite');
  await expectConnected(page);
  await expect(tileValue(page, 'Packs in stock')).not.toHaveText('—');
  const committedBefore = (await tileValue(page, 'Packs in stock').textContent())!;
  await startTransaction(page);

  await page.getByRole('button', { name: 'Issue relief pack' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Issue relief pack' });
  const family = dialog.getByLabel('Family');
  await family.selectOption((await family.locator('option', { hasText: 'FAM-0005' }).getAttribute('value'))!);
  await dialog.getByLabel('Pack type').selectOption('water');
  await dialog.getByRole('button', { name: 'Issue pack' }).click();
  await expect(txBar(page)).toContainText('1 pending change');
  await expect(inspector(page).getByTestId('lens').locator('tr[data-lens="new"]')).toHaveCount(1);

  await injectAndCheck(page, 'Packs in stock', committedBefore);
});

test('MongoDB: injection of an invalid dispatch aborts the transaction', async ({ page }) => {
  await page.goto('/mongo');
  await expectConnected(page);
  await expect(tileValue(page, 'Dispatches')).not.toHaveText('—');
  const committedBefore = (await tileValue(page, 'Dispatches').textContent())!;
  await startTransaction(page);

  const row = page.getByRole('row').filter({ hasText: 'Residential fire in coastal community' });
  await row.getByRole('button', { name: 'Dispatch' }).click();
  const dialog = page.getByRole('dialog', { name: /Approve & dispatch/ });
  await dialog.getByLabel('Relief packs *').fill('25');
  await dialog.getByLabel('Vehicle *').fill('Truck 2');
  await dialog.getByLabel('Team *').fill('Team Alpha');
  await dialog.getByRole('button', { name: 'Approve & dispatch' }).click();
  await expect(txBar(page)).toContainText('pending change');
  await expect(inspector(page).getByTestId('lens').locator('tr[data-lens="new"]')).toHaveCount(1);

  await injectAndCheck(page, 'Dispatches', committedBefore);
});

test('commit shows the real change in the before/after view', async ({ page }) => {
  await page.goto('/sqlite');
  await expectConnected(page);
  await startTransaction(page);
  await page.getByRole('button', { name: 'Issue relief pack' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Issue relief pack' });
  const family = dialog.getByLabel('Family');
  await family.selectOption((await family.locator('option', { hasText: 'FAM-0005' }).getAttribute('value'))!);
  await dialog.getByLabel('Pack type').selectOption('hygiene');
  await dialog.getByRole('button', { name: 'Issue pack' }).click();
  await expect(txBar(page)).toContainText('1 pending change');
  await txBar(page).getByRole('button', { name: 'Commit' }).click();

  const diff = inspector(page).getByTestId('before-after');
  await expect(diff).toContainText('COMMITTED');
  await expect(diff.locator('li.added')).toHaveCount(1);   // the new distribution
  await expect(diff.locator('li.changed')).toHaveCount(1); // hygiene stock went down by one
});
