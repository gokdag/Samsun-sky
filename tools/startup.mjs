// How long until the first picture and until the landscape is complete, with an empty cache.
//   node tools/startup.mjs [runs] [query]
import { launch, URL_BASE } from './browser.mjs';
const [runs = '3', query = ''] = process.argv.slice(2);
const rows = [];
for (let i = 0; i < Number(runs); i++) {
  const { browser, page, errors } = await launch({ width: 1600, height: 900 });
  await page.addInitScript(() => {
    const m = (globalThis.__marks = {});
    const tick = () => {
      const s = globalThis.__sky;
      if (s && !m.app) m.app = performance.now();
      if (document.body?.dataset.ready === '1') {
        m.ready = performance.now();
        return;
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto(`${URL_BASE}?live=0&${query}`);
  await page.waitForFunction(() => globalThis.__marks?.ready, null, { timeout: 60000 });
  rows.push(await page.evaluate(() => {
    const m = globalThis.__marks;
    const r = performance.getEntriesByType('resource');
    const own = r.filter((e) => e.name.includes('/data/'));
    return { app_s: +(m.app / 1000).toFixed(2), ready_s: +(m.ready / 1000).toFixed(2), requests: own.length, MB: +(own.reduce((s, e) => s + e.encodedBodySize, 0) / 1e6).toFixed(1), tiles: globalThis.__sky.engine.store.tiles.size, layers: globalThis.__sky.engine.store.stats };
  }));
  if (errors.length) console.log(errors.slice(0, 3));
  await browser.close();
}
for (const r of rows) console.log(JSON.stringify(r));
