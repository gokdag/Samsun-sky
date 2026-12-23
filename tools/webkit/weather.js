// Flies through invented weather, from fair to foul, over the city and the forest. The first picture of each may not take longer than usual.
const app = await ready();
const e = app.engine;
const F = e.air.now.constructor;
const dry = { low: 0, mid: 0, high: 0, base: 900, top: 1700, rain: 0, melt: 2500, haze: 0.05, floor: 0, deep: 900, windE: 5, windN: -3, aloftE: 9, aloftN: -4, temp: 12, snowline: 9000, thunder: 0 };
const skies = {
  'few clouds': { low: 0.25, high: 0.6 },
  'broken clouds': { low: 0.6, mid: 0.3 },
  'overcast': { low: 1, haze: 0.12 },
  'rain': { low: 1, base: 650, top: 3200, rain: 4, haze: 0.7, deep: 650 },
  'snow': { low: 1, base: 700, top: 2400, rain: 2, melt: 0, snowline: 0, haze: 1.2, deep: 600, temp: -2 },
  'fog': { low: 1, base: 60, top: 260, haze: 13, floor: 100, deep: 45 },
  'thunderstorm': { low: 1, base: 700, top: 6500, rain: 9, thunder: 1, haze: 1.2, deep: 700 },
};
const watch = async (seconds) => {
  const gaps = [];
  let last = await new Promise(requestAnimationFrame);
  for (const end = performance.now() + seconds * 1000; performance.now() < end; ) {
    const t = await new Promise(requestAnimationFrame);
    gaps.push(t - last);
    last = t;
  }
  gaps.sort((a, b) => a - b);
  return { per_s: +((1000 * gaps.length) / gaps.reduce((a, b) => a + b, 0)).toFixed(1), worst: gaps.at(-1) };
};
app.settings.dynamic = false;
app.fly();
const out = { flight: [] };
for (const [place, x] of [['city', app.places.find('Samsun')], ['forest', app.places.find('Nebiyan Da\u011f\u0131')]]) {
  await app.teleport(x.x, x.z, place === 'city' ? 350 : 60, 3.9, 45);
  await nap(300);
  for (const [sky, v] of Object.entries(skies)) {
    const f = new F();
    f.fill({ ...dry, ...v });
    e.air.show(f, 0);
    const begins_ms = (await watch(0.35)).worst;
    app.flight.place(x.x, app.env.ground(x.x, x.z) + (place === 'city' ? 350 : 60), x.z, 3.9, 45);
    out.flight.push({ place, sky, begins_ms, ...(await watch(1.3)), size: `${e.width}x${e.height}` });
  }
}
out.gl = e.renderer.getContext().getError();
return JSON.stringify(out);
