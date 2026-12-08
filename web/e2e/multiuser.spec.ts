// Two independent users (separate browser contexts = separate API clients and tokens).
// One user's open transaction must not leak into, or be controllable by, the other.
import { expect, test, type Browser, type Page } from '@playwright/test';
import { expectConnected, lastTx, startTransaction, tileValue, txBar } from './helpers';

test.describe.configure({ mode: 'serial' });

async function user(browser: Browser, path: string) {
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  await page.goto(path);
  await expectConnected(page);
  return { ctx, page };
}

async function issue(page: Page, familyCode: string, packType: string) {
  await page.getByRole('button', { name: 'Issue relief pack' }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Issue relief pack' });
  const family = dialog.getByLabel('Family');
  await family.selectOption((await family.locator('option', { hasText: familyCode }).getAttribute('value'))!);
  await dialog.getByLabel('Pack type').selectOption(packType);
  await dialog.getByRole('button', { name: 'Issue pack' }).click();
  return dialog;
}

test('MySQL: user B never sees user A\'s pending transfer, then sees it after COMMIT', async ({ browser }) => {
  const a = await user(browser, '/mysql');
  const b = await user(browser, '/mysql');
  try {
    await expect(tileValue(b.page, 'Transfers')).not.toHaveText('—');
    const committed = Number((await tileValue(b.page, 'Transfers').textContent())!.replace(/,/g, ''));

    await startTransaction(a.page);
    await a.page.getByRole('button', { name: 'New stock transfer' }).first().click();
    const dialog = a.page.getByRole('dialog', { name: 'Stock transfer' });
    await dialog.getByLabel('Quantity *').fill('2');
    await dialog.getByRole('button', { name: 'Transfer stock' }).click();
    await expect(tileValue(a.page, 'Transfers')).toHaveText(String(committed + 1));

    // B reloads: still committed data, no transaction of its own, no pending rows.
    await b.page.reload();
    await expect(tileValue(b.page, 'Transfers')).toHaveText(String(committed));
    await expect(b.page.getByRole('button', { name: 'Start transaction' })).toBeVisible();
    await expect(b.page.locator('tr[data-state^="pending"]')).toHaveCount(0);

    await txBar(a.page).getByRole('button', { name: 'Commit' }).click();
    await expect(lastTx(a.page)).toContainText('COMMITTED');
    await b.page.reload();
    await expect(tileValue(b.page, 'Transfers')).toHaveText(String(committed + 1));
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});

test('SQLite: user B is refused (write lock) while user A\'s transaction is open', async ({ browser }) => {
  const a = await user(browser, '/sqlite');
  const b = await user(browser, '/sqlite');
  try {
    await startTransaction(a.page);
    await expect((await issue(a.page, 'FAM-0002', 'medical'))).toBeHidden();
    await expect(txBar(a.page)).toContainText('1 pending change');

    // B writes without a transaction: SQLite's single write lock is held by A -> 409.
    const blocked = await issue(b.page, 'FAM-0005', 'medical');
    await expect(blocked.getByRole('alert')).toContainText(/lock/i);
    await blocked.getByRole('button', { name: 'Cancel' }).click();

    // A is not affected by B's failed attempt.
    await expect(txBar(a.page)).toContainText('TRANSACTION ACTIVE');
    await txBar(a.page).getByRole('button', { name: 'Rollback' }).click();
    await expect(lastTx(a.page)).toContainText('ROLLED BACK');

    // Lock released: B's write now succeeds.
    await expect(await issue(b.page, 'FAM-0005', 'medical')).toBeHidden();
  } finally {
    await a.ctx.close();
    await b.ctx.close();
  }
});
