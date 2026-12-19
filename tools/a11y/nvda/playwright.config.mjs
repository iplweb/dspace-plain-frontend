// Playwright in the Windows guest: one Chromium window, one test at a time,
// NVDA started per test by @guidepup/playwright (tools/a11y/nvda/run.sh).
import { readFileSync } from 'node:fs';
import { devices } from '@playwright/test';
import { withGuidepup } from '@guidepup/playwright';

const job = JSON.parse(readFileSync(new URL('./job.json', import.meta.url), 'utf8'));

export default withGuidepup({
  // NVDA_GREP in run.sh: only the paths whose name matches
  ...(job.grep ? { grep: new RegExp(job.grep) } : {}),
  testDir: '.',
  testMatch: 'scenarios.spec.mjs',
  reportSlowTests: null,
  timeout: 6 * 60 * 1000,
  retries: 0,
  reporter: [['list']],
  outputDir: 'test-results',
  use: { actionTimeout: 20 * 1000, navigationTimeout: 30 * 1000 },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'], headless: false } }],
});
