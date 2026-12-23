import { expect, test, turn } from './sky.ts';

interface Pad {
  connected: boolean;
  axes: number[];
  buttons: { pressed: boolean; value: number }[];
}
const [A, B, START] = [0, 1, 9];

test('a gamepad steers, climbs, boosts, brakes and opens the menu', async ({ sky }) => {
  const { page } = sky;
  await page.addInitScript(() => {
    const pad: Pad = { connected: true, axes: [0, 0, 0, 0], buttons: Array.from({ length: 17 }, () => ({ pressed: false, value: 0 })) };
    Object.assign(globalThis, { __pad: pad });
    navigator.getGamepads = () => [pad] as unknown as (Gamepad | null)[];
  });
  const set = (axes: number[], ...down: number[]) =>
    page.evaluate(([axes, down]) => {
      const pad = (globalThis as unknown as { __pad: Pad }).__pad;
      pad.axes = [axes[0] ?? 0, axes[1] ?? 0, axes[2] ?? 0, axes[3] ?? 0];
      pad.buttons.forEach((b, i) => Object.assign(b, { pressed: down.includes(i), value: down.includes(i) ? 1 : 0 }));
    }, [axes, down] as const);
  const mode = () => page.evaluate(() => globalThis.__sky.app.mode);

  await sky.open('spot=delta');
  await set([], A);
  await expect.poll(mode, { message: 'A starts the flight' }).toBe('fly');
  await set([]);
  const a = await sky.state();
  await set([0.9, -0.8]);
  await page.waitForTimeout(1800);
  const b = await sky.state();
  await set([]);
  expect(turn(a.heading, b.heading), 'stick to the right').toBeGreaterThan(0.15);
  expect(b.y, 'stick forward climbs').toBeGreaterThan(a.y + 5);
  await page.waitForTimeout(1500);
  const cruise = (await sky.state()).speed;
  await set([], A);
  await page.waitForTimeout(2500);
  expect((await sky.state()).speed, 'A boosts').toBeGreaterThan(cruise * 1.4);
  await set([], B);
  await page.waitForTimeout(3500);
  expect((await sky.state()).speed, 'B brakes').toBeLessThan(cruise * 0.6);

  await set([], START);
  await expect.poll(mode).toBe('menu');
  await page.waitForTimeout(400);
  expect(await mode(), 'a button held down counts once').toBe('menu');
  await set([]);
  await page.waitForTimeout(200);
  await set([], START);
  await expect.poll(mode).toBe('fly');
  await set([]);
  await page.keyboard.press('KeyK');
  await page.waitForFunction(() => globalThis.__sky.app.mode === 'tour' && globalThis.__sky.app.pilot !== null, null, { timeout: 30_000 });
  await set([0.7, 0]);
  await expect.poll(mode, { message: 'the stick takes over from the tour' }).toBe('fly');
});
