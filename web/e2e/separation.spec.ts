// Each dashboard talks only to its own API, and keeps working when another API is down.
import { expect, test, type Page } from '@playwright/test';
import { expectConnected } from './helpers';

const APIS = {
  mysql: 'http://127.0.0.1:4001/api/mysql',
  sqlite: 'http://127.0.0.1:4002/api/sqlite',
  mongo: 'http://127.0.0.1:4003/api/mongo',
} as const;

function recordApiCalls(page: Page) {
  const urls: string[] = [];
  page.on('request', (r) => {
    const u = r.url();
    if (!u.startsWith('http://127.0.0.1:5173')) urls.push(u);
  });
  return urls;
}

for (const name of Object.keys(APIS) as (keyof typeof APIS)[]) {
  test(`/${name} sends requests only to the ${name} API`, async ({ page }) => {
    const urls = recordApiCalls(page);
    await page.goto(`/${name}`);
    await expectConnected(page);
    await page.getByRole('button', { name: 'Start transaction' }).click();
    await page.getByRole('button', { name: 'Rollback' }).click();
    await expect(page.getByRole('button', { name: 'Start transaction' })).toBeVisible();
    expect(urls.length).toBeGreaterThan(0);
    for (const u of urls) expect(u.startsWith(`${APIS[name]}/`), u).toBe(true);
  });
}

test('overview page calls only the three /health endpoints', async ({ page }) => {
  const urls = recordApiCalls(page);
  await page.goto('/');
  await expect(page.getByText(/^MySQL 8/)).toBeVisible();
  for (const u of urls) expect(u, u).toMatch(/\/api\/(mysql|sqlite|mongo)\/health$/);
});

test('a dashboard whose API is down says so; the others keep working', async ({ page }) => {
  await page.route('http://127.0.0.1:4002/**', (route) => route.abort('connectionrefused'));

  await page.goto('/sqlite');
  await expect(page.locator('.page-head .status')).toContainText('Disconnected');
  await expect(page.getByRole('button', { name: 'Start transaction' })).toBeDisabled();

  await page.goto('/mysql');
  await expectConnected(page);
  await page.goto('/mongo');
  await expectConnected(page);

  await page.goto('/');
  await expect(page.locator('.db-sqlite')).toContainText('API not reachable');
  await expect(page.locator('.db-mysql')).toContainText('MySQL 8');
});
