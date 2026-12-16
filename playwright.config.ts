import { defineConfig } from '@playwright/test'

/**
 * End-to-end tests against the real engine: through the HTTP bridge by default, or the
 * desktop build when ARCA_E2E_APP is set (see tests/e2e/fixtures.ts).
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: { trace: 'off', screenshot: 'only-on-failure' },
})
