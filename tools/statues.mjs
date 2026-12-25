// Frame rate of the real app while it circles slowly around the statues, from close by and by day and night.
//   node tools/statues.mjs [WxH] [quality] [seconds per view] [name,name]
// Measured against a 60 Hz display, as a rider sees it. gpu_ms shows how much of the 16.7 ms is really needed.
import { readFileSync } from 'node:fs';
import { launch, URL_BASE } from './browser.mjs';
const [size = '1920x1080', quality = 'high', seconds = '6', only = ''] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
// each a slow circle around what stands there: file, hour, metres from its middle, height above its ground, where the circle begins (degrees, 0 = in front) and how far it goes
const VIEWS = JSON.parse(readFileSync(new URL('./statues.json', import.meta.url), 'utf8'));
const { browser, page, errors } = await launch({ width: w, height: h, scale: 1, uncapped: false });
await page.goto(`${URL_BASE}?live=0&quality=${quality}`);
await page.waitForFunction(() => document.body.dataset.ready === '1' || globalThis.__skyError, null, { timeout: 60000 });
const rows = await page.evaluate(async ([sec, views]) => {
  const { app } = globalThis.__sky;
  const { engine } = app;
  const out = [];
  app.fly();
  for (const { name, file, hour, far, high, from, turn } of views) {
    const o = engine.monuments.places.find((p) => p.site.files.some(([f]) => f === file));
    const { at, heading } = o.site;
    app.set('hour', hour);
    const put = (share) => {
      const a = ((heading + from + turn * share) * Math.PI) / 180;
      app.flight.place(at[0] + far * Math.sin(a), at[1] + high, at[2] - far * Math.cos(a), a + Math.PI, 0);
    };
    put(0);
    const t0 = performance.now();
    while (!engine.monuments.settled(at[0], at[2]) || performance.now() - t0 < 2500) { put(0); await new Promise(requestAnimationFrame); }
    const [gaps, gpu, js] = [[], [], []];
    const step = app.step;
    app.step = function (dt) {
      const a = performance.now();
      step.call(this, dt);
      js.push(performance.now() - a);
    };
    const begin = performance.now();
    let last = begin;
    while (last < begin + sec * 1000) {
      put((last - begin) / sec / 1000);
      await new Promise(requestAnimationFrame);
      const t = performance.now();
      gaps.push(t - last);
      last = t;
      if (app.timer.ms) gpu.push(app.timer.ms);
    }
    delete app.step;
    const q = (a, f) => +([...a].sort((x, y) => x - y)[Math.min(a.length - 1, Math.floor(a.length * f))] ?? 0).toFixed(1);
    const info = engine.renderer.info;
    out.push({ name, fps: +((1000 * gaps.length) / gaps.reduce((s, g) => s + g, 0)).toFixed(1), worst: q(gaps, 1), cpu: q(js, 0.5), cpu_worst: q(js, 1), gpu_ms: q(gpu, 0.5), scale: +engine.scale.toFixed(2), geometries: info.memory.geometries, textures: info.memory.textures });
  }
  return out;
}, [Number(seconds), VIEWS.filter((v) => !only || only.split(',').some((k) => v.name.includes(k)))]);
for (const r of rows) console.log(JSON.stringify(r));
if (errors.length) console.log(errors.slice(0, 3));
await browser.close();
