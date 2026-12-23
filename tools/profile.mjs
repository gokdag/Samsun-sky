// GPU milliseconds per feature: node tools/profile.mjs "$(cat tools/views.json)" [WxH] [quality] [feature,feature]
import { launch, URL_BASE } from './browser.mjs';
const [json, size = '1600x900', quality = 'high', only] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const { browser, page, errors } = await launch({ width: w, height: h });
await page.goto(`${URL_BASE}?manual=1&size=${size}&quality=${quality}`);
await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 30000 });
for (const v of JSON.parse(json)) {
  const r = await page.evaluate(([view, o]) => globalThis.__sky.profile(view, 24, o), [v, only?.split(',')]);
  const all = r.ms.all;
  console.log(`${v.name}: ${all} ms at ${r.size.join('x')}, ${r.trees} trees, ${r.near} near, ${r.tris} triangles, ${r.calls} calls`);
  console.log('   ' + Object.entries(r.ms).slice(1).map(([k, m]) => `${k} ${m} (${(all - m).toFixed(1)})`).join(' | '));
}
for (const e of [...new Set(errors)].slice(0, 5)) console.log(e);
await browser.close();
