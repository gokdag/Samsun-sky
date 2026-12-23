// Render one view with small shader changes next to each other, to find out where an artefact comes from.
//   node tools/variants.mjs <out.jpg> '<json view>' <variants.json> [WxH] [x,y,w,h crop] [zoom]
// variants.json: { "name": { "target": "clouds.march", "swap": [["from", "to"], ...], "set": { "clouds.settings.steps": 200 } } }
import { readFileSync, writeFileSync } from 'node:fs';
import { launch, URL_BASE } from './browser.mjs';
const [out, view, file, size = '1600x900', crop = '0,0,1600,900', zoom = '1'] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const { browser, page, errors } = await launch({ width: w, height: h });
await page.goto(`${URL_BASE}?manual=1&size=${size}&quality=${process.env.Q ?? 'high'}`);
await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 30000 });
const jpeg = await page.evaluate(async ([v, variants, crop, zoom]) => {
  const { engine } = globalThis.__sky;
  const at = (path) => path.split('.').reduce((o, k) => o[k], engine);
  const [x, y, cw, ch] = crop;
  const names = Object.keys(variants);
  const cols = Math.min(2, names.length);
  const c = document.createElement('canvas');
  c.width = cw * zoom * cols;
  c.height = ch * zoom * Math.ceil(names.length / cols);
  const g = c.getContext('2d');
  g.imageSmoothingEnabled = false;
  g.font = '20px sans-serif';
  let i = 0;
  for (const n of names) {
    const { target, swap = [], set = {} } = variants[n];
    const undo = [];
    if (swap.length) {
      const m = at(target).material;
      const src = { vertexShader: m.vertexShader, fragmentShader: m.fragmentShader };
      for (const one of swap) {
        // [from, to] in the fragment shader, or [stage, from, to]
        const [stage, a, b] = one.length === 3 ? one : ['fragmentShader', ...one];
        if (!m[stage].includes(a)) throw new Error(`not found: ${a}`);
        m[stage] = m[stage].replace(a, b);
      }
      m.needsUpdate = true;
      undo.push(() => (Object.assign(m, src), (m.needsUpdate = true)));
    }
    for (const [p, val] of Object.entries(set)) {
      const k = p.split('.');
      const last = k.pop();
      const o = k.length ? at(k.join('.')) : engine;
      const old = o[last];
      o[last] = val;
      undo.push(() => (o[last] = old));
    }
    if (set['clouds.settings.scale']) engine.clouds.resize(engine.width, engine.height);
    const r = await globalThis.__sky.shot(v);
    const img = new Image();
    img.src = r.jpeg;
    await img.decode();
    const [dx, dy] = [(i % cols) * cw * zoom, Math.floor(i / cols) * ch * zoom];
    g.drawImage(img, x, y, cw, ch, dx, dy, cw * zoom, ch * zoom);
    g.fillStyle = '#000';
    g.fillRect(dx, dy, g.measureText(n).width + 16, 28);
    g.fillStyle = '#fff';
    g.fillText(n, dx + 8, dy + 21);
    for (const u of undo) u();
    if (set['clouds.settings.scale']) engine.clouds.resize(engine.width, engine.height);
    i++;
  }
  return c.toDataURL('image/jpeg', 0.93);
}, [JSON.parse(view), JSON.parse(readFileSync(file, 'utf8')), crop.split(',').map(Number), Number(zoom)]);
writeFileSync(out, Buffer.from(jpeg.split(',')[1], 'base64'));
for (const e of [...new Set(errors)].slice(0, 4)) console.log(e.slice(0, 900));
await browser.close();
