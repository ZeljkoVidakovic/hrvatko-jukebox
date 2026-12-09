import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './e2e',
  timeout: 120_000,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:8791',
    launchOptions: process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : undefined,
  },
  webServer: {
    command: 'node e2e/serve.mjs',
    url: 'http://127.0.0.1:8791/api/health',
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
