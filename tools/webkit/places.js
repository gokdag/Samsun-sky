// Straight on from the take-off places at bridges, the airport and the sights, then hands off into the tunnel.
// webkit.mjs puts the list of places in front, as SPOTS.
const app = await ready();
const e = app.engine;
const out = { flight: [], tunnel_s: null };
const start = async (spot) => {
  const t = performance.now();
  app.spot(spot);
  while (app.busy) await nap(20);
  return +((performance.now() - t) / 1000).toFixed(1);
};
app.fly();
for (const spot of SPOTS) {
  const load_s = await start(spot);
  await nap(500);
  const gaps = [];
  let last = await new Promise(requestAnimationFrame);
  for (const end = performance.now() + 1500; performance.now() < end; ) {
    const t = await new Promise(requestAnimationFrame);
    gaps.push(t - last);
    last = t;
  }
  gaps.sort((a, b) => a - b);
  out.flight.push({ place: spot.id, load_s, per_s: +((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)).toFixed(1), worst: gaps.at(-1), size: `${e.width}x${e.height}` });
}
await start(SPOTS.find((q) => q.id === 'tunel'));
const before = app.flight.info.contacts;
for (const t = performance.now(); performance.now() - t < 20000 && out.tunnel_s === null; await nap(50)) {
  const s = app.flight.state;
  if (app.env.inside(s.x, s.z, s.y) === 2) out.tunnel_s = +((performance.now() - t) / 1000).toFixed(1);
}
out.contacts = app.flight.info.contacts - before;
out.failed = e.store.stats.failed;
out.gl = e.renderer.getContext().getError();
return JSON.stringify(out);
