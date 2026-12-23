// Frame pacing on the real screen of this Mac, whatever its refresh rate; the headless browser of the other tools is always 60 Hz.
//   node tools/display.mjs [quality] [seconds per leg] [WxH in points]
// Opens a separate, muted Chrome window behind the others (own temporary profile) and closes it again.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from '../node_modules/playwright/index.mjs';
import { URL_BASE } from './browser.mjs';
const [quality = 'high', seconds = '4', size = '1512x860'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const port = 9333;
const profile = mkdtempSync(join(tmpdir(), 'samsun-sky-'));
spawnSync('open', ['-g', '-n', '-a', 'Google Chrome', '--args', `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--no-first-run', '--no-default-browser-check', '--mute-audio',
  '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', '--disable-background-timer-throttling', `--window-size=${w},${h}`, '--window-position=0,40', `${URL_BASE}?live=0&quality=${quality}`]);
let browser;
for (let i = 0; i < 40 && !browser; i++) {
  browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`).catch(() => null);
  if (!browser) await new Promise((r) => setTimeout(r, 250));
}
if (!browser) throw new Error('Chrome did not start');
try {
  let page;
  for (let i = 0; i < 40 && !page; i++) {
    page = browser.contexts()[0]?.pages().find((p) => p.url().startsWith(URL_BASE));
    if (!page) await new Promise((r) => setTimeout(r, 250));
  }
  await page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 60000, polling: 250 });
  const rows = await page.evaluate(async (sec) => {
    const { app } = globalThis.__sky;
    const q = (a, f) => +([...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * f))] ?? 0).toFixed(1);
    const out = [];
    app.fly();
    for (const leg of [0, 1, 2, 4]) {
      app.mode = 'tour';
      await app.nextLeg(leg);
      await new Promise((r) => setTimeout(r, 3000));
      const refresh = [];
      const drawn = [];
      let last = 0;
      let shown = 0;
      let draws = 0;
      const step = app.step;
      app.step = function (dt) {
        draws++;
        step.call(this, dt);
      };
      const end = performance.now() + sec * 1000;
      let seen = 0;
      while (performance.now() < end) {
        const now = await new Promise(requestAnimationFrame);
        if (last) refresh.push(now - last);
        last = now;
        if (draws !== seen) {
          if (shown) drawn.push(now - shown);
          shown = now;
          seen = draws;
        }
      }
      delete app.step;
      const mean = drawn.reduce((s, g) => s + g, 0) / drawn.length;
      const uneven = drawn.filter((g, i) => i && Math.abs(g - drawn[i - 1]) > 4).length / drawn.length;
      out.push({ leg, visible: document.visibilityState, refresh_p10: q(refresh, 0.1), pictures_s: +(1000 / mean).toFixed(1), p50: q(drawn, 0.5), p95: q(drawn, 0.95), p99: q(drawn, 0.99), worst: q(drawn, 1), uneven_pct: +(uneven * 100).toFixed(1), gpu_ms: +app.timer.ms.toFixed(1), scale: +app.engine.scale.toFixed(2), every: app.pacer?.every ?? 1, canvas: `${app.engine.renderer.domElement.width}x${app.engine.renderer.domElement.height}` });
    }
    return out;
  }, Number(seconds));
  for (const r of rows) console.log(JSON.stringify(r));
} finally {
  const s = await browser.newBrowserCDPSession();
  await s.send('Browser.close').catch(() => {});
  await new Promise((r) => setTimeout(r, 800));
  rmSync(profile, { recursive: true, force: true });
}
process.exit(0);
