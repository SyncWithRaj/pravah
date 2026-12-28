import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir: 'tests',
  testMatch: '**/*.spec.ts',
  timeout: 60000,
  workers: 1,
  use: {
    baseURL: 'http://localhost:8080',
    ...(process.env.PLAYWRIGHT_CHROME
      ? { launchOptions: { executablePath: process.env.PLAYWRIGHT_CHROME } }
      : {}),
    trace: 'off',
    video: 'off',
    screenshot: 'off',
  },
  webServer: {
    command: 'pnpm dev',
    url: 'http://localhost:8080',
    reuseExistingServer: true,
  },
});
