import { defineConfig } from '@playwright/test';

const publishedUrl = 'https://amj0stm3.github.io/elsewhere/';
const deploymentUrl = process.env.SMOKE_BASE_URL ?? publishedUrl;
const baseURL = deploymentUrl.endsWith('/') ? deploymentUrl : deploymentUrl + '/';
if (baseURL !== publishedUrl) {
  throw new Error('SMOKE_BASE_URL must be the published Elsewhere HTTPS URL.');
}

// Playwright can attach an accessibility snapshot on failure even with tracing off.
process.env.PLAYWRIGHT_NO_COPY_PROMPT = '1';

export default defineConfig({
  testDir: './tests/smoke',
  testMatch: '**/*.spec.js',
  timeout: 120_000,
  expect: { timeout: 15_000 },
  workers: 1,
  retries: 0,
  forbidOnly: true,
  outputDir: './test-results/smoke',
  preserveOutput: 'never',
  reporter: [['./tests/smoke/reporter.js']],
  use: {
    baseURL,
    browserName: 'chromium',
    headless: true,
    locale: 'ru-RU',
    reducedMotion: 'reduce',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
    screenshot: 'off',
    trace: 'off',
    video: 'off',
    launchOptions: { args: ['--enable-unsafe-swiftshader'] },
  },
});
