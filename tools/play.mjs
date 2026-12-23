// Fly the real app in Chrome with scripted keys and mouse, and save screenshots.
//   node tools/play.mjs <outDir> '<json steps>' [WxH] [query]
// steps: {wait: s} {down: 'KeyW'} {up: 'KeyW'} {press: 'KeyM'} {shot: 'name'} {click: 'css'} {move: [dx, dy]} {eval: 'js'}
import { mkdirSync, writeFileSync } from 'node:fs';
import { launch } from './browser.mjs';

const [out = '.', steps = '[]', size = '1600x900', query = ''] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const [w, h] = size.split('x').map(Number);
const { browser, page } = await launch({ width: w, height: h });
const errors = [];
page.on('console', (m) => ['error', 'warning'].includes(m.type()) && errors.push(m.text().slice(0, 300)));
page.on('pageerror', (e) => errors.push(String(e).slice(0, 500)));
const t0 = Date.now();
await page.goto(`http://localhost:5188/?${query}`);
await page.waitForFunction(() => document.body.dataset.ready === '1' || window.__skyError, null, { timeout: 60000 });
const err = await page.evaluate(() => window.__skyError);
if (err) console.log('START FAILED', err);
console.log('ready after', Date.now() - t0, 'ms');
for (const s of JSON.parse(steps)) {
  if (s.wait) await page.waitForTimeout(s.wait * 1000);
  if (s.down) await page.keyboard.down(s.down);
  if (s.up) await page.keyboard.up(s.up);
  if (s.press) await page.keyboard.press(s.press);
  if (s.click) await page.click(s.click);
  if (s.fill) await page.fill(s.fill[0], s.fill[1]);
  if (s.move) await page.mouse.move(w / 2 + s.move[0], h / 2 + s.move[1], { steps: 12 });
  if (s.eval) console.log(JSON.stringify(await page.evaluate(s.eval)));
  if (s.shot) writeFileSync(`${out}/${s.shot}.jpg`, await page.screenshot({ type: 'jpeg', quality: 90 }));
}
if (errors.length) console.log('CONSOLE', errors.slice(0, 12).join('\n'));
await browser.close();
