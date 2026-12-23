// Render the skyline in the app for tests/fixtures/skyline.json (made by pipeline/skyline.py) and compare.
//   node tools/skyline.mjs [outDir]
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { launch, URL_BASE } from './browser.mjs';

const views = JSON.parse(readFileSync(new URL('../tests/fixtures/skyline.json', import.meta.url), 'utf8'));
const out = process.argv[2];
const W = 1600;
const H = 900;
const { browser, page, errors } = await launch({ width: W, height: H });
await page.goto(`${URL_BASE}?manual=1&size=${W}x${H}&quality=high`);
await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 30000 });
const RAD = Math.PI / 180;
const report = [];
for (const v of views) {
  const r = await page.evaluate(async (view) => {
    const s = await globalThis.__sky.silhouette(view);
    const img = new Image();
    img.src = s.png;
    await img.decode();
    const c = document.createElement('canvas');
    [c.width, c.height] = [img.width, img.height];
    const g = c.getContext('2d');
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data;
    const top = [];
    for (let x = 0; x < c.width; x += 4) {
      let y = c.height - 1;
      // walk up from the bottom while the land is dark; the edge is where half the sky's brightness is reached
      while (y > 0 && d[(y * c.width + x) * 4 + 2] < 90) y--;
      top.push(y + 1);
    }
    return { top, png: s.png, alt: s.alt };
  }, { lon: v.lon, lat: v.lat, alt: v.alt, heading: v.grid, pitch: v.pitch, fov: v.fov });
  // pixel -> direction, written out here on purpose instead of using the app's camera
  const f = H / 2 / Math.tan((v.fov * RAD) / 2);
  const p = v.pitch * RAD;
  const app = r.top.map((y, i) => {
    const x = (i * 4 + 0.5 - W / 2) / f;
    const u = (H / 2 - y) / f;
    const fw = Math.cos(p) - u * Math.sin(p);
    const up = Math.sin(p) + u * Math.cos(p);
    return { az: v.azimuth + Math.atan2(x, fw) / RAD, el: Math.atan2(up, Math.hypot(x, fw)) / RAD };
  });
  const ref = (az) => {
    const i = (az - v.start) / v.step;
    const k = Math.floor(i);
    return k < 0 || k + 1 >= v.profile.length ? NaN : v.profile[k] + (v.profile[k + 1] - v.profile[k]) * (i - k);
  };
  const cost = (shift) => {
    const e = app.map((a) => a.el - ref(a.az + shift)).filter(Number.isFinite);
    const m = e.reduce((s, q) => s + q, 0) / e.length;
    return { mean: m, rms: Math.sqrt(e.reduce((s, q) => s + q * q, 0) / e.length), spread: Math.sqrt(e.reduce((s, q) => s + (q - m) ** 2, 0) / e.length), worst: Math.max(...e.map(Math.abs)) };
  };
  let shift = 0;
  let best = Infinity;
  for (let s = -1; s <= 1.0001; s += 0.01) {
    const c = cost(s).spread;
    if (c < best) [best, shift] = [c, s];
  }
  const c = cost(0);
  const row = { name: v.name, relief_deg: +(Math.max(...v.profile) - Math.min(...v.profile)).toFixed(2), mean_error_deg: +c.mean.toFixed(3), rms_error_deg: +c.rms.toFixed(3), worst_error_deg: +c.worst.toFixed(3), best_azimuth_shift_deg: +shift.toFixed(2), pixel_deg: +(v.fov / H).toFixed(3) };
  report.push(row);
  console.log(JSON.stringify(row));
  if (out) {
    mkdirSync(out, { recursive: true });
    writeFileSync(`${out}/sky_${v.name}.png`, Buffer.from(r.png.split(',')[1], 'base64'));
  }
}
writeFileSync(new URL('../docs/skyline.json', import.meta.url), JSON.stringify(report, null, 1));
for (const e of [...new Set(errors)].slice(0, 5)) console.log(e);
await browser.close();
