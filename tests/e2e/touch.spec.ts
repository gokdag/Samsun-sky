import { expect, test, turn } from './sky.ts';

test.use({ hasTouch: true, isMobile: true, viewport: { width: 844, height: 390 } });

test('flies by thumb: steer, climb, boost and stop', async ({ sky }) => {
  const { page } = sky;
  await sky.open('spot=samsun');
  await page.getByRole('button', { name: /^(Uçuşa başla|Start flying)$/ }).tap();
  await page.waitForFunction(() => !document.querySelector('.veil')!.classList.contains('on') && globalThis.__sky.app.mode === 'fly', null, { timeout: 30_000 });
  await page.waitForTimeout(500);
  const cdp = await page.context().newCDPSession(page);
  const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y, id: 1 }] });

  // the left thumb anywhere on the picture is the stick
  const a = await sky.state();
  await finger('touchStart', 200, 220);
  for (let k = 1; k <= 6; k++) await finger('touchMove', 200 + k * 12, 220 - k * 8);
  await page.waitForTimeout(1800);
  const b = await sky.state();
  await finger('touchEnd');
  expect(turn(a.heading, b.heading), 'turns right').toBeGreaterThan(0.15);
  expect(b.bank, 'leans into the turn').toBeGreaterThan(0.2);
  expect(b.y, 'climbs').toBeGreaterThan(a.y + 5);
  await page.waitForTimeout(2200);
  const c = await sky.state();
  expect(Math.abs(c.bank), 'levels out when the thumb is lifted').toBeLessThan(0.08);

  // buttons for the right thumb
  const press = async (name: RegExp, ms: number) => {
    const box = (await page.getByRole('button', { name }).boundingBox())!;
    await finger('touchStart', box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForTimeout(ms);
    const s = await sky.state();
    await finger('touchEnd');
    return s;
  };
  expect((await press(/^(Hızlan|Boost)$/, 2500)).speed, 'boost').toBeGreaterThan(c.speed * 1.4);
  expect((await press(/^(Dur|Stop|Brake)$/, 3500)).speed, 'stop').toBeLessThan(c.speed * 0.6);

  // nothing lies on top of anything else
  const boxes = await page.evaluate(() => ['.touch', '.where', '.gauges'].map((s) => {
    const { left, right, top, bottom } = document.querySelector(s)!.getBoundingClientRect();
    return { s, left, right, top, bottom };
  }));
  for (const p of boxes) for (const q of boxes) if (p.s < q.s) expect(p.right <= q.left || q.right <= p.left || p.bottom <= q.top || q.bottom <= p.top, `${p.s} and ${q.s} overlap`).toBe(true);
});

test('a touch ends the tour, and help and buttons speak of thumbs', async ({ sky }) => {
  const { page } = sky;
  await sky.open();
  await page.getByRole('button', { name: /^(Kontroller|Controls)$/ }).tap();
  const help = page.locator('.keys');
  await expect(help).toContainText(/Ekranda sürükle|Drag on the picture/);
  await expect(help).not.toContainText('Shift');
  await page.getByRole('button', { name: /^(Kapat|Close)$/ }).tap();
  await page.getByRole('button', { name: /^(English|Türkçe)$/ }).tap(); // the other language
  const lang = await page.evaluate(() => globalThis.__sky.app.settings.lang);
  await page.getByRole('button', { name: /^(Sinematik tur|Cinematic tour)$/ }).tap();
  await page.waitForFunction(() => globalThis.__sky.app.mode === 'tour' && globalThis.__sky.app.pilot !== null, null, { timeout: 30_000 });
  await expect(page.locator('.touch button').last()).toHaveText(lang === 'en' ? 'Menu' : 'Menü');
  await page.touchscreen.tap(250, 200);
  await expect.poll(() => page.evaluate(() => globalThis.__sky.app.mode)).toBe('fly');
  expect(await page.evaluate(() => globalThis.__sky.app.pilot)).toBeNull();
});
