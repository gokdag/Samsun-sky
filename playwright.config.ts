import { defineConfig } from '@playwright/test';

/**
 * The tests fly the real application in the installed Google Chrome, on the real GPU.
 * Two at a time: more would share one GPU so thinly that nothing resembles normal play.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'data-cache/e2e',
  timeout: 60_000,
  fullyParallel: true,
  workers: Number(process.env.SKY_WORKERS ?? 2),
  reporter: [['list']],
  use: {
    baseURL: process.env.SKY_URL ?? 'http://localhost:5188/',
    channel: 'chrome',
    viewport: { width: 1280, height: 720 },
    deviceScaleFactor: 1,
    launchOptions: { args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required'] },
  },
  webServer: { command: 'npx vite --port 5188 --strictPort', url: 'http://localhost:5188/', reuseExistingServer: true, timeout: 30_000 },
});
