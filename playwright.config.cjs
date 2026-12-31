// @ts-check
const { defineConfig, devices } = require('@playwright/test');

// A project's testIgnore replaces the top-level one, so each project repeats this.
const SCRATCH = ['**/_scratch/**'];

/**
 * @see https://playwright.dev/docs/test-configuration
 */
module.exports = defineConfig({
  testDir: './tests',
  /* Exploratory / scratch specs are not part of the canonical suite. */
  testIgnore: SCRATCH,
  /* Run tests in files in parallel */
  fullyParallel: true,
  /* Fail the build on CI if you accidentally left test.only in the source code. */
  forbidOnly: !!process.env.CI,
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 0,
  /* Two at a time on CI. See docs/testing-strategy.md for the measurement. */
  workers: process.env.CI ? 2 : undefined,
  /* On CI, stop before the 30-minute limit of the job in test.yml. When GitHub
   * ends the job instead, no report is written. */
  globalTimeout: process.env.CI ? 25 * 60 * 1000 : 0,
  /* On CI, also name each test in the job log while it runs.
   * See https://playwright.dev/docs/test-reporters */
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'html',
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:8000',

    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'on-first-retry',

    /* Take screenshot on failure */
    screenshot: 'only-on-failure',

    /* Record video on failure */
    video: 'retain-on-failure',
  },

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
      /* Perf specs run only in the dedicated `perf` project (workers: 1) so
       * they don't compete for CPU with parallel suites and produce noisy
       * timings. Visual-regression also stays out for the same reason. */
      testIgnore: [...SCRATCH, '**/performance.spec.js', '**/perf-*.spec.js'],
    },

    {
      name: 'webkit',
      use: { ...devices['Desktop Safari'] },
      testIgnore: [...SCRATCH, '**/performance.spec.js', '**/perf-*.spec.js'],
    },

    {
      /* Performance benchmarks. Single-worker, chromium-only, isolated from
       * other projects so timings stay stable. Run via `npm run test:perf`. */
      name: 'perf',
      use: { ...devices['Desktop Chrome'] },
      testMatch: ['**/performance.spec.js', '**/perf-*.spec.js'],
      fullyParallel: false,
      workers: 1,
    },

    /* Test against mobile viewports. */
    // {
    //   name: 'Mobile Chrome',
    //   use: { ...devices['Pixel 5'] },
    // },
    // {
    //   name: 'Mobile Safari',
    //   use: { ...devices['iPhone 12'] },
    // },

    /* Test against branded browsers. */
    // {
    //   name: 'Microsoft Edge',
    //   use: { ...devices['Desktop Edge'], channel: 'msedge' },
    // },
    // {
    //   name: 'Google Chrome',
    //   use: { ...devices['Desktop Chrome'], channel: 'chrome' },
    // },
  ],

  /* Run your local dev server before starting the tests */
  webServer: {
    command: 'python -m http.server 8000',
    url: 'http://localhost:8000',
    reuseExistingServer: !process.env.CI,
    timeout: 120 * 1000,
    /* The server reports every request on stderr; on CI that buries the test names. */
    stderr: process.env.CI ? 'ignore' : 'pipe',
  },
});
