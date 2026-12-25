import type { Page } from '@playwright/test';
import { expect, test } from './sky.ts';

/** Skip the chase, which tests/unit/yelkovan.test.ts flies in full: Yelkovan already trusts the rider and flies just ahead. */
const alongside = (page: Page) => page.evaluate(() => {
  const { meeting: m, flight: f } = globalThis.__sky.app;
  const y = m.yelkovan;
  const s = f.state;
  if (!y.here) y.come(s);
  y.mood = 'calm';
  y.behind = false;
  y.flight.place(s.x + Math.sin(s.heading) * 24, s.y + 1, s.z - Math.cos(s.heading) * 24, s.heading, f.info.speed);
  y.at = y.flight.state;
});
const ready = (page: Page) => page.waitForFunction(() => globalThis.__sky.app.meeting.companion.figure, null, { timeout: 20_000 });
const mood = (page: Page) => page.evaluate(() => globalThis.__sky.app.meeting.yelkovan.mood);

test('nobody sees Yelkovan being prepared, not even when the visits are switched on in flight', async ({ sky }) => {
  await sky.page.addInitScript(() => localStorage.setItem('samsun-sky', JSON.stringify({ guest: false })));
  await sky.takeOff();
  const r = await sky.page.evaluate(async () => {
    const { app } = globalThis.__sky;
    const { scene, overlay } = app.engine;
    const before = new Set([...scene.children, ...overlay.children]);
    const early = !!app.meeting.companion.figure;
    app.set('guest', true);
    let made = false;
    void app.meeting.companion.prepare().then(() => (made = true));
    let [pictures, seen] = [0, 0];
    while (!made) {
      await new Promise(requestAnimationFrame);
      pictures++;
      if ([...scene.children, ...overlay.children].some((o) => o.visible && !before.has(o))) seen++;
    }
    return { early, pictures, seen };
  });
  expect(r.early).toBe(false);
  expect(r.pictures, 'it takes a while').toBeGreaterThan(3);
  expect(r.seen, 'pictures with something unfinished in them').toBe(0);
});

test('Yelkovan flies past, answers a greeting close by, and is remembered', async ({ sky }) => {
  const { page } = sky;
  await sky.takeOff('samsun', 'yelkovan');
  await ready(page);
  await expect.poll(() => mood(page), { timeout: 15_000 }).toBe('pass');
  // too far away: the hand goes up, but nobody answers
  await page.keyboard.press('KeyE');
  await expect(page.locator('.ask')).not.toHaveClass(/on/);
  expect(await mood(page)).toBe('pass');
  await page.waitForFunction(() => !globalThis.__sky.app.engine.broom.waving);

  await alongside(page);
  await expect(page.locator('.ask')).toHaveClass(/on/);
  await page.keyboard.press('KeyE');
  expect(await mood(page)).toBe('greet');
  await expect(page.locator('.ask')).not.toHaveClass(/on/);
  await expect(page.locator('.speech')).toHaveClass(/on/);
  await expect(page.locator('.speech b')).toHaveText('Yelkovan');
  expect((await page.locator('.speech q').innerText()).length).toBeGreaterThan(10);
  // drawn in front of the rider, on the picture
  const seen = await page.evaluate(() => {
    const { engine: e, meeting: m } = globalThis.__sky.app;
    const p = m.companion.figure!.group.position.clone().project(e.camera);
    return { x: p.x, y: p.y, visible: m.companion.figure!.group.visible, gap: m.yelkovan.gap };
  });
  expect(seen.visible).toBe(true);
  expect(Math.max(Math.abs(seen.x), Math.abs(seen.y))).toBeLessThan(0.9);
  expect(seen.gap).toBeLessThan(12);
  expect(await page.evaluate(() => JSON.parse(localStorage['samsun-sky']).met)).toBe(1);
  await expect.poll(() => mood(page), { timeout: 10_000 }).toBe('leave');
  // even with ?yelkovan in the address the next visit is a long way off, and starting again brings nobody back sooner
  const wait = () => page.evaluate(() => globalThis.__sky.app.meeting.wait);
  await page.evaluate(() => globalThis.__sky.app.meeting.interrupt());
  const left = await wait();
  expect(left).toBeGreaterThanOrEqual(3600 - 5);
  await sky.open('spot=samsun');
  expect(Math.abs((await wait()) - left)).toBeLessThan(11);
});

test('a jump to another place and the setting both send Yelkovan away', async ({ sky }) => {
  const { page } = sky;
  await sky.takeOff('samsun');
  await ready(page);
  await alongside(page);
  expect(await page.evaluate(() => globalThis.__sky.app.meeting.companion.figure!.group.visible || globalThis.__sky.app.meeting.yelkovan.here)).toBe(true);
  await page.evaluate(() => void globalThis.__sky.app.goTo(...(Object.values(globalThis.__sky.lonLatToWorld(35.9, 41.56)) as [number, number])));
  expect(await mood(page)).toBe('away');
  await page.waitForFunction(() => !document.querySelector('.veil')!.classList.contains('on'), null, { timeout: 30_000 });
  await alongside(page);
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: /^(Ayarlar|Settings)$/ }).click();
  await page.getByLabel(/Yelkovan/).uncheck();
  await page.keyboard.press('Escape');
  await expect.poll(() => mood(page)).toBe('away');
  await expect.poll(() => page.evaluate(() => globalThis.__sky.app.meeting.companion.figure!.group.visible)).toBe(false);
});

test('Y on a gamepad greets as well', async ({ sky }) => {
  const { page } = sky;
  await page.addInitScript(() => {
    const pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    Object.assign(globalThis, { __pad: pad });
    navigator.getGamepads = () => [pad] as unknown as (Gamepad | null)[];
  });
  await sky.takeOff('ladik');
  await ready(page);
  await alongside(page);
  await expect(page.locator('.ask')).toHaveClass(/on/);
  await page.evaluate(() => void Object.assign((globalThis as unknown as { __pad: { buttons: object[] } }).__pad.buttons[3], { pressed: true, value: 1 }));
  await expect.poll(() => mood(page)).toBe('greet');
});

test.describe('by thumb', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

  test('a button to greet appears when Yelkovan is close, and the words fit the small screen', async ({ sky }) => {
    const { page } = sky;
    await sky.open('spot=ladik');
    await page.getByRole('button', { name: /^(Uçuşa başla|Start flying)$/ }).tap();
    await page.waitForFunction(() => !document.querySelector('.veil')!.classList.contains('on') && globalThis.__sky.app.mode === 'fly', null, { timeout: 30_000 });
    await ready(page);
    const button = page.locator('.touch .now').first();
    await expect(button).toBeHidden();
    await alongside(page);
    await expect(button).toBeVisible();
    await expect(page.locator('.ask')).toBeHidden(); // speaks of a key
    await button.tap();
    expect(await mood(page)).toBe('greet');
    await expect(button).toBeHidden();
    await expect(page.locator('.speech')).toHaveClass(/on/);
    const boxes = await page.evaluate(() => ['.speech', '.touch', '.where', '.gauges', '.credit'].map((s) => {
      const { left, right, top, bottom } = document.querySelector(s)!.getBoundingClientRect();
      return { s, left, right, top, bottom };
    }));
    const [words, ...rest] = boxes;
    expect(words.left).toBeGreaterThanOrEqual(0);
    expect(words.right).toBeLessThanOrEqual(844);
    for (const q of rest) expect(words.right <= q.left || q.right <= words.left || words.bottom <= q.top || q.bottom <= words.top, `the words lie over ${q.s}`).toBe(true);
  });
});
