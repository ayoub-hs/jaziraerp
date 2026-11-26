import { defineConfig, devices } from '@playwright/test';

const e2eServerPort = process.env.E2E_SERVER_PORT || '3012';

export default defineConfig({
  testDir: './e2e',
  globalSetup: './e2e/global-setup.ts',
  timeout: 45000,
  expect: {
    timeout: 10000
  },
  fullyParallel: false,
  workers: 1, // Single worker to avoid SQLite database locks/races
  retries: 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: 'http://127.0.0.1:5176',
    storageState: 'test-results/.auth/admin.json',
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: 'off'
  },
  projects: [
    {
      name: 'desktop-chrome',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1600, height: 900 }
      },
      testIgnore: /.*05.*\.spec\.ts/
    },
    {
      name: 'mobile-pos-384x725',
      use: {
        viewport: { width: 384, height: 725 },
        isMobile: true,
        hasTouch: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 13; Mobile POS Terminal) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
      },
      testMatch: /.*05.*\.spec\.ts/
    },
    {
      name: 'mobile-pos-384x790',
      use: {
        viewport: { width: 384, height: 790 },
        isMobile: true,
        hasTouch: true,
        userAgent: 'Mozilla/5.0 (Linux; Android 14; Mobile POS Terminal Tall) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36'
      },
      testMatch: /.*05.*\.spec\.ts/
    }
  ],
  webServer: [
    {
      command: 'bash scripts/start-e2e-server.sh',
      url: `http://127.0.0.1:${e2eServerPort}/api/health`,
      reuseExistingServer: false,
      timeout: 60000
    },
    {
      command: 'npx vite --config vite.e2e.config.ts',
      url: 'http://127.0.0.1:5176',
      reuseExistingServer: false,
      timeout: 60000
    }
  ]
});
