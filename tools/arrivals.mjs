// How long a jump to each take-off place takes, until the landscape there is complete. A place that needs far longer
// than the others, or that keeps loading while the rider flies straight on, means that the tile store runs in circles.
//   node tools/arrivals.mjs [quality] [WxH]
import { SPOTS } from '../src/app/spots.ts';
import { launch, URL_BASE } from './browser.mjs';
const [quality = 'high', size = '1920x1080'] = process.argv.slice(2);
const [width, height] = size.split('x').map(Number);
const { browser, page, errors } = await launch({ width, height, uncapped: false });
await page.goto(`${URL_BASE}?live=0&quality=${quality}`);
await page.waitForFunction(() => document.body.dataset.ready === '1' || globalThis.__skyError, null, { timeout: 60000 });
const rows = await page.evaluate(async (spots) => {
  const { app } = globalThis.__sky;
  const { stats } = app.engine.store;
  const nap = (ms) => new Promise((r) => setTimeout(r, ms));
  const out = [];
  app.fly();
  for (const s of spots) {
    const t0 = performance.now();
    const before = stats.requested;
    app.spot(s);
    while (app.busy) await nap(15);
    const seconds = (performance.now() - t0) / 1000;
    const there = stats.requested;
    await nap(1200);
    out.push({ place: s.id, ready_s: +seconds.toFixed(1), tiles: there - before, tiles_after: stats.requested - there, failed: stats.failed });
  }
  return out;
}, SPOTS);
for (const r of rows) console.log(JSON.stringify(r));
console.log(`${quality}: ${rows.length} places, longest ${Math.max(...rows.map((r) => r.ready_s))} s`);
if (errors.length) console.log(errors.slice(0, 3));
await browser.close();
