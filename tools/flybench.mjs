// Frame rate of the real app while the tour flies over six different landscapes.
//   node tools/flybench.mjs [WxH] [quality] [seconds per leg] [device pixel ratio] [weather] [famous]
// With "famous" it flies straight on from the take-off places at bridges, the airport and the sights instead.
// The weather is what differs from a clear day, e.g. '{"low":1,"base":650,"top":3200,"rain":4,"haze":0.7}'. Without it the app's own fair weather.
// Measured against a 60 Hz display, as a rider sees it. gpu_ms shows how much of the 16.7 ms is really needed.
import { SPOTS } from '../src/app/spots.ts';
import { launch, URL_BASE } from './browser.mjs';
const [size = '1600x900', quality = 'high', seconds = '6', dpr = '1', weather = '', places = ''] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const { browser, page, errors } = await launch({ width: w, height: h, scale: Number(dpr), uncapped: false });
await page.goto(`${URL_BASE}?live=0&quality=${quality}`);
await page.waitForFunction(() => document.body.dataset.ready === '1' || globalThis.__skyError, null, { timeout: 60000 });
const rows = await page.evaluate(async ([sec, weather, spots]) => {
  const { app } = globalThis.__sky;
  const { engine } = app;
  if (weather) {
    const f = new engine.air.now.constructor();
    f.fill({ low: 0, mid: 0, high: 0, base: 900, top: 1700, rain: 0, melt: 2500, haze: 0.05, floor: 0, deep: 900, windE: 5, windN: -3, aloftE: 9, aloftN: -4, temp: 12, snowline: 9000, thunder: 0, ...weather });
    engine.air.show(f, 0);
  }
  const out = [];
  app.fly();
  for (let leg = 0; leg < (spots?.length ?? 6); leg++) {
    const t0 = performance.now();
    if (spots) {
      app.spot(spots[leg]);
      while (app.busy) await new Promise(requestAnimationFrame);
    } else {
      app.mode = 'tour';
      await app.nextLeg(leg);
    }
    const load = performance.now() - t0;
    await new Promise((r) => setTimeout(r, 800));
    const gaps = [];
    const gpu = [];
    const js = [];
    const tiles = engine.store.stats.loaded;
    const step = app.step;
    app.step = function (dt) {
      const a = performance.now();
      step.call(this, dt);
      js.push(performance.now() - a);
    };
    let last = performance.now();
    const end = last + sec * 1000;
    while (last < end) {
      const now = await new Promise(requestAnimationFrame);
      const t = performance.now();
      gaps.push(t - last);
      last = t;
      void now;
      if (app.timer.ms) gpu.push(app.timer.ms);
    }
    delete app.step;
    const q = (a, f) => +([...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * f))] ?? 0).toFixed(1);
    out.push({ leg: spots ? spots[leg].id : leg, load_s: +(load / 1000).toFixed(1), fps: +((gaps.length / gaps.reduce((s, g) => s + g, 0)) * 1000).toFixed(1), p50: q(gaps, 0.5), p95: q(gaps, 0.95), p99: q(gaps, 0.99), worst: q(gaps, 1), gpu_ms: q(gpu, 0.5), js_ms: q(js, 0.5), js_p99: q(js, 0.99), scale: +engine.scale.toFixed(2), drawn: `${engine.width}x${engine.height}`, tiles: engine.store.stats.loaded - tiles, trees: engine.forest.drawn });
  }
  return out;
}, [Number(seconds), weather && JSON.parse(weather), places ? SPOTS.filter((s) => s.famous) : null]);
for (const r of rows) console.log(JSON.stringify(r));
if (errors.length) console.log(errors.slice(0, 3));
await browser.close();
