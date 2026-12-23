// What does each part of the terrain shader cost? Replace it by a constant and measure the whole frame again.
//   node tools/shadercost.mjs '<json views>' [WxH] [quality] [part,part]
import { launch, URL_BASE } from './browser.mjs';
const [json, size = '1920x1080', quality = 'high', only] = process.argv.slice(2);
const [w, h] = size.split('x').map(Number);
const { browser, page, errors } = await launch({ width: w, height: h });
await page.goto(`${URL_BASE}?manual=1&size=${size}&quality=${quality}`);
await page.waitForFunction(() => globalThis.__sky || globalThis.__skyError, null, { timeout: 30000 });
const cuts = {
  nothing: [],
  air: [['color = applyAir(color, vRel, vWorld.y);', '']],
  objectShadow: [['objectShadowW(vRel, N, cover)', '(cover = 1.0, 1.0)']],
  treeShade: [['canopyShadow(vUvD, vLayer.z, vTexel, 0.2, slope.xy, j, 9)', '1.0']],
  land: [['land = shadeGround(macro, N, V, dist, svf, shadow, canopy, cls, road, sdRoad, shore, hasDet)', 'land = macro * shadow']],
  water: [['sea = shadeWater(vRel, vWorld, macro, energy, vec2(0.0), shadow, foam)', 'sea = macro * shadow']],
  cubic: [['if (mag < 0.36 && vLayer.y >= 0.0)', 'if (false)']],
  materials: [['float r = matRepeat(m) / 8192.0;', 'ratio = vec3(1.0); nh = vec3(0.0, 0.0, 0.5); return; float r = matRepeat(m) / 8192.0;']],
  relief: [['if (relK > 0.0) {', 'if (false) {']],
  variation: [['if (midK > 0.0) {', 'if (false) {']],
  canopy: [['if (hasDet && canopy > 1.0) {', 'if (false) {']],
  roads: [['if (hasDet && road > 0) {', 'if (false) {']],
  all: [['void main() {', 'void main() { fragColor = vec4(0.1); return; }\nvoid unused() {']],
};
for (const v of JSON.parse(json)) {
  const out = await page.evaluate(async ([view, cuts]) => {
    const m = globalThis.__sky.engine.terrain.mesh.material;
    const src = m.fragmentShader;
    const r = {};
    for (const [k, list] of Object.entries(cuts)) {
      let s = src;
      for (const [a, b] of list) {
        if (!s.includes(a)) throw new Error(`not in the shader: ${a}`);
        s = s.replace(a, b);
      }
      m.fragmentShader = s;
      m.needsUpdate = true;
      r[k] = (await globalThis.__sky.profile(view, 16, [])).ms.all;
    }
    m.fragmentShader = src;
    m.needsUpdate = true;
    return r;
  }, [v, only ? Object.fromEntries(Object.entries(cuts).filter(([k]) => k === 'nothing' || only.split(',').includes(k))) : cuts]);
  console.log(v.name, Object.entries(out).map(([k, ms]) => `${k} ${ms} (${(out.nothing - ms).toFixed(1)})`).join(' | '));
}
for (const e of [...new Set(errors)].slice(0, 5)) console.log(e.slice(0, 600));
await browser.close();
