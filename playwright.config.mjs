import { defineConfig } from '@playwright/test';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
export default defineConfig({
  testDir: './tests/browser',
  outputDir: join(tmpdir(), 'new-year-browser-results'),
  workers: 1,
  reporter: 'list',
  use: { browserName: 'chromium', channel: 'chrome', permissions: ['clipboard-read', 'clipboard-write'], trace: 'off' },
  projects: [
    { name: 'desktop', use: { viewport: { width: 1280, height: 1000 } } },
    { name: 'mobile', use: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } },
  ],
  webServer: { command: 'npm run dev', url: 'http://127.0.0.1:4174', reuseExistingServer: !process.env.CI, timeout: 15000 },
});
