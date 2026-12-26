import { defineConfig } from '@playwright/test';

// Every test file starts its own server on its own database, so nothing here touches the demo data.
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 90_000,
  expect: { timeout: 12_000 },
  workers: 2,
  forbidOnly: !!process.env.CI,
  reporter: [['list']],
  globalSetup: './tests/e2e/global-setup.ts',
  use: { viewport: { width: 390, height: 844 }, locale: 'sw-TZ', timezoneId: 'Africa/Dar_es_Salaam', actionTimeout: 12_000, trace: 'retain-on-failure', screenshot: 'only-on-failure' },
});
