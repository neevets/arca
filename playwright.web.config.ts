import { defineConfig } from '@playwright/test'

/**
 * End-to-end tests of the browser build (`pnpm build:site`): the engine compiled to
 * WebAssembly, running in a worker with its data in the browser's private storage.
 */
export default defineConfig({
  testDir: './tests/web',
  timeout: 60_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: 'http://localhost:4174',
    trace: 'off',
    screenshot: 'only-on-failure',
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    // Playwright cannot mock requests a service worker answers, so the tests that mock
    // Google run without it; the offline test turns it on for itself.
    serviceWorkers: 'block',
  },
  webServer: {
    // Serves dist-web/ with the headers (CSP) the deployed site has, from vercel.json.
    command: 'node scripts/serve-web.mjs 4174',
    url: 'http://localhost:4174',
    reuseExistingServer: !process.env.CI,
  },
})
