// How long until the first picture and until the landscape is complete, with an empty cache.
//   node tools/startup.mjs [runs] [query]
import { launch, URL_BASE } from './browser.mjs';
const [runs = '3', query = ''] = process.argv.slice(2);
const rows = [];
for (let i = 0; i < Number(runs); i++) {
  const { browser, page, errors } = await launch({ width: 1600, height: 900 });
  // by folder: t landscape, b buildings, s structures, tex ground textures. Counted here, because the page does not see what its workers load
  const load = {};
  page.on('response', (r) => {
    const { pathname } = new URL(r.url());
    if (!pathname.includes('/data/') || !r.ok()) return;
    const folder = pathname.match(/\/data\/(\w+)\//)?.[1] ?? 'other';
    const l = (load[folder] ??= { files: 0, MB: 0 });
    l.files++;
    l.MB += Number(r.headers()['content-length'] ?? 0) / 1e6;
  });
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
  const row = await page.evaluate(() => {
    const m = globalThis.__marks;
    return { app_s: +(m.app / 1000).toFixed(2), ready_s: +(m.ready / 1000).toFixed(2), tiles: globalThis.__sky.engine.store.tiles.size, layers: globalThis.__sky.engine.store.stats };
  });
  const total = Object.values(load).reduce((s, l) => s + l.MB, 0);
  rows.push({ ...row, MB: +total.toFixed(1), load: Object.fromEntries(Object.entries(load).map(([k, l]) => [k, `${l.MB.toFixed(1)} MB in ${l.files}`])) });
  if (errors.length) console.log(errors.slice(0, 3));
  await browser.close();
}
for (const r of rows) console.log(JSON.stringify(r));
