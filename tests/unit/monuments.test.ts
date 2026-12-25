import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readModel, type Model } from '../../src/world/monument.ts';
import { BRONZE_FS, LOOK, PAINTED_FS } from '../../src/world/monuments.glsl.ts';

const root = join(import.meta.dirname, '..', '..');
const data = (f: string) => join(root, 'public', 'data', f);
const { monuments } = JSON.parse(readFileSync(data('landmarks.json'), 'utf8')) as { monuments: { files: [string, string, number[]?][]; at: number[]; heading: number; shadow: number; flood: number }[] };
const names = monuments.flatMap((m) => m.files);
const read = (f: string): Model => {
  const b = inflateSync(readFileSync(data(`monuments/${f}.bin`)));
  return readModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer);
};

/** What is wrong with a model: nothing, if all is well. */
function faults(m: Model, painted: boolean, far: boolean): string[] {
  const out: string[] = [];
  const looks = new Set<number>(Object.values(LOOK));
  const reach = (m.radius / m.unit) * 1.001 + 2;
  m.levels.flat().forEach((p, i) => {
    const n = p.pos.length / 4;
    if (p.nor.length / 4 !== n || p.uv.length / 2 !== n) out.push(`${i}: arrays of different length`);
    if (n > 65535) out.push(`${i}: ${n} vertices are too many for its index`);
    if (p.index.some((v) => v >= n)) out.push(`${i}: index beyond the last vertex`);
    if ((far && painted) !== !!p.tint) out.push(`${i}: colours of the far level`);
    let [bad, away, strange, off] = [0, 0, 0, 0];
    for (let v = 0; v < n; v++) {
      if (Math.abs(Math.hypot(p.nor[v * 4], p.nor[v * 4 + 1], p.nor[v * 4 + 2]) - 127) > 3) bad++;
      if (Math.hypot(p.pos[v * 4], p.pos[v * 4 + 1], p.pos[v * 4 + 2]) > reach) away++;
      if (!looks.has(p.pos[v * 4 + 3] & 15)) strange++; // above that: how far a figure is turned
      if (p.uv[v * 2] < 0 || p.uv[v * 2] > 16384 || p.uv[v * 2 + 1] < 0 || p.uv[v * 2 + 1] > 16384 || p.nor[v * 4 + 3] < 0) off++;
    }
    if (bad + away + strange + off) out.push(`${i}: ${bad} normals, ${away} places, ${strange} materials, ${off} picture places`);
  });
  return out;
}

describe('the statues', () => {
  it('have materials with the same numbers in the pipeline and in the app', () => {
    const list = /^LOOK = dict\(([^)]*)\)/m.exec(readFileSync(join(root, 'pipeline', 'monument', 'build.py'), 'utf8'))![1];
    expect(Object.fromEntries([...list.matchAll(/(\w+)=(\d+)/g)].map((m) => [m[1], Number(m[2])]))).toEqual({ ...LOOK });
    // every material is told apart by the shader that draws it, or is its plain case
    for (const [k, v] of Object.entries(LOOK)) if (k !== 'BRONZE') expect(k === 'GOLDEN' ? BRONZE_FS : PAINTED_FS, k).toContain(`is(${v})`);
  });

  it('were built for the app and not for a quick trial', () => {
    for (const [f] of names) for (const file of [f, `${f}-far`]) {
      const b = inflateSync(readFileSync(data(`monuments/${file}.bin`)));
      const { sky, stray, parts, area } = JSON.parse(b.subarray(4, 4 + b.readUInt32LE(0)).toString()) as { sky?: number; stray?: number[]; parts: number[]; area: number };
      expect(sky, `${file}: directions looked into for its shade`).toBeGreaterThanOrEqual(160);
      expect(stray, `${file}: how far each level strays from the finest`).toHaveLength(parts.length);
      // a level is shown once its triangles are one to three pixels wide (Monuments.ts GRAIN, BARE): it may stray by less than such a triangle
      const wide = read(file).levels.map((l) => Math.sqrt(area / (l.reduce((n, p) => n + p.index.length, 0) / 3)));
      expect(stray!.every((v, i) => (file === f && i === 0 ? v === 0 : v > 0 && v < 0.8 * wide[i])), `${file}: strays ${stray}, triangles ${wide}`).toBe(true);
    }
  });

  // a region of the pictures that is folded over itself gives one place the light and shade of another: torn-looking patches on a coat
  it.each([...new Set(names.map(([n]) => n))])('%s: no two places take the same pixel of its pictures', (name) => {
    const SIDE = 2048;
    const own = new Int32Array(SIDE * SIDE).fill(-1);
    let [all, twice, tri] = [0, 0, 0];
    for (const p of read(name).levels[0]) {
      for (let i = 0; i < p.index.length; i += 3, tri++) {
        const [ax, ay, bx, by, cx, cy] = [0, 1, 2].flatMap((k) => [p.uv[p.index[i + k] * 2], p.uv[p.index[i + k] * 2 + 1]].map((x) => (x / 16384) * SIDE));
        const d = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
        if (Math.abs(d) < 1e-9) continue;
        for (let y = Math.max(0, Math.floor(Math.min(ay, by, cy))); y < Math.min(SIDE, Math.max(ay, by, cy)); y++) {
          for (let x = Math.max(0, Math.floor(Math.min(ax, bx, cx))); x < Math.min(SIDE, Math.max(ax, bx, cx)); x++) {
            const [px, py] = [x + 0.5 - ax, y + 0.5 - ay];
            const [r, s] = [(px * (cy - ay) - py * (cx - ax)) / d, (py * (bx - ax) - px * (by - ay)) / d];
            if (r < 0.02 || s < 0.02 || r + s > 0.98) continue;
            all++;
            if (own[y * SIDE + x] >= 0) twice++;
            own[y * SIDE + x] = tri;
          }
        }
      }
    }
    expect(all).toBeGreaterThan(500_000);
    expect(twice / all).toBeLessThan(1e-4);
  });
  it('stand where they are said to stand', () => {
    expect(monuments.length).toBeGreaterThan(0);
    const onur = monuments.find((m) => m.files.some(([f]) => f.startsWith('onur')))!;
    expect(Math.hypot(onur.at[0] - 28184.9, onur.at[2] + 5053.3)).toBeLessThan(1);
    expect(onur.heading).toBe(320);
    // the figure on the foredeck and the group on the pier look at Samsun, which lies south-west of them
    for (const [file, x, z, heading] of [['bandirma', 28399.47, -5462.64, 190], ['pier', 28499.55, -5475.76, 234.95]] as const) {
      const m = monuments.find((q) => q.files.some(([f]) => f === file))!;
      expect(Math.hypot(m.at[0] - x, m.at[2] - z), file).toBeLessThan(0.05);
      expect(Math.abs(m.heading - heading), file).toBeLessThan(0.1);
    }
    for (const m of monuments) {
      expect(m.at.every(Number.isFinite) && m.heading >= 0 && m.heading < 360).toBe(true);
      expect(m.shadow, 'side of its shadow map').toBeGreaterThanOrEqual(1024);
    }
  });

  it.each(names)('%s: sound meshes that get lighter with every level', (name, how) => {
    for (const f of [`${name}-form.webp`, `${name}-look.webp`]) expect(existsSync(data(`monuments/${f}`)), f).toBe(true);
    const [near, far] = [read(name), read(`${name}-far`)];
    expect(faults(near, how === 'painted', false)).toEqual([]);
    expect(faults(far, how === 'painted', true)).toEqual([]);
    // as many as are drawn when everything stands there
    const often = (l: number, k: number) => (near.stand && near.of ? near.stand.filter(([who]) => who === near.of![l][k]).length : 1);
    const count = [...near.levels.map((l, i) => l.reduce((n, p, k) => n + (p.index.length / 3) * often(i, k), 0)), far.levels[0].reduce((n, p) => n + p.index.length / 3, 0)];
    for (let i = 1; i < count.length; i++) expect(count[i], count.join()).toBeLessThan(count[i - 1] * 0.5);
    expect(far.levels).toHaveLength(1);
    expect(far.top, 'metres above the middle').toBeGreaterThan(0.1);
    expect(far.top).toBeLessThanOrEqual(far.radius);
    if (!near.stand) {
      expect(far.unit).toBe(near.unit);
      expect(far.middle).toEqual(near.middle);
    }
  });

  it('that share their shapes are all set down where the list of people has them, on their feet and with their own heads', () => {
    // pipeline/monument/pier.py: body, head, metres ahead of the Pasha and to his left, degrees turned to the left, size
    const list = [...readFileSync(join(root, 'pipeline', 'monument', 'pier.py'), 'utf8').matchAll(/^ {4}\('(\w+)', '(h\d)', ([-\d.]+), ([-\d.]+), ([-\d]+), ([\d.]+)\),$/gm)].map(([, body, head, ...n]) => ({ body, head, n: n.map(Number) }));
    expect(list, 'his companions of 19 May 1919').toHaveLength(18);
    const crowds = names.map(([name]) => [name, read(name), read(`${name}-far`)] as const).filter(([, near]) => near.stand);
    expect(crowds.map(([name]) => name)).toEqual(['pier', 'pier-heads']);
    for (const [name, near, far] of crowds) {
      const { stand = [], of = [] } = near;
      const heads = name === 'pier-heads';
      expect(stand, name).toHaveLength(18);
      const shapes = new Map<string, number>();
      list.forEach(({ body, head, n: [ahead, left, turn, size] }, i) => {
        const [who, x, y, z, angle, scale] = stand[i];
        // the app looks along -z with x to the right; the head of someone who walks is a little ahead of his feet
        expect(Math.hypot(x + left, z + ahead), `${name} ${i}: metres from his place`).toBeLessThan(heads ? 0.35 : 1e-3);
        expect(Math.abs(y), `${name} ${i}`).toBeLessThan(0.12);
        expect(Math.abs((angle * 180) / Math.PI - turn), `${name} ${i}: degrees from his direction`).toBeLessThan(heads ? 25 : 0.01);
        expect(scale).toBe(size);
        const shape = heads ? head : body;
        expect(shapes.get(shape) ?? who, `${name} ${i}: ${shape} is always the same shape`).toBe(who);
        shapes.set(shape, who);
      });
      expect(new Set(shapes.values()).size, `${name}: as many shapes as names`).toBe(shapes.size);
      const lowest = new Map<number, number>();
      near.levels.forEach((level, l) => {
        expect(of[l], name).toHaveLength(level.length);
        expect([...new Set(of[l])].sort(), `${name}: every one of them has parts in level ${l}`).toEqual([...shapes.values()].sort());
        level.forEach(({ pos }, k) => { for (let v = 1; v < pos.length; v += 4) lowest.set(of[l][k], Math.min(lowest.get(of[l][k]) ?? Infinity, pos[v] * near.unit + near.middle[1])); });
      });
      for (const [who, y] of lowest) if (!heads) expect(Math.abs(y), `figure ${who}: metres from its soles to the planks`).toBeLessThan(0.02);
      // the far level holds them all in one piece: something of it is near each of them, and nothing far from all
      const cloud: [number, number][] = far.levels[0].flatMap(({ pos }) => Array.from({ length: pos.length / 4 }, (_, v): [number, number] => [pos[v * 4] * far.unit + far.middle[0], pos[v * 4 + 2] * far.unit + far.middle[2]]));
      const reach = heads ? 0.3 : 0.75;
      stand.forEach(([, x, , z], i) => expect(Math.min(...cloud.map(([a, b]) => Math.hypot(a - x, b - z))), `${name} ${i}: the far level shows him too`).toBeLessThan(reach / 2));
      expect(cloud.filter(([a, b]) => stand.every(([, x, , z]) => Math.hypot(a - x, b - z) > reach)), `${name}: far level beside them all`).toHaveLength(0);
      // nobody stands inside another
      const least = Math.min(...stand.flatMap(([, x, , z], i) => stand.slice(0, i).map(([, a, , b]) => Math.hypot(x - a, z - b))));
      expect(least, name).toBeGreaterThan(1);
    }
  });
});
