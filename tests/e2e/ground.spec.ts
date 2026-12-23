import { expect, last, test } from './sky.ts';

const eye = () => {
  const { app } = globalThis.__sky;
  const p = app.engine.position;
  return p.y - app.engine.heights.height(p.x, p.z);
};

test('a full dive into Nebiyan never goes through the ground', async ({ sky }) => {
  await sky.takeOff('nebiyan');
  await sky.page.evaluate(() => globalThis.__sky.app.set('assist', false));
  const dive = await sky.hold(['KeyC', 'ShiftLeft'], 9);
  expect(Math.min(...dive.map((s) => s.agl)), 'height of the eyes above the surface').toBeGreaterThan(1.2);
  expect(await sky.page.evaluate(() => globalThis.__sky.app.flight.info.contacts), 'it did reach the ground').toBeGreaterThan(0);
  expect(await sky.page.evaluate(eye)).toBeGreaterThan(1.2);
});

test('the terrain assist lifts the broom over the same mountain', async ({ sky }) => {
  await sky.takeOff('nebiyan');
  await sky.page.keyboard.press('Digit3');
  const run = await sky.hold(['KeyC'], 9);
  expect(Math.min(...run.map((s) => s.agl))).toBeGreaterThan(4);
  expect(await sky.page.evaluate(() => globalThis.__sky.app.flight.info.contacts)).toBe(0);
  expect(last(run).speed).toBeGreaterThan(50);
});

test('houses are solid', async ({ sky }) => {
  await sky.takeOff('samsun');
  // straight at the tallest building of the map tile in front of the rider, at half its height
  const inside = await sky.page.evaluate(async () => {
    const { app } = globalThis.__sky;
    app.set('assist', false);
    const s = app.flight.state;
    type B = { x: number; z: number; u: number; w: number; ax: number; az: number; bottom: number; top: number };
    let best: B | null = null;
    for (let d = 1000; d < 5000; d += 60) for (let a = -0.4; a <= 0.4; a += 0.05) {
      const out: B[] = [];
      app.env.boxes(s.x + Math.sin(s.heading + a) * d, s.z - Math.cos(s.heading + a) * d, 40, out);
      for (const b of out) if (b.u > 6 && b.w > 6 && (!best || b.top - b.bottom > best.top - best.bottom)) best = b;
    }
    if (!best) throw new Error('no building found');
    const b: B = best;
    const y = Math.max(app.env.ground(b.x, b.z) + 6, (b.bottom + b.top) / 2);
    app.flight.place(b.x - b.az * (b.w + 120), y, b.z + b.ax * (b.w + 120), Math.atan2(b.az, b.ax), 45);
    let worst = Infinity;
    let hits = 0;
    for (let i = 0; i < 600; i++) {
      await new Promise(requestAnimationFrame);
      const f = app.flight.state;
      const p = Math.abs((f.x - b.x) * b.ax + (f.z - b.z) * b.az) - b.u;
      const q = Math.abs(-(f.x - b.x) * b.az + (f.z - b.z) * b.ax) - b.w;
      if (f.y < b.top) worst = Math.min(worst, Math.max(p, q));
      hits = app.flight.info.contacts;
    }
    return { worst, hits, height: b.top - b.bottom };
  });
  expect(inside.height).toBeGreaterThan(8);
  expect(inside.hits, 'the broom did reach the wall').toBeGreaterThan(0);
  expect(inside.worst, 'metres between the eyes and the wall').toBeGreaterThan(0.3);
});
