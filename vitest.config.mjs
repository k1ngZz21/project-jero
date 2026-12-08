import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.mjs'],
    env: { RELIEFNET_ENV: 'test' }, // config.mjs then selects reliefnet_test / reliefnet.test.db
    fileParallelism: false,
    testTimeout: 20000,
    hookTimeout: 30000,
  },
});
