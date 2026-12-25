import type { Page } from '@playwright/test';
import { decodePng } from '../png.ts';
import { expect, test } from './sky.ts';

interface Shown {
  file: string;
  /** Which of its levels is drawn, 0 = the finest, -1 = none. */
  level: number;
  levels: number;
  triangles: number;
}
/** What is drawn of the statues in this frame. */
const shown = (page: Page) => page.evaluate(() => {
  type Shape = { bright: { visible: boolean; geometry: { index: { count: number } } }[] };
  const { places } = globalThis.__sky.app.engine.monuments as unknown as { places: { ready: boolean; statues: { name: string; far: Shape; figures: { levels: Shape[] }[] }[] }[] };
  return Object.fromEntries(places.flatMap((o) => o.statues.map((s) => {
    const all = s.figures.length ? s.figures.map((f) => [...f.levels, s.far]) : [[s.far]]; // the far level shows all figures of a file at once
    const finest = all.map((l) => l.findIndex((q) => q.bright[0].visible)).filter((l) => l >= 0);
    const drawn = new Set([s.far, ...s.figures.flatMap((f) => f.levels)].flatMap((q) => q.bright).filter((m) => m.visible));
    return [s.name, { file: s.name, level: finest.length ? Math.min(...finest) : -1, levels: all[0].length, triangles: [...drawn].reduce((n, m) => n + m.geometry.index.count / 3, 0) }];
  })));
}) as Promise<Record<string, Shown>>;

/** Bring the rider to a place in the frame of a statue: metres to its right, up, and ahead of it, looking at its middle, standing still. */
const goTo = (page: Page, file: string, right: number, up: number, ahead: number) => page.evaluate(([f, r, u, a]) => {
  const { app } = globalThis.__sky;
  const { places } = app.engine.monuments as unknown as { places: { site: { files: [string, string][]; at: number[]; heading: number } }[] };
  const { at, heading } = places.find((o) => o.site.files.some(([n]) => n === f))!.site;
  const h = (heading * Math.PI) / 180;
  const [x, z] = [r * Math.cos(h) + a * Math.sin(h), r * Math.sin(h) - a * Math.cos(h)];
  app.flight.place(at[0] + x, at[1] + u, at[2] + z, Math.atan2(-x, z), 0);
  return at;
}, [file, right, up, ahead] as [string, number, number, number]);
const refused = (page: Page) => page.evaluate(() => (globalThis.__sky.app.engine.renderer.getContext() as WebGL2RenderingContext).getError());
const frames = (page: Page, n = 12) => page.evaluate((k) => new Promise<void>((done) => { const step = (i: number) => (i ? requestAnimationFrame(() => step(i - 1)) : done()); step(k); }), n);

test('the Statue of Honour stands complete before the rider who starts there, finer the closer he comes', async ({ sky }) => {
  // which level is drawn depends on the height of the picture: it must not shrink on a slow computer meanwhile
  await sky.page.addInitScript(() => localStorage.setItem('samsun-sky', JSON.stringify({ dynamic: false, live: false })));
  await sky.takeOff('onur');
  expect(await sky.page.evaluate(() => globalThis.__sky.app.engine.monuments.idle), 'its fine levels are there before the flight begins').toBe(true);
  await goTo(sky.page, 'onur-horse', -9, 4, 6);
  await frames(sky.page);
  const near = await shown(sky.page);
  const parts = Object.values(near).filter((s) => s.file.startsWith('onur'));
  expect(parts.length).toBeGreaterThan(1);
  for (const s of parts) expect(s.level, s.file).toBeGreaterThanOrEqual(0);
  expect(near['onur-horse'].level).toBeLessThan(2);
  await goTo(sky.page, 'onur-horse', -60, 25, 420);
  await frames(sky.page);
  const far = await shown(sky.page);
  for (const s of parts) {
    expect(far[s.file].level, s.file).toBe(far[s.file].levels - 1);
    expect(far[s.file].triangles, s.file).toBeLessThan(near[s.file].triangles / 2);
  }
  expect(await refused(sky.page)).toBe(0);
});

// that each figure is solid: tests/geo/structures.test.ts
test('a rider who goes straight at the statue, at the figure on the ship or at the group on the pier does not get into them', async ({ sky }) => {
  await sky.takeOff('onur', 'live=0');
  const contacts = () => sky.page.evaluate(() => globalThis.__sky.app.flight.info.contacts);
  for (const [file, high, reach] of [['onur-horse', 5.6, 14], ['bandirma', 1.1, 7], ['pier', 1.2, 7]] as const) {
    const at = await goTo(sky.page, file, reach, high, 0);
    const before = await contacts();
    const path = await sky.record(async () => {
      await sky.page.keyboard.down('w');
      await sky.page.waitForTimeout(6000);
      await sky.page.keyboard.up('w');
    });
    const nearest = Math.min(...path.map((p) => Math.hypot(p.x - at[0], p.z - at[2], (p.y - at[1] - high) * 0.5)));
    expect(nearest, `${file}: the way was towards it`).toBeLessThan(reach - 1);
    expect(nearest, `${file}: the eye stays outside`).toBeGreaterThan(0.45);
    if (file === 'onur-horse') expect(await contacts(), 'it touched the bronze').toBeGreaterThan(before);
  }
});

test('floodlights show the statue at night', async ({ sky }) => {
  await sky.page.addInitScript(() => localStorage.setItem('samsun-sky', JSON.stringify({ hour: 23, live: false })));
  await sky.takeOff('onur');
  await goTo(sky.page, 'onur-horse', -9, 3, 5);
  await frames(sky.page, 30);
  const r = await sky.page.evaluate(() => {
    const { engine } = globalThis.__sky.app;
    const { places } = engine.monuments as unknown as { places: { site: { lamps?: number[][] }; uniforms: Record<string, { value: { w: number }[] }> }[] };
    return { night: engine.shared.uNight.value as number, lamps: places.filter((o) => o.site.lamps).map((o) => [o.site.lamps?.length ?? 0, o.uniforms.uLamps.value.filter((v) => v.w !== 0).length]) };
  });
  expect(r.night).toBe(1);
  expect(r.lamps.length).toBeGreaterThan(0);
  for (const [told, used] of r.lamps) expect(used).toBe(told);
  // and seen: the middle of the picture, with the lamps and without them
  await sky.page.keyboard.press('KeyH');
  const brightness = async () => {
    await frames(sky.page, 20);
    const { width, height, data } = decodePng(await sky.page.screenshot({ type: 'png' }));
    let [sum, n] = [0, 0];
    for (let y = Math.round(height * 0.2); y < height * 0.75; y++) for (let x = Math.round(width * 0.35); x < width * 0.65; x++, n += 3) for (let c = 0; c < 3; c++) sum += data[(y * width + x) * 4 + c];
    return sum / n;
  };
  const lit = await brightness();
  await sky.page.evaluate(() => {
    const { places } = globalThis.__sky.app.engine.monuments as unknown as { places: { uniforms: Record<string, { value: { w: number }[] }> }[] };
    for (const o of places) for (const v of o.uniforms.uLamps.value) v.w = 0;
  });
  expect(lit).toBeGreaterThan((await brightness()) * 1.8);
  expect(await refused(sky.page)).toBe(0);
});
