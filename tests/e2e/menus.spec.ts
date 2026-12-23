import { expect, test } from './sky.ts';

test('the map finds a place by name and flies there', async ({ sky }) => {
  await sky.takeOff('samsun');
  await sky.page.keyboard.press('KeyM');
  const field = sky.page.getByRole('searchbox');
  await expect(field).toBeFocused();
  await expect(field).toHaveValue('');
  await field.fill('cernek');
  await sky.page.locator('.results button').first().click();
  await expect(sky.page.locator('.card b')).toHaveText('Cernek Gölü');
  await sky.page.locator('.card button').click();
  await sky.page.waitForFunction(() => globalThis.__sky.app.mode === 'fly' && !document.querySelector('.veil')!.classList.contains('on'), null, { timeout: 30_000 });
  const r = await sky.page.evaluate(() => {
    const { app } = globalThis.__sky;
    const p = app.places.find('Cernek Gölü')!;
    const s = app.flight.state;
    return { d: Math.hypot(p.x - s.x, p.z - s.z), failed: app.engine.store.stats.failed };
  });
  expect(r.d).toBeLessThan(1500);
  expect(r.failed).toBe(0);
});

test('escape leaves the map even from the search field', async ({ sky }) => {
  await sky.takeOff('samsun');
  await sky.page.keyboard.press('KeyM');
  await expect(sky.page.getByRole('searchbox')).toBeFocused();
  await sky.page.keyboard.press('Escape');
  await expect(sky.page.locator('.menu')).not.toHaveClass(/on/);
  expect(await sky.page.evaluate(() => globalThis.__sky.app.mode)).toBe('fly');
});

test('time of day moves the sun, language and quality are remembered', async ({ sky }) => {
  await sky.open();
  await sky.page.getByRole('button', { name: /^(Settings|Ayarlar)$/ }).click();
  const sun = () => sky.page.evaluate(() => (globalThis.__sky.app.engine.sunElevation * 180) / Math.PI);
  await expect.poll(sun).toBeGreaterThan(25);
  await sky.page.getByRole('slider').first().fill('20');
  await expect.poll(sun).toBeLessThan(6);
  await sky.page.getByRole('slider').first().fill('13');
  await expect.poll(sun, { message: 'noon sun on 28 July at 41° N' }).toBeGreaterThan(66);
  await sky.page.locator('select').last().selectOption('tr');
  await expect(sky.page.getByRole('heading', { name: 'Ayarlar' })).toBeVisible();
  await Promise.all([sky.page.waitForEvent('load'), sky.page.locator('select').first().selectOption('low')]);
  await sky.page.goto('./');
  await sky.page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 45_000 });
  const s = await sky.page.evaluate(() => globalThis.__sky.app.settings);
  expect([s.quality, s.lang, s.hour]).toEqual(['low', 'tr', 13]);
  await expect(sky.page.getByRole('button', { name: 'Uçuşa başla' })).toBeVisible();
});

test('the tour flies on its own and hands over at a key press', async ({ sky }) => {
  await sky.takeOff('samsun');
  await sky.page.keyboard.press('KeyK');
  await sky.page.waitForFunction(() => globalThis.__sky.app.mode === 'tour' && globalThis.__sky.app.pilot !== null, null, { timeout: 30_000 });
  const run = await sky.record(() => sky.page.waitForTimeout(6000));
  expect(Math.hypot(run[run.length - 1].x - run[0].x, run[run.length - 1].z - run[0].z)).toBeGreaterThan(250);
  expect(Math.min(...run.map((s) => s.agl))).toBeGreaterThan(60);
  await sky.page.keyboard.press('KeyA');
  await expect.poll(() => sky.page.evaluate(() => globalThis.__sky.app.mode)).toBe('fly');
  expect(await sky.page.evaluate(() => globalThis.__sky.app.pilot)).toBeNull();
});

test('full screen does not pause the flight, even where the browser lets go of the mouse', async ({ sky }) => {
  await sky.takeOff('samsun');
  const mode = () => sky.page.evaluate(() => globalThis.__sky.app.mode);
  await sky.page.mouse.move(640, 360);
  await sky.page.mouse.down();
  await sky.page.mouse.up();
  await expect.poll(() => sky.page.evaluate(() => !!document.pointerLockElement)).toBe(true);
  // Safari drops the pointer lock on the way to full screen, Chrome has to be made to
  await sky.page.evaluate(() => {
    const log = ((globalThis as unknown as { __locks: boolean[] }).__locks = [] as boolean[]);
    document.addEventListener('pointerlockchange', () => log.push(!!document.pointerLockElement));
    document.addEventListener('fullscreenchange', () => document.exitPointerLock(), { once: true });
  });
  await sky.page.keyboard.press('KeyF');
  // now and then Chrome lets go a second time by itself
  const locks = () => sky.page.evaluate(() => (globalThis as unknown as { __locks: boolean[] }).__locks);
  await expect.poll(async () => (await locks()).at(-1), 'takes the mouse again').toBe(true);
  expect((await locks())[0], 'after letting go').toBe(false);
  await sky.page.waitForTimeout(500);
  expect((await locks()).at(-1), 'and keeps it').toBe(true);
  expect(await sky.page.evaluate(() => !!document.fullscreenElement)).toBe(true);
  expect(await mode()).toBe('fly');
  await sky.page.evaluate(() => document.exitPointerLock());
  await expect.poll(mode, 'later, letting go means pause again').toBe('menu');
});
