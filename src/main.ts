import { WebGLRenderTarget, type Texture } from 'three';
import './ui/style.css';
import { App } from './app/App.ts';
import { SPOTS } from './app/spots.ts';
import { Arena, type Scene as Moment } from './cevgan/Arena.ts';
import { t } from './app/strings.ts';
import { h } from './ui/dom.ts';
import { Engine } from './engine.ts';
import { GpuTimer } from './gfx/GpuTimer.ts';
import { Pass } from './gfx/fullscreen.ts';
import { lonLatToWorld } from './core/geo.ts';
import { rotate } from './flight/Rig.ts';
import type { QualityName } from './core/quality.ts';
import { WorldEnv } from './flight/WorldEnv.ts';
import { Director } from './cinematic/Director.ts';
import { DISSOLVE, SHOTS } from './cinematic/film.ts';
import { Field, NOWHERE, type Air } from './weather/field.ts';
import { Companion } from './yelkovan/Companion.ts';
import type { Pose } from './yelkovan/Yelkovan.ts';

const q = new URLSearchParams(location.search);
const canvas = document.getElementById('view') as HTMLCanvasElement;
const size = q.get('size')?.split('x').map(Number) as [number, number] | undefined;

interface View {
  lon: number; lat: number; alt?: number; agl?: number; heading?: number; pitch?: number; roll?: number; fov?: number; date?: string; debug?: number; set?: Record<string, number>;
  broom?: { yaw?: number; bank?: number; wave?: number };
  /** Yelkovan beside the camera: metres to the right, up and ahead, degrees relative to the view. */
  yelkovan?: { right: number; up: number; ahead: number; yaw?: number; pitch?: number; bank?: number; pose?: Partial<Pose>; t?: number };
  /** Invented weather, the same over the whole region: whatever differs from a clear day without wind. */
  weather?: Partial<Air>;
  /** A moment of the match in the stadium. */
  match?: Moment;
}
const RAD = Math.PI / 180;

const base = import.meta.env.BASE_URL + 'data/';
const quality = q.get('quality') as QualityName | null;

/** Engine without the application around it, for still images and measurements (tools/shot.mjs, tests). */
async function bench(): Promise<void> {
  const engine = await Engine.create({ canvas, base, quality: quality ?? 'high', size });
  const companion = new Companion(engine);
  const arena = new Arena(engine, base);
  let shown = 'null';
  const place = (v: View) => {
    const p = lonLatToWorld(v.lon, v.lat);
    engine.position.x = p.x;
    engine.position.z = p.z;
    engine.position.y = v.alt ?? Math.max(0, engine.heights.height(p.x, p.z)) + (v.agl ?? 300);
    engine.look(v.heading ?? 0, v.pitch ?? -8, v.roll ?? 0);
    engine.camera.fov = v.fov ?? 68;
    engine.camera.updateProjectionMatrix();
    if (v.date) engine.date = new Date(v.date);
    engine.broom.group.visible = !!v.broom;
    if (v.broom) {
      const o = rotate(RAD * (v.heading ?? 0) + (v.broom.yaw ?? 0) * RAD, 0, (v.broom.bank ?? 0) * RAD, 0, 0.425, 0.66);
      engine.broom.group.position.set(-o[0], -o[1], -o[2]);
      engine.broom.group.rotation.set(0.05, -RAD * ((v.heading ?? 0) + (v.broom.yaw ?? 0)), -(v.broom.bank ?? 0) * RAD, 'YXZ');
    }
    if (v.broom?.wave !== undefined) engine.broom.show(v.broom.wave);
    if (v.match) {
      const o = arena.pose(v.match);
      if (o) {
        engine.position.set(o.x, o.y, o.z);
        engine.look(o.heading, o.pitch);
      }
    }
    companion.show(v.yelkovan ? { ...v.yelkovan, heading: v.heading ?? 0 } : null);
    engine.terrain.uniforms.uDebug.value = v.debug ?? 0;
    const sky = JSON.stringify(v.weather ?? null);
    if (sky !== shown) {
      shown = sky;
      const f = new Field();
      if (v.weather) f.fill({ low: 0, mid: 0, high: 0, base: 900, top: 1500, rain: 0, melt: 2500, haze: 0.05, floor: 0, deep: 900, windE: 0, windN: 0, aloftE: 0, aloftN: 0, temp: 15, snowline: NOWHERE, thunder: 0, ...v.weather });
      engine.air.show(v.weather ? f : null, 0);
    }
    for (const [k, x] of Object.entries(v.set ?? {})) {
      const path = k.split('.');
      const last = path.pop()!;
      if (path[0] === 'u') engine.shared[last].value = x;
      else (path.reduce((o, n) => o[n] as Record<string, unknown>, engine as unknown as Record<string, unknown>) as Record<string, unknown>)[last] = x;
    }
  };
  const settle = async (v: View, max = 900) => {
    let calm = 0;
    for (let i = 0; i < max && calm < 4; i++) {
      place(v);
      engine.render(1 / 60);
      calm = engine.store.idle && engine.buildings.idle && engine.structures.idle && engine.monuments.idle ? calm + 1 : 0;
      await new Promise((r) => setTimeout(r, engine.store.idle ? 0 : 4));
    }
  };
  /** Copy any 2D or array texture to a PNG for inspection. */
  const dump = (tex: Texture, layer = -1, size = 1024, gain = 1) => {
    const rt = new WebGLRenderTarget(size, size);
    const pass = new Pass(layer < 0 ? `uniform sampler2D uT; uniform float uG; void main() { fragColor = vec4(texture(uT, vUv).rgb * uG, 1.0); }` : `uniform sampler2DArray uT; uniform float uG; void main() { vec4 c = texture(uT, vec3(vUv, ${layer}.0)); fragColor = vec4(mix(vec3(0.75, 0.2, 0.75), c.rgb, c.a) * uG, 1.0); }`, { uT: { value: tex }, uG: { value: gain } });
    pass.render(engine.renderer, rt);
    const px = new Uint8Array(size * size * 4);
    engine.renderer.readRenderTargetPixels(rt, 0, 0, size, size, px);
    const c = document.createElement('canvas');
    c.width = c.height = size;
    c.getContext('2d')!.putImageData(new ImageData(new Uint8ClampedArray(px.buffer), size, size), 0, 0);
    rt.dispose();
    return c.toDataURL('image/png');
  };
  (window as unknown as Record<string, unknown>).__sky = {
    engine,
    arena,
    dump,
    /** GPU time of a settled view, whole and with one feature at a time switched off (tools/profile.mjs). */
    async profile(v: View, frames = 24, only?: string[]) {
      const gpu = new GpuTimer(engine.renderer.getContext() as WebGL2RenderingContext);
      const run = async (n: number) => {
        gpu.samples.length = 0;
        while (gpu.samples.length < n) {
          place(v);
          gpu.begin();
          engine.render(1 / 60);
          gpu.end();
          await new Promise(requestAnimationFrame);
        }
        const s = gpu.samples.slice(-n).sort((a, b) => a - b);
        return +s[n >> 1].toFixed(2);
      };
      if (v.yelkovan) await companion.prepare();
      if (v.match) await arena.prepare();
      await settle(v);
      await run(12);
      const off: Record<string, [() => void, () => void]> = {
        clouds: [() => (engine.clouds.enabled = false), () => (engine.clouds.enabled = true)],
        forest: [() => (engine.forest.group.visible = false), () => (engine.forest.group.visible = true)],
        buildings: [() => (engine.buildings.group.visible = false), () => (engine.buildings.group.visible = true)],
        structures: [() => (engine.structures.group.visible = false), () => (engine.structures.group.visible = true)],
        monuments: [() => (engine.monuments.group.visible = false), () => (engine.monuments.group.visible = true)],
        undergrowth: [() => (engine.undergrowth.group.visible = false), () => (engine.undergrowth.group.visible = true)],
        objectShadows: [() => (engine.objects.enabled = false), () => (engine.objects.enabled = true)],
        terrain: [() => (engine.terrain.mesh.visible = false), () => (engine.terrain.mesh.visible = true)],
        ...(v.match ? { match: [() => (arena.hidden = true), () => (arena.hidden = false)], ...arena.parts() } : {}),
        msaa: [() => { engine.quality.samples = 0; engine.width = 0; engine.resize(); }, () => { engine.quality.samples = 4; engine.width = 0; engine.resize(); }],
      };
      const out: Record<string, number> = { all: await run(frames) };
      for (const [k, [a, b]] of Object.entries(off)) {
        if (only && !only.includes(k)) continue;
        a();
        await run(5);
        out[`without ${k}`] = await run(frames >> 1);
        b();
        await run(3);
      }
      return { ms: out, size: [engine.width, engine.height], trees: engine.forest.drawn, near: engine.forest.near, tris: engine.renderer.info.render.triangles, calls: engine.renderer.info.render.calls };
    },
    /** Black land against the sky, nothing else (tools/skyline.mjs). */
    async silhouette(v: View) {
      engine.clouds.enabled = false;
      engine.forest.group.visible = engine.buildings.group.visible = engine.structures.group.visible = engine.monuments.group.visible = engine.undergrowth.group.visible = false;
      await settle({ ...v, debug: 5 });
      for (let i = 0; i < 4; i++) engine.render(1 / 60);
      return { png: canvas.toDataURL('image/png'), alt: engine.position.y, width: engine.width, height: engine.height };
    },
    lonLatToWorld,
    async shot(v: View) {
      if (v.yelkovan || v.broom?.wave !== undefined) await companion.prepare();
      if (v.match) await arena.prepare();
      await settle(v);
      engine.shadow.invalidate();
      engine.syncAdaptation = true;
      engine.adaptation = 1;
      for (let i = 0; i < 12; i++) engine.render(1 / 60);
      for (let i = 0; i < 12; i++) engine.render(1 / 3); // let the eye adapt
      for (let i = 0; i < 8; i++) engine.render(1 / 60);
      const jpeg = canvas.toDataURL('image/jpeg', 0.94);
      const s = engine.store.stats;
      return { jpeg, info: { alt: Math.round(engine.position.y), sun: ((engine.sunElevation * 180) / Math.PI).toFixed(1), az: ((engine.sunAzimuth * 180) / Math.PI).toFixed(0), exp: engine.post.exposure.toFixed(2), lum: engine.post.luminance.toFixed(3), adapt: engine.adaptation.toFixed(2), patches: engine.terrain.quadtree.count, trees: engine.forest.drawn, near: engine.forest.near, bld: engine.buildings.loaded, tiles: engine.store.tiles.size, failed: s.failed, calls: engine.renderer.info.render.calls, tris: engine.renderer.info.render.triangles } };
    },
  };
}
/** Renders the short film picture by picture for tools/film.mjs. Same engine, same flight model, fixed time steps. */
async function studio(): Promise<void> {
  const [w, hgt] = size ?? [1920, 1080];
  const engine = await Engine.create({ canvas, base, quality: quality ?? 'ultra', size: [w, hgt] });
  Object.assign(engine.clouds.settings, { steps: 700, step: 14, scale: 0.75 });
  engine.clouds.resize(w, hgt);
  const film = new Director(engine, new WorldEnv(engine.store, engine.heights, engine.buildings, engine.structures.solids));
  const sheet = document.createElement('canvas');
  sheet.width = w;
  sheet.height = hgt;
  const c = sheet.getContext('2d', { alpha: false })!;
  const compose = (titles: boolean) => {
    c.drawImage(canvas, 0, 0);
    if (titles) film.titles(c, w, hgt);
  };
  (window as unknown as Record<string, unknown>).__film = {
    shots: SHOTS.map((s) => ({ id: s.id, seconds: s.seconds })),
    dissolve: DISSOLVE,
    async stills(i: number, times: number[], titles = true) {
      await film.load(i, true);
      const out: string[] = [];
      for (const t of times) {
        film.seek(t);
        engine.clouds.reset();
        engine.time = film.shot.sky + t;
        for (let k = 0; k < 3; k++) await film.picture(0, 60, 8);
        compose(titles);
        out.push(sheet.toDataURL('image/jpeg', 0.93));
      }
      return out;
    },
    async render(i: number, fps: number, moments: number, frames: number, url: string) {
      await film.load(i, true);
      const speeds: number[] = [];
      let sent: Promise<unknown> = Promise.resolve();
      for (let n = 0; n < frames; n++) {
        await film.picture(n, fps, moments);
        compose(true);
        speeds.push(Math.round(film.speed * 10) / 10);
        const px = c.getImageData(0, 0, w, hgt).data;
        await sent;
        sent = fetch(url, { method: 'POST', body: px }).then((r) => {
          if (!r.ok) throw new Error(`frame refused: ${r.status}`);
        });
      }
      await sent;
      return speeds;
    },
  };
}

async function start(): Promise<void> {
  if (q.has('manual')) return bench();
  if (q.get('film') === 'studio') return studio();
  const app = await App.create(canvas, base, { ...(quality ? { quality } : {}), ...(q.get('live') === '0' ? { live: false } : {}), size, pixelRatio: q.has('pr') ? Number(q.get('pr')) : undefined });
  (window as unknown as Record<string, unknown>).__sky = { app, engine: app.engine, lonLatToWorld };
  await app.run(SPOTS.find((s) => s.id === q.get('spot')) ?? SPOTS[0]);
  document.body.dataset.ready = '1';
}

start().catch((e: unknown) => {
  console.error(e);
  const text = String((e as Error)?.message ?? e);
  (window as unknown as Record<string, unknown>).__skyError = String((e as Error)?.stack ?? e);
  const gl = !document.createElement('canvas').getContext('webgl2');
  document.body.append(h('div.fatal', { role: 'alert' }, h('strong', {}, gl ? t('gl') : t('err')), h('code', {}, text)));
});
