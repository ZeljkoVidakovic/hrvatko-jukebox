import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['test/**/*.test.ts'],
    testTimeout: 20000,
    hookTimeout: 20000,
    fileParallelism: false,
    env: {
      HJ_DISABLE_PLAYER: '1',
      HJ_DISABLE_WATCH: '1',
      HJ_DISABLE_MDNS: '1',
    },
  },
});
