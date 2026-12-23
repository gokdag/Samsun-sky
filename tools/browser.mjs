// Shared launcher: installed Google Chrome, headless, on the real GPU (ANGLE Metal).
import { chromium } from '../node_modules/playwright/index.mjs';

export const URL_BASE = process.env.SKY_URL ?? 'http://localhost:5188/';

export async function launch({ width = 1280, height = 720, uncapped = true, scale = 1 } = {}) {
  const browser = await chromium.launch({
    channel: 'chrome',
    headless: true,
    args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--autoplay-policy=no-user-gesture-required', ...(uncapped ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : [])],
  });
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: scale });
  const errors = [];
  page.on('console', (m) => {
    if (m.type() === 'error' || m.type() === 'warning') errors.push(`${m.type()}: ${m.text()}`.slice(0, 4000));
  });
  page.on('pageerror', (e) => errors.push(`pageerror: ${e.message}\n${e.stack}`.slice(0, 3000)));
  return { browser, page, errors };
}
