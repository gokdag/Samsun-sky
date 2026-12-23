import type { Page } from '@playwright/test';
import { expect, test } from './sky.ts';

/** Take the graphics context away, as a driver restart does. The mark tells this page from the one that follows it. */
const lose = (page: Page) =>
  page.evaluate(() => {
    document.body.dataset.ready = 'lost';
    globalThis.__sky.app.engine.renderer.getContext().getExtension('WEBGL_lose_context')!.loseContext();
  });
const ready = (page: Page) => page.waitForFunction(() => document.body.dataset.ready === '1', null, { timeout: 45_000 });
/** three.js reports the loss itself; anything else is a fault. */
const onlyTheLoss = (errors: string[]) => {
  const other = errors.filter((e) => !/Context Lost/i.test(e));
  errors.length = 0;
  errors.push(...other);
};

test('a lost graphics context brings the rider back to the same place', async ({ sky }) => {
  await sky.takeOff('nebiyan');
  await sky.hold(['KeyD', 'Space'], 2);
  const a = await sky.state();
  await lose(sky.page);
  await expect(sky.page.getByRole('alert')).toContainText(/Ekran kartı|graphics card/);
  await ready(sky.page); // it loads again by itself
  const b = await sky.state();
  expect(Math.hypot(b.x - a.x, b.z - a.z), 'metres from where it broke off').toBeLessThan(60);
  expect(Math.abs(b.y - a.y)).toBeLessThan(40);
  await sky.page.getByRole('button', { name: /^(Uçuşa dön|Back to flight)$/ }).click();
  await expect.poll(async () => (await sky.state()).speed).toBeGreaterThan(10);
  onlyTheLoss(sky.errors);
});

test('when the context keeps getting lost the app asks for less, then asks the rider', async ({ sky }) => {
  const { page } = sky;
  const again = (n: number) => page.evaluate((n) => sessionStorage.setItem('samsun-sky-loss', JSON.stringify({ at: Date.now(), n })), n);
  await sky.open();
  await again(1);
  await lose(page);
  await ready(page);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('samsun-sky')!).quality), 'one step below medium').toBe('low');
  await again(3);
  await lose(page);
  const retry = page.getByRole('alert').getByRole('button');
  await expect(retry).toBeVisible();
  await page.waitForTimeout(2500);
  expect(await page.evaluate(() => document.body.dataset.ready), 'no endless loop of reloads').toBe('lost');
  await Promise.all([page.waitForEvent('load'), retry.click()]);
  await ready(page);
  onlyTheLoss(sky.errors);
});

test('a change of quality keeps the place', async ({ sky }) => {
  await sky.takeOff('civa');
  await sky.hold(['KeyA'], 2);
  await sky.page.keyboard.press('Escape');
  await sky.page.getByRole('button', { name: /^(Settings|Ayarlar)$/ }).click();
  const a = await sky.state();
  await Promise.all([sky.page.waitForEvent('load'), sky.page.locator('select').first().selectOption('low')]);
  await ready(sky.page);
  const b = await sky.state();
  expect(Math.hypot(b.x - a.x, b.z - a.z)).toBeLessThan(5);
  await expect(sky.page.getByRole('button', { name: /^(Uçuşa dön|Back to flight)$/ })).toBeVisible();
});
