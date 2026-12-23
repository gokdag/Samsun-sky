import type { Page } from '@playwright/test';
import { expect, test } from './sky.ts';

const arrived = (page: Page, state = 'live') => page.waitForFunction((s) => globalThis.__sky.app.live.state === s, state, { timeout: 20_000 });
/** Mean colour of the upper quarter of the picture. */
const sky = (page: Page) => page.evaluate(() => {
  const { app } = globalThis.__sky;
  app.step(0); // draw and read within one task, the canvas is not preserved
  const c = document.createElement('canvas');
  [c.width, c.height] = [160, 90];
  const g = c.getContext('2d')!;
  g.drawImage(app.engine.renderer.domElement, 0, 0, 160, 90);
  const d = g.getImageData(0, 0, 160, 22).data;
  const m = [0, 0, 0];
  for (let i = 0; i < d.length; i += 4) for (let k = 0; k < 3; k++) m[k] += d[i + k] / (d.length / 4);
  return { red: m[0], blue: m[2] };
});
const line = (page: Page) => page.locator('.names .sky');

test('the sky over Samsun follows the services, and every district has its own weather', async ({ sky: s }) => {
  s.services.mode = 'recorded';
  await s.open('spot=samsun');
  await arrived(s.page);
  // nobody flies yet: the change is immediate
  expect(await s.page.evaluate(() => { const { air } = globalThis.__sky.app.engine; globalThis.__sky.app.step(0); return [air.live, air.here.low > 0.8, air.here.rain > 0.3]; })).toEqual([1, true, true]);
  await expect(s.page.locator('.spots button svg')).toHaveCount(10);
  await expect(s.page.locator('.spots button').first().locator('i')).toHaveText(/^[4-7]°$/);
  await expect(s.page.getByRole('link', { name: 'Weather data by Open-Meteo.com' }), 'the source stands next to the data').toBeVisible();

  await s.page.getByRole('button', { name: /^(Uçuşa başla|Start flying)$/ }).click();
  await s.page.waitForFunction(() => !document.querySelector('.veil')!.classList.contains('on') && globalThis.__sky.app.mode === 'fly', null, { timeout: 30_000 });
  await expect(line(s.page)).toHaveText(/^[4-7]°, (light )?rain, wind (N|NW) \d+ km\/h$/);
  const grey = await sky(s.page);
  expect(grey.blue / grey.red, 'a rainy sky is grey').toBeLessThan(1.04);
  expect(await s.page.evaluate(() => globalThis.__sky.app.engine.precipitation.mesh.visible)).toBe(true);

  // the mountains have snow at the same time
  await s.page.evaluate(async () => {
    const { app, lonLatToWorld } = globalThis.__sky;
    const p = lonLatToWorld(35.9, 40.91);
    await app.teleport(p.x, p.z, 250, 0, 40);
  });
  await expect(line(s.page)).toHaveText(/^-\d°, snow, /);
  expect(s.services.asked.length, 'each source is asked once').toBeLessThanOrEqual(6);
});

test('the map shows the weather of all districts with its sources', async ({ sky: s }) => {
  s.services.mode = 'recorded';
  await s.open();
  await arrived(s.page);
  await s.page.locator('.actions').getByRole('button', { name: /^(Map|Harita)$/ }).click();
  const rows = s.page.locator('.skies li');
  await expect(rows).toHaveCount(17);
  await expect(rows.filter({ hasText: 'Ladik' })).toContainText('snow');
  await expect(rows.filter({ hasText: 'Terme' })).toContainText('rain');
  await expect(rows.filter({ hasText: 'Havza' })).toContainText('partly cloudy');
  await expect(s.page.getByRole('link', { name: 'Weather data by Open-Meteo.com' })).toHaveAttribute('href', 'https://open-meteo.com/');
  await rows.filter({ hasText: 'Havza' }).getByRole('button').click();
  await expect(s.page.locator('.card b')).toHaveText('Havza');
});

test('switching it off gives the clouds back to the rider and leaves the services alone', async ({ sky: s }) => {
  s.services.mode = 'recorded';
  await s.takeOff('samsun');
  await arrived(s.page);
  await expect(line(s.page)).not.toBeEmpty();
  await s.page.keyboard.press('Escape');
  await s.page.getByRole('button', { name: /^(Settings|Ayarlar)$/ }).click();
  const clouds = s.page.getByRole('slider', { name: /^(Clouds|Bulut)/ });
  await expect(clouds).toBeDisabled();
  await s.page.getByRole('checkbox', { name: /^(Live weather|Canlı hava)$/ }).uncheck();
  await expect(clouds).toBeEnabled();
  await clouds.fill('0');
  await expect.poll(() => s.page.evaluate(() => { const { air } = globalThis.__sky.app.engine; return [air.live, air.here.low, air.here.rain]; }), { timeout: 12_000 }).toEqual([0, 0, 0]);
  await s.page.keyboard.press('Escape');
  await s.page.waitForFunction(() => globalThis.__sky.app.mode === 'fly');
  await expect(line(s.page)).toBeEmpty();
  const before = s.services.asked.length;
  await s.open();
  await s.page.waitForTimeout(1500);
  expect(await s.page.evaluate(() => globalThis.__sky.app.live.state)).toBe('off');
  expect(s.services.asked.length).toBe(before);
});

test('without an answer the flight goes on under the clouds of the rider', async ({ sky: s }) => {
  await s.takeOff('samsun');
  await arrived(s.page, 'none');
  expect(await s.page.evaluate(() => globalThis.__sky.app.engine.air.live)).toBe(0);
  const blue = await sky(s.page);
  expect(blue.blue / blue.red, 'fair weather has a blue sky').toBeGreaterThan(1.06);
  await expect(line(s.page)).toBeEmpty();
  await s.page.keyboard.press('Escape');
  await s.page.getByRole('button', { name: /^(Settings|Ayarlar)$/ }).click();
  await expect(s.page.getByRole('status').filter({ hasText: /No weather data/ })).toBeVisible();
  await expect(s.page.getByRole('slider', { name: /^(Clouds|Bulut)/ })).toBeEnabled();
});

test('a reload shows the weather at once without asking again', async ({ sky: s }) => {
  s.services.mode = 'recorded';
  await s.open();
  await arrived(s.page);
  const before = s.services.asked.length;
  s.services.mode = 'silent';
  await s.open();
  expect(await s.page.evaluate(() => [globalThis.__sky.app.live.state, globalThis.__sky.app.engine.air.live])).toEqual(['live', 1]);
  await s.page.waitForTimeout(1500);
  expect(s.services.asked.length).toBe(before);
});

test('without the weather just this once, and without asking anybody', async ({ sky: s }) => {
  await s.open('live=0');
  await s.page.getByRole('button', { name: /^(Settings|Ayarlar)$/ }).click();
  await expect(s.page.getByRole('checkbox', { name: /^(Live weather|Canlı hava)$/ })).not.toBeChecked();
  await s.page.getByRole('slider').first().fill('13');
  await s.page.waitForTimeout(1200);
  expect(s.services.asked).toEqual([]);
  await s.open();
  expect(await s.page.evaluate(() => { const { live, hour, quality } = globalThis.__sky.app.settings; return [live, hour, quality]; })).toEqual([true, 13, 'medium']);
  expect(await s.page.evaluate(() => JSON.parse(localStorage.getItem('samsun-sky')!).quality), 'nor is the quality of the address kept').toBe('high');
});
