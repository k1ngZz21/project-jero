import { expect, type Page } from '@playwright/test';

/** Value shown on an overview tile, e.g. tile(page, 'Units in stock'). */
export const tileValue = (page: Page, label: string) =>
  page.locator('.tile').filter({ has: page.locator('.label', { hasText: new RegExp(`^${label}$`) }) }).locator('.value');

export const txBar = (page: Page) => page.getByRole('region', { name: 'Transaction controls' });

export async function startTransaction(page: Page) {
  await page.getByRole('button', { name: 'Start transaction' }).click();
  await expect(txBar(page).getByText('TRANSACTION ACTIVE')).toBeVisible();
}

export async function expectConnected(page: Page) {
  await expect(page.locator('.page-head .status')).toContainText('Connected');
}

/** The panel that shows the outcome of the last transaction. */
export const lastTx = (page: Page) => page.getByRole('region', { name: 'Last transaction' });
