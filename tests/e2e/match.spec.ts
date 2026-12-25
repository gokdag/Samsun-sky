import type { Page } from '@playwright/test';
import { decodePng } from '../png.ts';
import { expect, test } from './sky.ts';

/** How things stand in the match and with the rider. */
const look = (page: Page) => page.evaluate(() => {
  const { matchday: m, flight: f } = globalThis.__sky.app;
  const { arena, escort } = m;
  const p = escort.player;
  const [c, s] = [Math.cos(0.012325), Math.sin(0.012325)];
  const [dx, dz] = [f.state.x - 38376.7289, f.state.z - 1686.0326];
  const me = { x: dx * c + dz * s, y: f.state.y - 4.62, z: -dx * s + dz * c };
  return {
    ready: arena.ready, hidden: arena.hidden, watching: m.watching, mate: p?.who.name ?? null, flood: arena.flood, time: arena.game.time, phase: arena.game.phase,
    away: p ? Math.hypot(p.p.x - me.x, p.p.y - me.y, p.p.z - me.z) : null, eye: { ...globalThis.__sky.app.engine.position }, contacts: f.info.contacts,
  };
});
const card = '.match';

test('a match is on between the stands: along with a player, to the match camera, and on alone', async ({ sky }) => {
  const { page } = sky;
  await sky.takeOff('mac');
  await expect(page.locator(card)).toHaveClass(/on/);
  await expect(page.locator(card)).toContainText('Poyraz');
  await expect(page.locator(card)).toContainText('Lodos');
  const a = await look(page);
  expect(a.ready).toBe(true);
  await page.waitForTimeout(1500);
  const b = await look(page);
  expect(b.time, 'the match goes on').toBeGreaterThan(a.time + 0.8);

  await page.keyboard.press('KeyR');
  await expect.poll(async () => (await look(page)).mate).not.toBeNull();
  await expect.poll(async () => (await look(page)).away, { message: 'close enough to see the face', timeout: 12_000 }).toBeLessThan(5);
  await page.waitForTimeout(1500);
  const c = await look(page);
  expect(c.away).toBeLessThan(9);
  expect(c.away, 'but not in the way').toBeGreaterThan(1.2);
  await expect(page.locator('.match .mate')).toContainText(c.mate!);

  await page.keyboard.press('KeyT');
  await expect.poll(async () => (await look(page)).watching).toBe(true);
  await expect(page.locator('.hud')).toHaveClass(/watch/);
  await page.waitForTimeout(1200);
  const d = await look(page);
  expect(Math.hypot(d.eye.x - 38376.7, d.eye.z - 1686), 'the camera is in the stadium').toBeLessThan(110);
  await page.keyboard.press('KeyT');
  await expect.poll(async () => (await look(page)).watching).toBe(false);
  expect((await look(page)).mate, 'still with the player').toBe(c.mate);
  await sky.hold(['KeyW'], 0.6);
  expect((await look(page)).mate).toBeNull();
  expect((await look(page)).contacts, 'nothing was hit').toBe(0);
});

test('at night the floodlights go on, and out again in the morning', async ({ sky }) => {
  const { page } = sky;
  await page.addInitScript(() => localStorage.setItem('samsun-sky', JSON.stringify({ hour: 23, live: false })));
  await sky.takeOff('mac');
  await expect.poll(async () => (await look(page)).flood, { timeout: 15_000 }).toBeGreaterThan(0.95);
  // the middle of the pitch is lit, the sky above the roof is not
  await page.keyboard.press('KeyH');
  const picture = decodePng(await page.screenshot({ type: 'png' }));
  const mean = (y0: number, y1: number) => {
    const { width, height, data } = picture;
    const part = data.subarray(Math.round(y0 * height) * width * 4, Math.round(y1 * height) * width * 4);
    return part.reduce((s, v, i) => (i % 4 < 3 ? s + v : s), 0) / (part.length * 0.75);
  };
  expect(mean(0.75, 0.9), 'the grass').toBeGreaterThan(45);
  expect(mean(0.75, 0.9)).toBeGreaterThan(mean(0, 0.06) * 1.5);
  await page.evaluate(() => globalThis.__sky.app.set('hour', 11));
  await expect.poll(async () => (await look(page)).flood, { timeout: 15_000 }).toBe(0);
});

test('without the match the stadium is empty, and nothing of it is fetched', async ({ sky }) => {
  const { page } = sky;
  await page.addInitScript(() => localStorage.setItem('samsun-sky', JSON.stringify({ match: false })));
  const fetched: string[] = [];
  page.on('request', (r) => /data\/match\//.test(r.url()) && fetched.push(r.url()));
  await sky.takeOff('mac');
  await page.waitForTimeout(1500);
  await expect(page.locator(card)).not.toHaveClass(/on/);
  await page.keyboard.press('KeyR');
  await page.keyboard.press('KeyT');
  const a = await look(page);
  expect(a).toMatchObject({ ready: false, hidden: true, watching: false, mate: null });
  expect(fetched).toEqual([]);
  // switched on in flight it comes, without a break
  await page.evaluate(() => globalThis.__sky.app.set('match', true));
  await expect.poll(async () => (await look(page)).ready, { timeout: 20_000 }).toBe(true);
  await expect(page.locator(card)).toHaveClass(/on/);
  // and off again while the camera is on
  await page.keyboard.press('KeyT');
  await page.evaluate(() => globalThis.__sky.app.set('match', false));
  await expect.poll(async () => (await look(page)).watching).toBe(false);
  await expect(page.locator(card)).not.toHaveClass(/on/);
});

test('elsewhere the keys of the match do nothing', async ({ sky }) => {
  const { page } = sky;
  await sky.takeOff('ladik');
  await page.keyboard.press('KeyR');
  await page.keyboard.press('KeyT');
  await page.waitForTimeout(300);
  expect(await look(page)).toMatchObject({ ready: false, watching: false, mate: null });
  await expect(page.locator(card)).not.toHaveClass(/on/);
});

test('a gamepad joins a player, shows the camera, and its stick flies on alone', async ({ sky }) => {
  const { page } = sky;
  await page.addInitScript(() => {
    const pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    Object.assign(globalThis, { __pad: pad });
    navigator.getGamepads = () => [pad] as unknown as (Gamepad | null)[];
  });
  const set = (axes: number[], ...down: number[]) => page.evaluate(([axes, down]) => {
    const pad = (globalThis as unknown as { __pad: { axes: number[]; buttons: { pressed: boolean; value: number }[] } }).__pad;
    pad.axes = [axes[0] ?? 0, axes[1] ?? 0, 0, 0];
    pad.buttons.forEach((b, i) => Object.assign(b, { pressed: down.includes(i), value: down.includes(i) ? 1 : 0 }));
  }, [axes, down] as const);
  await sky.takeOff('mac');
  await set([], 2);
  await expect.poll(async () => (await look(page)).mate).not.toBeNull();
  await set([]);
  await set([], 8);
  await expect.poll(async () => (await look(page)).watching).toBe(true);
  await set([]);
  await page.waitForTimeout(200);
  await set([], 8);
  await expect.poll(async () => (await look(page)).watching).toBe(false);
  await set([0, -0.8]);
  await expect.poll(async () => (await look(page)).mate).toBeNull();
});

test.describe('by thumb', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

  test('the match has its buttons, and the score fits the small screen', async ({ sky }) => {
    const { page } = sky;
    await sky.open('spot=mac');
    await page.getByRole('button', { name: /^(Uçuşa başla|Start flying)$/ }).tap();
    await page.waitForFunction(() => !document.querySelector('.veil')!.classList.contains('on') && globalThis.__sky.app.mode === 'fly', null, { timeout: 30_000 });
    const beside = page.getByRole('button', { name: /^(Yanında uç|Fly alongside)$/ });
    const watch = page.getByRole('button', { name: /^(Maç kamerası|Match camera)$/ });
    await expect(beside).toBeVisible();
    await beside.tap();
    await expect.poll(async () => (await look(page)).mate).not.toBeNull();
    const boxes = await page.evaluate(() => ['.match .score', '.touch', '.where', '.gauges'].map((s) => {
      const { left, right, top, bottom } = document.querySelector(s)!.getBoundingClientRect();
      return { s, left, right, top, bottom };
    }));
    for (const p of boxes) {
      expect(p.left, p.s).toBeGreaterThanOrEqual(0);
      expect(p.right, p.s).toBeLessThanOrEqual(844);
      for (const q of boxes) if (p.s < q.s) expect(p.right <= q.left || q.right <= p.left || p.bottom <= q.top || q.bottom <= p.top, `${p.s} and ${q.s} overlap`).toBe(true);
    }
    await watch.tap();
    await expect.poll(async () => (await look(page)).watching).toBe(true);
    await watch.tap();
    await expect.poll(async () => (await look(page)).watching).toBe(false);
    expect((await look(page)).mate).not.toBeNull();
    await page.getByRole('button', { name: /^(Ayrıl|Leave)$/ }).tap();
    await expect.poll(async () => (await look(page)).mate).toBeNull();
    // the buttons of the flight lead on alone as well
    await beside.tap();
    await expect.poll(async () => (await look(page)).mate).not.toBeNull();
    await page.getByRole('button', { name: '+', exact: true }).tap();
    await expect.poll(async () => (await look(page)).mate).toBeNull();
  });
});
