// Playwright config for verify-docvault journeys. Run it through scripts/drive.mjs, which sets the stack's
// E2E_* variables, VERIFY_EVIDENCE_DIR and NODE_PATH (so '@playwright/test' resolves from frontend/node_modules).
// A plain object, not defineConfig, so this file needs no import.
const evidence = process.env.VERIFY_EVIDENCE_DIR;
if (!process.env.E2E_BASE_URL || !evidence) throw new Error('Run journeys with scripts/drive.mjs, not npx playwright directly.');

export default {
  testDir: './journeys',
  testMatch: '*.journey.ts',
  outputDir: `${evidence}/playwright-output`,
  // A proof must not hide a flaky step behind a retry. One worker keeps sign-ins under the API's 10 a minute.
  retries: 0,
  workers: 1,
  timeout: 150_000,
  reporter: [['list'], ['json', { outputFile: `${evidence}/results.json` }]],
  use: {
    baseURL: process.env.E2E_BASE_URL,
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1366, height: 768 } } },
    { name: 'phone', use: { viewport: { width: 390, height: 844 } } },
  ],
};
