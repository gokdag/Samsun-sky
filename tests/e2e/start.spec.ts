import { expect, test } from './sky.ts';

test('starts with a finished landscape, the menu and no errors', async ({ sky }) => {
  await sky.open();
  await expect(sky.page.getByRole('heading', { name: 'Samsun Sky' })).toBeVisible();
  await expect(sky.page.locator('.spots button')).toHaveCount(10);
  const r = await sky.page.evaluate(() => {
    const { app } = globalThis.__sky;
    app.step(0); // draw and read within one task, the canvas is not preserved
    const c = document.createElement('canvas');
    [c.width, c.height] = [160, 90];
    const g = c.getContext('2d')!;
    g.drawImage(app.engine.renderer.domElement, 0, 0, 160, 90);
    const d = g.getImageData(0, 0, 160, 90).data;
    const part = (y0: number, y1: number) => {
      const m = [0, 0, 0];
      let n = 0;
      for (let i = y0 * 160 * 4; i < y1 * 160 * 4; i += 4, n++) for (let k = 0; k < 3; k++) m[k] += d[i + k];
      return m.map((v) => v / n);
    };
    let lo = 255;
    let hi = 0;
    for (let i = 0; i < d.length; i += 4) {
      lo = Math.min(lo, d[i + 1]);
      hi = Math.max(hi, d[i + 1]);
    }
    const s = app.engine.store;
    return { sky: part(0, 25), ground: part(65, 90), lo, hi, failed: s.stats.failed, left: s.remaining, tiles: s.tiles.size };
  });
  expect(r.sky[2], 'the sky is bright and blue').toBeGreaterThan(110);
  expect(r.sky[2]).toBeGreaterThan(r.sky[0]);
  expect(r.sky[1], 'the ground is darker than the sky').toBeGreaterThan(r.ground[1]);
  expect(r.hi - r.lo, 'the picture has contrast').toBeGreaterThan(80);
  expect(r.failed).toBe(0);
  expect(r.left, 'only what comes into view while the start view glides on').toBeLessThan(40);
  expect(r.tiles).toBeGreaterThan(100);
});

for (const [hour, name] of [[5.5, 'at sunrise'], [20.5, 'after sunset']] as const) {
  test(`draws the whole landscape when it starts ${name}`, async ({ sky }) => {
    await sky.page.addInitScript((h) => localStorage.setItem('samsun-sky', JSON.stringify({ hour: h })), hour);
    await sky.open('spot=samsun');
    const r = await sky.page.evaluate(() => {
      const { app } = globalThis.__sky;
      const { renderer, buildings } = app.engine;
      app.step(0);
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const refused = gl.getError();
      return { hour: app.settings.hour, refused, houses: buildings.triangles };
    });
    expect(r.hour).toBe(hour);
    expect(r.refused, 'draw calls refused by the graphics driver').toBe(0);
    expect(r.houses).toBeGreaterThan(10_000);
  });
}

test('names its data sources', async ({ sky }) => {
  await sky.open();
  await sky.page.getByRole('button', { name: /^(Data and licences|Data sources|Sources|Veri|Kaynaklar)/ }).click();
  const text = await sky.page.locator('.sources').innerText();
  for (const s of ['OpenStreetMap', 'Copernicus', 'GEDTM30', 'WorldCover', 'Overture']) expect(text).toContain(s);
});

test('says so when the world data is missing', async ({ page }) => {
  await page.route('**/data/manifest.json', (r) => r.fulfill({ status: 404, body: '' }));
  await page.goto('./');
  await expect(page.getByRole('alert')).toContainText('npm run data');
});
