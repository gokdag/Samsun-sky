import { expect, last, test } from './sky.ts';

test('the ground keeps up at top speed', async ({ sky }) => {
  await sky.takeOff('nebiyan');
  await sky.page.evaluate(() => {
    const { app } = globalThis.__sky;
    const s = app.flight.state;
    app.flight.place(s.x, 1600, s.z, 2.4, 320); // south-east across the Canik Mountains
  });
  const run = await sky.record(async () => {
    await sky.page.evaluate(async () => {
      const { app } = globalThis.__sky;
      const missing = ((globalThis as unknown as { __gaps: number[] }).__gaps = [] as number[]);
      const until = performance.now() + 15_000;
      while (performance.now() < until) {
        await new Promise(requestAnimationFrame);
        const s = app.flight.state;
        // finest terrain level loaded under the rider
        let level = -1;
        for (let l = 7; l >= 0 && level < 0; l--) {
          const size = 655360 / 2 ** l;
          if (app.engine.store.resident('height', l, Math.floor((s.x + 500000 - 172320) / size), Math.floor((s.z + (4895360 - 4567680)) / size))) level = l;
        }
        missing.push(level);
      }
    });
  });
  const levels = await sky.page.evaluate(() => (globalThis as unknown as { __gaps: number[] }).__gaps);
  const far = Math.hypot(last(run).x - run[0].x, last(run).z - run[0].z);
  expect(far, 'metres flown in 15 seconds').toBeGreaterThan(4000);
  expect(levels.filter((l) => l < 5).length / levels.length, 'share of frames with ground coarser than 80 m').toBeLessThan(0.01);
  expect(levels.filter((l) => l === 7).length / levels.length, 'share of frames with the finest terrain').toBeGreaterThan(0.95);
  const s = await sky.page.evaluate(() => ({ failed: globalThis.__sky.app.engine.store.stats.failed, tiles: globalThis.__sky.app.engine.store.tiles.size }));
  expect(s.failed).toBe(0);
  expect(s.tiles, 'old tiles are released again').toBeLessThan(2500);
});
