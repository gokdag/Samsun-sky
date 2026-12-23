// node tools/eval.mjs <file.js> [out.png] : run a page script against the manual-mode app; a returned data URL is saved
import { readFileSync, writeFileSync } from 'node:fs';
import { launch, URL_BASE } from './browser.mjs';
const [file, out, q = 'manual=1&size=1280x720&quality=high'] = process.argv.slice(2);
const { browser, page, errors } = await launch({ width: 1280, height: 720 });
try {
  await page.goto(`${URL_BASE}?${q}`);
  await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 40000 });
  const fail = await page.evaluate(() => globalThis.__skyError);
  if (fail) throw new Error(fail);
  const r = await page.evaluate(`(async () => { const sky = globalThis.__sky; ${readFileSync(file, 'utf8')} })()`);
  if (typeof r === 'string' && r.startsWith('data:')) writeFileSync(out, Buffer.from(r.split(',')[1], 'base64'));
  else if (Array.isArray(r) && typeof r[0] === 'string' && r[0].startsWith('data:')) r.forEach((d, i) => writeFileSync(out.replace(/(\.\w+)$/, `_${i}$1`), Buffer.from(d.split(',')[1], 'base64')));
  else console.log(JSON.stringify(r, null, 1));
} catch (e) {
  console.error(String(e));
  process.exitCode = 1;
} finally {
  for (const e of [...new Set(errors)].slice(0, 12)) console.log(e.slice(0, 1800));
  await browser.close();
}
