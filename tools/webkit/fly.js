// The six landscapes of the tour, then top speed across the Canik Mountains.
const app = await ready();
const ms = Math.round(performance.now());
const e = app.engine;
const gl = e.renderer.getContext();
const store = e.store;
const watch = async (seconds, each = () => {}) => {
  const gaps = [];
  let last = await new Promise(requestAnimationFrame);
  for (const end = performance.now() + seconds * 1000; performance.now() < end; ) {
    const t = await new Promise(requestAnimationFrame);
    gaps.push(t - last);
    last = t;
    each();
  }
  gaps.sort((a, b) => a - b);
  return { per_s: +((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)).toFixed(1), p99: gaps[Math.floor(gaps.length * 0.99)], worst: gaps.at(-1), size: `${e.width}x${e.height}` };
};
const out = { ready_s: ms / 1000, tour: [], fast: [] };
app.fly();
for (let i = 0; i < 6; i++) {
  app.mode = 'tour';
  const t = performance.now();
  await app.nextLeg(i);
  const load_s = +((performance.now() - t) / 1000).toFixed(1);
  await nap(300);
  out.tour.push({ load_s, ...(await watch(1.5)), trees: e.forest.drawn });
}
out.memory = await host('memory');
app.fly();
const at = app.places.find('Nebiyan Dağı') ?? { x: 0, z: 0 };
for (const boost of [false, true]) {
  await app.teleport(at.x, at.z, 900, 2.4, 320);
  const s = app.flight.state;
  app.flight.place(s.x, 1600, s.z, 2.4, 320);
  app.controls.touch.boost = boost;
  let [n, terrain, detail, top] = [0, 0, 0, 0];
  const here = (kind, level) => { const size = 655360 / 2 ** level; return !!store.resident(kind, level, Math.floor((s.x + 327680) / size), Math.floor((s.z + 327680) / size)); };
  const r = await watch(5, () => { n++; terrain += here('height', 7); detail += here('detail', 9); top = Math.max(top, app.flight.info.speed); });
  app.controls.touch.boost = false;
  out.fast.push({ speed: Math.round(top), ...r, terrain: terrain / n, detail: detail / n });
}
out.failed = store.stats.failed;
out.gl = gl.getError();
return JSON.stringify(out);
