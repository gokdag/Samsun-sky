// Share of the sky that ends up covered for a wanted share, counted in two ways: in the map of cloud shadows under a high sun
// (6 x 1300 km²), and looking straight up at the clouds as they are drawn. The tables in src/sky/Air.ts come from here.
// node tools/cover.mjs
import { launch, URL_BASE } from './browser.mjs';

const { browser, page, errors } = await launch({ width: 320, height: 200 });
try {
  await page.goto(`${URL_BASE}?manual=1&size=320x200&quality=high`);
  await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 30000 });
  const rows = await page.evaluate(async () => {
    const { engine: e } = globalThis.__sky;
    const { Field } = await import('/src/weather/field.ts');
    const base = { low: 0, mid: 0, high: 0, base: 900, top: 1600, rain: 0, melt: 2500, haze: 0, floor: 0, deep: 900, windE: 0, windN: 0, aloftE: 0, aloftN: 0, temp: 15, snowline: 9000, thunder: 0 };
    e.date = new Date('2026-06-21T09:35:00Z');
    const gl = e.renderer.getContext();
    const show = (v) => { const f = new Field(); f.fill({ ...base, ...v }); e.air.show(f, 0); };
    const at = (x, y, z) => { e.position.set(x, y, z); e.clouds.reset(); };
    const shade = () => {
      const px = new Uint8Array(512 * 512);
      let n = 0, all = 0;
      for (const [x, z] of [[0, 0], [-60000, 20000], [50000, -30000], [20000, 40000], [-20000, -50000], [-90000, -10000]]) {
        at(x, 3000, z);
        for (let i = 0; i < 2; i++) { e.air.update(0.3, e.position, e.atmosphere.sunDir.y); e.render(0.001); }
        e.renderer.setRenderTarget(e.clouds.shadowRt);
        gl.readPixels(0, 0, 512, 512, gl.RED, gl.UNSIGNED_BYTE, px);
        e.renderer.setRenderTarget(null);
        for (const p of px) { all++; if (p < 94) n++; }                 // darker than exp(-1)
      }
      return n / all;
    };
    const above = () => {
      e.look(0, 89.9);
      let n = 0, all = 0;
      for (let i = 0; i < 70; i++) {
        at(((i * 0.61803399) % 1 - 0.5) * 170000, 100, ((i * 0.41421356) % 1 - 0.5) * 90000);
        e.render(0.001);
        const rt = e.clouds.cur, px = new Uint16Array(rt.width * rt.height * 4);
        e.renderer.readRenderTargetPixels(rt, 0, 0, rt.width, rt.height, px);
        for (let k = 3; k < px.length; k += 4) { all++; if (px[k] < 0x35eb) n++; }      // half floats: less than exp(-1) comes through
      }
      return n / all;
    };
    const out = [];
    for (let s = 0.1; s < 1.01; s += 0.1) {
      show({ low: s });
      const a = shade(), b = above();
      show({ mid: s });
      out.push([s, a, b, shade(), above()].map((v) => v.toFixed(2)));
    }
    return out;
  });
  console.log('wanted | low: shade, straight up | middle: shade, straight up');
  for (const r of rows) console.log(r.join('  '));
} finally {
  for (const e of [...new Set(errors)].slice(0, 5)) console.log(e);
  await browser.close();
}
