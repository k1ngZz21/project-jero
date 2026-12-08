// End-to-end tests: real Chrome -> real dashboards -> real APIs -> real TEST databases.
// The APIs are started with RELIEFNET_ENV=test, so they use reliefnet_test / reliefnet.test.db.
// reuseExistingServer is false on purpose: if development APIs are already running on these
// ports, the run fails instead of silently testing against development data.
import { defineConfig } from '@playwright/test';

const testEnv = { RELIEFNET_ENV: 'test' };

export default defineConfig({
  testDir: './e2e',
  fullyParallel: false,
  workers: 1,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  reporter: [['list']],
  globalSetup: './e2e/global-setup.ts',
  use: {
    baseURL: 'http://127.0.0.1:5173',
    channel: 'chrome',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  webServer: [
    { command: 'node ../server/mysql-api/server.mjs', url: 'http://127.0.0.1:4001/api/mysql/health', env: testEnv, reuseExistingServer: false, timeout: 30_000 },
    { command: 'node ../server/sqlite-api/server.mjs', url: 'http://127.0.0.1:4002/api/sqlite/health', env: testEnv, reuseExistingServer: false, timeout: 30_000 },
    { command: 'node ../server/mongo-api/server.mjs', url: 'http://127.0.0.1:4003/api/mongo/health', env: testEnv, reuseExistingServer: false, timeout: 30_000 },
    { command: 'npx vite --host 127.0.0.1 --port 5173 --strictPort', url: 'http://127.0.0.1:5173', reuseExistingServer: false, timeout: 60_000 },
  ],
});
