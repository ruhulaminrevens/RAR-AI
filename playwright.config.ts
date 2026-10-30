import { defineConfig, devices } from '@playwright/test';

/**
 * Browser end-to-end tests against the built SPA (vite preview). API calls are
 * answered by per-test route mocks in tests/e2e/fixtures.ts, so no Access
 * identity, real D1 or AI provider is involved; the Worker itself is covered by
 * the workerd integration suite. E2E_CHROMIUM_PATH can point at a preinstalled
 * Chromium (sandbox); CI installs Playwright's own browser.
 */
const executablePath = process.env.E2E_CHROMIUM_PATH;

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  reporter: [['list']],
  use: {
    baseURL: 'http://127.0.0.1:4173',
    trace: 'off',
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } } },
    { name: 'mobile', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 780 } } },
  ],
  webServer: {
    command: 'npx vite preview --port 4173 --strictPort --host 127.0.0.1',
    url: 'http://127.0.0.1:4173/help',
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
