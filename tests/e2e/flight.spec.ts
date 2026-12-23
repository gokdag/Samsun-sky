import { expect, last, test, turn } from './sky.ts';

test('keys bank the broom, turn it, and it levels out again', async ({ sky }) => {
  await sky.takeOff('delta');
  const right = await sky.hold(['KeyD'], 1.8);
  expect(turn(right[0].heading, last(right).heading), 'D turns right').toBeGreaterThan(0.25);
  expect(Math.max(...right.map((s) => s.bank)), 'and leans into the curve').toBeGreaterThan(0.4);
  const calm = await sky.record(() => sky.page.waitForTimeout(2200));
  expect(Math.abs(last(calm).bank)).toBeLessThan(0.05);
  const left = await sky.hold(['ArrowLeft'], 1.8);
  expect(turn(left[0].heading, last(left).heading), 'left arrow turns left').toBeLessThan(-0.25);
  // the horizon must never jump: bank changes stay below the limit of the model
  const s = [...right, ...calm, ...left];
  for (let i = 1; i < s.length; i++) {
    const dt = s[i].t - s[i - 1].t;
    if (dt > 0.004 && dt < 0.1) expect(Math.abs(s[i].bank - s[i - 1].bank) / dt).toBeLessThan(6);
  }
});

test('climbs and dives', async ({ sky }) => {
  await sky.takeOff('bafra');
  const up = await sky.hold(['Space'], 2.2);
  expect(last(up).y - up[0].y).toBeGreaterThan(12);
  expect(last(up).pitch).toBeGreaterThan(0.2);
  const down = await sky.hold(['KeyC'], 4); // momentum carries the broom on upwards first
  expect(last(down).pitch).toBeLessThan(-0.3);
  expect(last(down).y).toBeLessThan(Math.max(...down.map((s) => s.y)) - 5);
});

test('speeds up, boosts, slows down and hovers without jolts', async ({ sky }) => {
  await sky.takeOff('samsun');
  const start = await sky.state();
  const faster = await sky.hold(['KeyW'], 1.5);
  expect(last(faster).target).toBeGreaterThan(start.target * 1.4);
  await sky.page.keyboard.press('Digit3');
  expect((await sky.state()).target).toBe(90);
  const boost = await sky.hold(['ShiftLeft'], 3);
  expect(Math.max(...boost.map((s) => s.speed))).toBeGreaterThan(110);
  const brake = await sky.record(async () => {
    await sky.page.keyboard.down('KeyX');
    await sky.page.waitForTimeout(8000);
  });
  expect(last(brake).speed).toBeLessThan(1.5);
  const hover = await sky.record(() => sky.page.waitForTimeout(1500));
  expect(Math.hypot(last(hover).x - hover[0].x, last(hover).y - hover[0].y, last(hover).z - hover[0].z)).toBeLessThan(2.5);
  await sky.page.keyboard.up('KeyX');
  for (const run of [faster, boost, brake]) {
    for (let i = 1; i < run.length; i++) {
      const dt = run[i].t - run[i - 1].t;
      if (dt > 0.004 && dt < 0.1) expect(Math.abs(run[i].speed - run[i - 1].speed) / dt, 'acceleration stays human').toBeLessThan(140);
    }
  }
});

test('follows the mouse', async ({ sky }) => {
  await sky.takeOff('delta');
  // well above the ground, where the terrain guard has no say in the pitch
  await sky.page.evaluate(() => void (globalThis.__sky.app.flight.state.y += 900));
  await sky.page.mouse.move(640, 360);
  await sky.page.mouse.down(); // takes the pointer if the first click did not
  await sky.page.mouse.up();
  await expect.poll(() => sky.page.evaluate(() => globalThis.__sky.app.controls.locked)).toBe(true);
  await sky.page.waitForTimeout(1800); // let the first jump of the pointer play out
  const a = await sky.state();
  await sky.page.mouse.move(940, 240, { steps: 25 });
  await sky.page.waitForTimeout(1600);
  const b = await sky.state();
  expect(turn(a.heading, b.heading), 'the broom turns to where the rider looks').toBeGreaterThan(0.3);
  expect(b.pitch - a.pitch, 'and raises its nose when the rider looks up').toBeGreaterThan(0.15);
  // a broom at 150 km/h needs a few seconds to come round
  const off = () => sky.page.evaluate(() => {
    const { controls, flight } = globalThis.__sky.app;
    const d = controls.view!.heading - flight.state.heading;
    return Math.hypot(d - 2 * Math.PI * Math.round(d / (2 * Math.PI)), controls.view!.pitch - flight.state.pitch);
  });
  await expect.poll(off, { message: 'until it points where the rider looks', timeout: 6000 }).toBeLessThan(0.06);
});

test('pausing stops the broom, resuming goes on from the same place', async ({ sky }) => {
  await sky.takeOff('ladik');
  await sky.page.waitForTimeout(500);
  await sky.page.keyboard.press('Escape');
  await expect(sky.page.locator('.menu')).toHaveClass(/on/);
  const a = await sky.state();
  await sky.page.waitForTimeout(900);
  const b = await sky.state();
  expect(Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)).toBeLessThan(0.01);
  await sky.page.getByRole('button', { name: /^(Back to flight|Uçuşa dön)$/ }).click();
  await sky.page.waitForTimeout(700);
  const c = await sky.state();
  expect(Math.hypot(b.x - c.x, b.z - c.z)).toBeGreaterThan(8);
  expect(Math.hypot(b.x - c.x, b.z - c.z)).toBeLessThan(200);
});

test('the cinematic camera clears the picture, glides, and gives the view back', async ({ sky }) => {
  await sky.takeOff('delta');
  const look = () => sky.page.evaluate(() => {
    const { app } = globalThis.__sky;
    const shown = (q: string) => getComputedStyle(document.querySelector(q)!).visibility === 'visible';
    return { fov: app.engine.camera.fov, broom: app.engine.broom.group.visible, gauges: shown('.hud .gauges'), labels: app.labels.el.style.display !== 'none' };
  });
  const before = await look();
  expect([before.broom, before.gauges, before.labels]).toEqual([true, true, true]);
  await sky.page.keyboard.press('KeyG');
  await expect(sky.page.locator('.toast')).toHaveClass(/on/);
  await sky.page.waitForTimeout(2500);
  const film = await look();
  expect([film.broom, film.gauges, film.labels]).toEqual([false, false, false]);
  expect(film.fov).toBeLessThan(before.fov - 8);
  const run = await sky.hold(['KeyD'], 1.5);
  expect(turn(run[0].heading, last(run).heading), 'steering works as before').toBeGreaterThan(0.2);
  await sky.page.keyboard.press('KeyG');
  await sky.page.waitForTimeout(2500);
  const after = await look();
  expect([after.broom, after.gauges, after.labels]).toEqual([true, true, true]);
  expect(after.fov).toBeGreaterThan(before.fov - 2);
});
