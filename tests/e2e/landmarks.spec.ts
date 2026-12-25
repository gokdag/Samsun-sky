import type { Page } from '@playwright/test';
import { expect, test } from './sky.ts';

const rain = (page: Page) => page.evaluate(() => {
  const { engine } = globalThis.__sky.app;
  const air = engine.air as unknown as { now: { constructor: new () => { fill(w: object): void } }; show(f: object, seconds: number): void };
  const f = new air.now.constructor();
  f.fill({ low: 1, mid: 0, high: 0, base: 1800, top: 4000, rain: 5, melt: 2900, haze: 0.4, floor: 0, deep: 900, windE: 5, windN: -3, aloftE: 9, aloftN: -4, temp: 14, snowline: 9000, thunder: 0 });
  air.show(f, 0);
});
const inside = (page: Page) => page.evaluate(() => {
  const { app } = globalThis.__sky;
  const { structures, precipitation } = app.engine;
  return { dusk: structures.dusk, below: structures.below, rain: precipitation.mesh.visible, contacts: app.flight.info.contacts, speed: app.flight.info.speed };
});

test('offers the sights of Samsun as take-off places', async ({ sky }) => {
  await sky.open();
  const names = () => sky.page.locator('.spots button').allInnerTexts();
  const nature = await names();
  await sky.page.getByRole('tab', { name: /^(Ünlü yerler|Landmarks)$/ }).click();
  await expect(sky.page.getByRole('tab', { name: /^(Ünlü yerler|Landmarks)$/ })).toHaveAttribute('aria-selected', 'true');
  const famous = await names();
  expect(famous).toHaveLength(14);
  expect(famous.filter((n) => nature.includes(n))).toEqual([]);
  // the list can be left again, and the keyboard reaches both
  await sky.page.getByRole('tab', { name: /^(Doğa|Landscapes)$/ }).focus();
  await sky.page.keyboard.press('Enter');
  expect(await names()).toEqual(nature);
  // choosing one of them brings the rider there
  await sky.page.getByRole('tab', { name: /^(Ünlü yerler|Landmarks)$/ }).click();
  await sky.page.locator('.spots button', { hasText: /Çetinkaya/ }).click();
  await sky.page.waitForFunction(() => !document.querySelector('.veil')!.classList.contains('on') && globalThis.__sky.app.mode === 'fly', null, { timeout: 30_000 });
  const far = await sky.page.evaluate(() => {
    const { app, lonLatToWorld } = globalThis.__sky;
    const p = lonLatToWorld(35.88382, 41.57024);
    return Math.hypot(app.flight.state.x - p.x, app.flight.state.z - p.z);
  });
  expect(far).toBeLessThan(400);
});

test('shows the ship in the harbour with its name', async ({ sky }) => {
  await sky.takeOff('bandirma');
  // the ride begins on deck, and names stand only over what is further off than 120 m: look from 250 m away
  await sky.page.evaluate(() => {
    const { app, lonLatToWorld } = globalThis.__sky;
    const { x, z } = lonLatToWorld(36.34186, 41.29306);
    app.flight.place(x, 17, z, (268 * Math.PI) / 180, 5);
  });
  await expect(sky.page.locator('.tag.landmark', { hasText: 'Bandırma Vapuru' })).toBeVisible();
  const r = await sky.page.evaluate(() => {
    const { app } = globalThis.__sky;
    const { renderer, structures } = app.engine;
    let drawn = 0;
    structures.group.traverseVisible((o) => {
      const g = (o as unknown as { geometry?: { drawRange: { count: number }; index: { count: number } | null } }).geometry;
      if (g?.index) drawn += Math.min(g.drawRange.count, g.index.count) / 3;
    });
    return { drawn, idle: structures.idle, refused: (renderer.getContext() as WebGL2RenderingContext).getError() };
  });
  expect(r.idle, 'every model near by is loaded').toBe(true);
  expect(r.drawn).toBeGreaterThan(20_000);
  expect(r.refused).toBe(0);
});

test('the broom finds its way through the Havza tunnel by itself, and no rain falls in there', async ({ sky }) => {
  await sky.takeOff('tunel', 'live=0');
  await rain(sky.page);
  await expect.poll(async () => (await inside(sky.page)).rain, { timeout: 5_000 }).toBe(true);
  await sky.page.waitForFunction(() => globalThis.__sky.app.engine.structures.dusk > 0.7, null, { timeout: 25_000 });
  const r = await inside(sky.page);
  expect(r.below).toBe(true);
  expect(r.rain).toBe(false);
  expect(r.contacts).toBe(0);
  expect(r.speed).toBeGreaterThan(15);
});

test('birds rest and fly over the lake of the bird sanctuary', async ({ sky }) => {
  await sky.takeOff('kuscenneti');
  const a = await sky.page.evaluate(() => {
    const { app } = globalThis.__sky;
    const { movers } = app.engine;
    const { herds, cloth } = movers as unknown as { herds: Map<string, { count: number }>; cloth: { count: number } | null };
    return { drawn: movers.group.children.filter((c) => c.visible).length, herds: Object.fromEntries([...herds].map(([k, h]) => [k, h.count])), flags: cloth?.count ?? 0 };
  });
  expect(a.drawn).toBeGreaterThan(2);
  expect(a.herds.duck, JSON.stringify(a.herds)).toBeGreaterThan(20);
  expect(a.herds.stork + a.herds.heron, JSON.stringify(a.herds)).toBeGreaterThan(5);
});
