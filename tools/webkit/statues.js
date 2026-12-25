// A slow circle around each statue, by day and at night.
// webkit.mjs puts the list of circles in front, as VIEWS (tools/statues.json).
const app = await ready();
const { engine: e, flight: f } = app;
const out = { flight: [], checks: {} };
app.fly();
for (const { name, file, hour, far, high, from, turn } of VIEWS) {
  const o = e.monuments.places.find((p) => p.site.files.some(([n]) => n === file));
  const { at, heading } = o.site;
  const put = (share) => {
    const a = ((heading + from + turn * share) * Math.PI) / 180;
    f.place(at[0] + far * Math.sin(a), at[1] + high, at[2] - far * Math.cos(a), a + Math.PI, 0);
  };
  app.set('hour', hour);
  const t0 = performance.now();
  put(0);
  while (!e.monuments.settled(at[0], at[2]) && performance.now() - t0 < 20000) { put(0); await nap(30); }
  const load_s = +((performance.now() - t0) / 1000).toFixed(1);
  for (const t = performance.now(); performance.now() - t < 1500; ) { put(0); await new Promise(requestAnimationFrame); }
  const gaps = [];
  let last = await new Promise(requestAnimationFrame);
  const begin = performance.now();
  while (performance.now() < begin + 3000) {
    put((performance.now() - begin) / 3000);
    const t = await new Promise(requestAnimationFrame);
    gaps.push(t - last);
    last = t;
  }
  const finest = o.statues.map((s) => Math.min(...s.figures.map((g) => g.levels.findIndex((l) => l.bright[0].visible)).filter((l) => l >= 0)));
  out.flight.push({ name, load_s, per_s: +((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)).toFixed(1), worst: Math.round(Math.max(...gaps)), level: finest.every(Number.isFinite) ? Math.min(...finest) : Infinity, size: `${e.width}x${e.height}` });
}
out.checks['every statue came with its fine levels'] = out.flight.every((v) => Number.isFinite(v.level));
out.checks['they came before the rider could look at them for long'] = out.flight.every((v) => v.load_s < 6);
out.checks['no graphics error'] = e.renderer.getContext().getError() === 0;
return JSON.stringify(out);
