// node tools/shot.mjs <outDir> '<json array of views>' [WxH] [quality]
// view: { name, lon, lat, alt | agl, heading, pitch, roll?, fov?, date?, debug?, set? }
import { mkdirSync, writeFileSync } from 'node:fs';
import { launch, URL_BASE } from './browser.mjs';

const [out, json, size = '1600x900', quality = 'high'] = process.argv.slice(2);
const views = JSON.parse(json);
mkdirSync(out, { recursive: true });
const [w, h] = size.split('x').map(Number);
const { browser, page, errors } = await launch({ width: w, height: h });
try {
  await page.goto(`${URL_BASE}?manual=1&size=${size}&quality=${quality}`);
  await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 30000 });
  const fail = await page.evaluate(() => globalThis.__skyError);
  if (fail) throw new Error(fail);
  for (const v of views) {
    const t0 = Date.now();
    const r = await page.evaluate((view) => globalThis.__sky.shot(view), v);
    writeFileSync(`${out}/${v.name}.jpg`, Buffer.from(r.jpeg.split(',')[1], 'base64'));
    console.log(v.name, `${Date.now() - t0} ms`, JSON.stringify(r.info));
  }
} catch (e) {
  console.error(String(e));
  process.exitCode = 1;
} finally {
  for (const e of [...new Set(errors)].slice(0, 12)) console.log(e);
  await browser.close();
}
