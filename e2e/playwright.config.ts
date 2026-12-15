import { defineConfig, devices } from '@playwright/test';

const PORT = 8788;

/**
 * End-to-end games against the real Worker (`wrangler dev`) serving the built web app,
 * with Spotify swapped for fixed test data. Uses the Chrome already on the machine.
 * Run with `npm run e2e` (builds the web app first).
 */
export default defineConfig({
  testDir: './tests',
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['list']] : 'list',
  use: {
    ...devices['Desktop Chrome'],
    channel: 'chrome',
    baseURL: `http://localhost:${PORT}`,
    viewport: { width: 420, height: 900 },
    trace: 'retain-on-failure',
  },
  webServer: {
    // Own storage folder, so a running `npm run dev` can't lock the test's lobbies (or see them).
    command: `npx wrangler dev --port ${PORT} --var MUSIC_FIXTURES:1 --persist-to .wrangler/e2e-state`,
    cwd: '../apps/worker',
    url: `http://localhost:${PORT}/api/health`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: { WRANGLER_SEND_METRICS: 'false' },
  },
});
