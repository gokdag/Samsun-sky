import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { Matrix4, PerspectiveCamera, Vector2, Vector3, Vector4, type Mesh, type Object3D, type RawShaderMaterial } from 'three';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { dateAt } from '../../src/app/settings.ts';
import { gridConvergence } from '../../src/core/geo.ts';
import { sunPosition } from '../../src/sky/sun.ts';
import { readModel } from '../../src/world/monument.ts';
import { Monuments } from '../../src/world/Monuments.ts';

/** The real class with the real files; the graphics card, the workers and the network are stand-ins. */
const data = join(import.meta.dirname, '..', '..', 'public', 'data');
const nap = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const models = new Map<string, unknown>();
let asked: string[] = [];
/** How often each of these files still fails. */
let broken = new Map<string, number>();
let open = 0;
const fails = (name: string): boolean => {
  const n = broken.get(name) ?? 0;
  broken.set(name, n - 1);
  return n > 0;
};
class FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null = null;
  async postMessage([href]: [string]) {
    const name = href.split('/').pop()!;
    asked.push(name);
    await nap(1);
    if (fails(name)) return this.onmessage?.({ data: { error: `${name}: 503` } });
    if (!models.has(name)) {
      const b = inflateSync(readFileSync(join(data, 'monuments', name)));
      models.set(name, readModel(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer));
    }
    this.onmessage?.({ data: models.get(name) });
  }
  terminate() {}
}

interface Shape { bright: Mesh[]; dark: Mesh[] }
interface Place {
  ready: boolean;
  site: { at: number[]; heading: number; files: [string][] };
  statues: { name: string; far: Shape; figures: { levels: Shape[] }[] }[];
  caster: Object3D;
  middle: Vector3;
  hugs: { value: Vector2; stray: number }[];
  target: unknown;
}
type Inside = { places: Place[]; vp: { value: Matrix4 }; settled(x: number, z: number): boolean; init(): Promise<void> };

function world() {
  const v = <T>(value: T) => ({ value });
  const busy = { now: 0, most: 0 };
  const engine = {
    objects: { vp: new Matrix4(), add() {}, uniforms: { uObjShadow: v('no own map') } },
    scene: { add() {} },
    onAdvance: [] as (() => void)[],
    position: new Vector3(),
    camera: new PerspectiveCamera(64, 1.78, 0.1, 1e5),
    height: 1080,
    reversed: true,
    shared: { uNearMid: v(new Vector4()), uNearSize: v(new Vector4()), uNearMat: v(new Matrix4()), uNearShadow: v<unknown>('no map nearby'), uSpotMid: v(new Vector4()), uSpotAim: v(new Vector3()), uSpotBody: v(new Vector2()), uSpots: v(Array.from({ length: 8 }, () => new Vector4())), uNight: v(0) },
    atmosphere: { sunDir: new Vector3(0.5, 0.6, 0.62).normalize() },
    quality: { anisotropy: 8, statues: 2048, buildings: 12000 },
    renderer: { autoClear: false, initRenderTarget() {}, setRenderTarget() {}, clear() {}, render(_: Object3D) {} },
    async upload() {
      busy.most = Math.max(busy.most, ++busy.now);
      await nap(8);
      busy.now--;
    },
  };
  const inside = new Monuments(engine as never, '/data/') as unknown as Inside;
  const step = () => { for (const f of engine.onAdvance) f(); };
  /** Fly there and wait for as long as a condition does not hold. */
  const go = async (at: number[], until: () => boolean, ms = 4000) => {
    engine.position.set(at[0], at[1] + 3, at[2] + 6);
    for (const t = Date.now(); Date.now() - t < ms; ) {
      step();
      if (until()) return;
      await nap(2);
    }
  };
  const place = (file: string) => inside.places.find((p) => p.site.files.some(([n]) => n === file))!;
  return { engine, inside, step, go, place, busy };
}
/** The sun of the app at an hour of its day. */
const sunAt = (hour: number, to: Vector3) => {
  const s = sunPosition(dateAt(hour), 41.29, 36.34);
  const az = s.azimuth - gridConvergence(36.34, 41.29);
  return to.set(Math.sin(az) * Math.cos(s.elevation), Math.sin(s.elevation), -Math.cos(az) * Math.cos(s.elevation));
};

beforeEach(() => {
  asked = [];
  broken = new Map();
  open = 0;
  vi.stubGlobal('Worker', FakeWorker);
  vi.stubGlobal('location', { href: 'http://localhost/' });
  vi.stubGlobal('createImageBitmap', async () => (open++, { width: 2048, height: 2048, close: () => open-- }));
  vi.stubGlobal('fetch', async (u: string) => {
    const name = String(u).split('/').pop()!;
    if (name === 'landmarks.json') return { ok: true, json: async () => JSON.parse(readFileSync(join(data, name), 'utf8')) };
    asked.push(name);
    await nap(1);
    return fails(name) ? { ok: false, status: 503 } : { ok: true, blob: async () => ({}) };
  });
});

describe('the statues as the rider comes near', () => {
  it('are fetched before they can be seen well, and go to the graphics card one place after the other', async () => {
    const { inside, go, place, busy } = world();
    await inside.init();
    const [x, , z] = place('bandirma').site.at;
    expect(inside.settled(x, z - 5000), 'nothing to wait for far away').toBe(true);
    expect(asked.filter((n) => !n.includes('-far'))).toEqual([]);
    expect(inside.settled(x, z - 1500), 'too far away to wait for them').toBe(true);
    expect(asked.some((n) => n === 'bandirma.bin'), 'but they are on their way').toBe(true);
    expect(inside.settled(x, z - 300)).toBe(false);
    await go(place('bandirma').site.at, () => inside.places.every((p) => p.ready));
    expect(inside.places.map((p) => p.ready)).toEqual(inside.places.map(() => true));
    expect(inside.settled(x, z)).toBe(true);
    expect(busy.most, 'uploads at the same time').toBe(1);
    expect(asked.filter((n) => n === 'bandirma-head.bin'), 'a head that stands on two bodies comes once').toHaveLength(1);
  });

  it('are asked for again after a fault, and only the one concerned stays simple for good', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { inside, go, place } = world();
    await inside.init();
    broken.set('pier-look.webp', 1);
    broken.set('onur-rider-form.webp', 99);
    await go(place('pier').site.at, () => place('pier').ready && place('bandirma').ready);
    expect(place('pier').ready, 'it came with the second try').toBe(true);
    expect(place('bandirma').ready).toBe(true);
    expect(asked.filter((n) => n === 'pier-look.webp')).toHaveLength(2);
    expect(said).not.toHaveBeenCalled();
    const { site } = place('onur-rider');
    await go(site.at, () => said.mock.calls.length > 0, 15000);
    expect(place('onur-rider').ready).toBe(false);
    expect(asked.filter((n) => n === 'onur-rider-form.webp')).toHaveLength(4);
    expect(said).toHaveBeenCalledTimes(1);
    expect(inside.settled(site.at[0], site.at[2]), 'nobody waits for it any longer').toBe(true);
    expect(place('onur-rider').caster.children, 'nothing of it is left behind').toHaveLength(place('onur-rider').statues.reduce((n, s) => n + s.far.dark.length, 0));
    broken.clear();
    await go([site.at[0], site.at[1], site.at[2] + 9000], () => !place('pier').ready);
    await go(site.at, () => place('onur-rider').ready);
    expect(place('onur-rider').ready, 'another chance on the next visit').toBe(true);
    said.mockRestore();
  }, 30000);

  it('do not keep the app from starting if one of their files is missing', async () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { inside, place } = world();
    broken.set('pier-heads-far.bin', 9);
    broken.set('bandirma-far.bin', 1);
    await inside.init();
    expect(place('pier'), 'left out').toBeUndefined();
    expect(place('bandirma'), 'had with the second try').toBeDefined();
    expect(place('onur-horse')).toBeDefined();
    expect(said).toHaveBeenCalledTimes(1);
    said.mockRestore();
  });

  it('give the memory back when the rider has left the town, and come again', async () => {
    const { inside, engine, go, place } = world();
    await inside.init();
    const near = place('bandirma').site.at;
    const all = () => inside.places.every((p) => p.ready);
    await go(near, all);
    const meshes = inside.places.map((p) => p.caster.children.length);
    expect(engine.shared.uNearShadow.value).not.toBe('no map nearby');
    await go([near[0], near[1], near[2] + 5000], () => false, 60);
    expect(all(), 'kept over the town').toBe(true);
    await go([near[0], near[1], near[2] + 7500], () => !inside.places.some((p) => p.ready));
    expect(inside.places.some((p) => p.ready || p.target)).toBe(false);
    expect(engine.shared.uNearShadow.value).toBe('no map nearby');
    expect(inside.places.map((p) => p.caster.children.length)).toEqual(inside.places.map((p) => p.statues.reduce((n, s) => n + s.far.dark.length, 0)));
    asked = [];
    await go(near, all);
    expect(all()).toBe(true);
    expect(inside.places.map((p) => p.caster.children.length)).toEqual(meshes);
    expect(asked.length, 'every file once more').toBe(new Set(asked).size);
  });
});

describe('the shadow map of a statue', () => {
  it('holds all of it at every hour, and each level asks it from further off than it strays', async () => {
    const { inside, engine, go, step, place } = world();
    await inside.init();
    await go(place('pier').site.at, () => inside.places.every((p) => p.ready));
    const wrong: string[] = [];
    let drawn = 0;
    let hour = 0;
    const q = new Vector4();
    engine.renderer.render = (caster: Object3D) => {
      const o = inside.places.find((p) => p.caster === caster);
      if (!o) return;
      drawn++;
      for (const s of o.statues) for (const [i, f] of s.figures.entries()) {
        let [out, n] = [0, 0];
        for (const d of f.levels[0].dark) {
          const u = (d.material as RawShaderMaterial).uniforms;
          const a = d.geometry.getAttribute('aPos').array;
          const { x, y, z } = u.uMiddle.value as Vector3;
          const unit = u.uStep.value as number;
          for (let k = 0; k < a.length; k += 4 * 23, n++) {
            q.set(a[k] * unit + x, a[k + 1] * unit + y, a[k + 2] * unit + z, 1).applyMatrix4(d.matrixWorld).applyMatrix4(inside.vp.value);
            if (q.z < 0 || q.z > 1 || Math.max(Math.abs(q.x), Math.abs(q.y)) > 0.95) out++;
          }
        }
        if (out) wrong.push(`${hour} h ${s.name} ${i}: ${out} of ${n} points outside`);
      }
    };
    for (const o of inside.places) {
      drawn = 0;
      engine.position.set(o.site.at[0], o.site.at[1] + 3, o.site.at[2] + 9);
      for (hour of [5.6, 7, 8.5, 10, 11.5, 13, 16, 18, 19.4]) {
        sunAt(hour, engine.atmosphere.sunDir);
        step();
        const [, wide, high, texel] = engine.shared.uNearSize.value.toArray();
        expect(texel, `${o.site.files[0][0]} at ${hour} h: metres a texel`).toBeLessThan(0.006);
        expect(Math.max(wide, high)).toBeLessThan(18);
        for (const { value, stray } of o.hugs) expect(value.x).toBeGreaterThanOrEqual(Math.max(2 * stray, 2 * texel));
      }
      expect(drawn, 'drawn again whenever the sun has moved').toBe(9);
    }
    expect(wrong).toEqual([]);
  });
});
