import { BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, FrontSide, GLSL3, Group, Mesh, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, Sphere, SrcAlphaFactor, Vector3, ZeroFactor, type Frustum, type IUniform, type Matrix4 } from 'three';
import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';
import type { StructureResult, StructureTile } from '../data/structure.worker.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ARENA_GLSL } from '../cevgan/pitch.ts';
import { AIR_GLSL, SNOW_GLSL } from '../sky/air.glsl.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { Solids } from './Solids.ts';
import { COVER_VS, PULL, STRUCT_FS, STRUCT_VS } from './structures.glsl.ts';

const CAST_VS = /* glsl */ `
in vec3 position; uniform mat4 uShadowVP; uniform vec3 uTile, uCam; uniform float uCurv;
void main() { vec3 p = vec3(position.x + uTile.x, position.y - uCam.y, position.z + uTile.z); p.y -= dot(p.xz, p.xz) * uCurv; gl_Position = uShadowVP * vec4(p, 1.0); }`;
const DEPTH_FS = 'layout(location = 0) out vec4 o; void main() { o = vec4(1.0); }';

/** Parts smaller than about a pixel beyond this distance are left out. */
const FINE = 1200;

type Drawn = Mesh<BufferGeometry, RawShaderMaterial>;
interface Tile {
  key: string;
  x: number;
  z: number;
  size: number;
  min: number;
  max: number;
  state: 'idle' | 'loading' | 'ready' | 'failed';
  solid: Drawn | null;
  fence: Drawn | null;
  cover: Drawn | null;
  cast: Drawn | null;
  data: Pick<StructureTile, 'coarse' | 'fences'> | null;
  indices: number;
}

/** Bridges, tunnels, the airport and landmarks: modelled geometry, streamed in 2.56 km tiles. */
export class Structures {
  readonly group = new Group();
  readonly shadowGroup = new Group();
  readonly uniforms: Record<string, IUniform>;
  triangles = 0;
  loaded = 0;
  private readonly tiles = new Map<string, Tile>();
  private worker: Worker | null = null;
  private readonly wait = new Map<number, Tile>();
  private readonly queue: StructureResult[] = [];
  private readonly solid: RawShaderMaterial;
  private readonly fence: RawShaderMaterial;
  private readonly cover: RawShaderMaterial;
  private readonly caster: RawShaderMaterial;
  private readonly sphere = new Sphere();
  private readonly cam = new Vector3();
  /** What can be touched and flown through. */
  readonly solids = new Solids();
  private id = 1;
  /** 0 outside .. 1 inside a tunnel, eased: eyes need a moment. */
  dusk = 0;
  /** The camera is in a tunnel, or in a cutting below the surface of the land. */
  below = false;

  constructor(private readonly base: string, shared: Record<string, IUniform>, private readonly range: number, shadowVP: Matrix4) {
    const u = (this.uniforms = { ...shared, uTile: { value: new Vector3() }, uLamp: { value: 0 } });
    const vertexShader = PRECISION + AIR_GLSL + PULL + STRUCT_VS;
    const lib = ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + SNOW_GLSL + ARENA_GLSL;
    this.solid = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: u, vertexShader, fragmentShader: PRECISION + lib + STRUCT_FS, side: FrontSide });
    // Railings are thinner than a pixel most of the time, so they are blended over the finished picture. Alpha stays as it was.
    this.fence = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: u, vertexShader, fragmentShader: PRECISION + '#define FENCE\n' + lib + STRUCT_FS, side: FrontSide, transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: SrcAlphaFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor });
    this.cover = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: u, vertexShader: PRECISION + PULL + COVER_VS, fragmentShader: PRECISION + DEPTH_FS, side: FrontSide, colorWrite: false });
    this.caster = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { uTile: u.uTile, uCam: shared.uCam, uCurv: shared.uCurv, uShadowVP: { value: shadowVP } }, vertexShader: PRECISION + CAST_VS, fragmentShader: PRECISION + DEPTH_FS, side: DoubleSide, colorWrite: false });
  }

  async init(): Promise<void> {
    const res = await fetch(`${this.base}s/index.json`);
    if (!res.ok) return;
    const j = (await res.json()) as { level: number; tiles: Record<string, [number, number, number]> };
    this.solids.level = j.level;
    const size = ROOT_SIZE / 2 ** j.level;
    for (const [key, [min, max]] of Object.entries(j.tiles)) {
      const [ix, iy] = key.split('_').map(Number);
      this.tiles.set(key, { key, x: ROOT_X + ix * size, z: ROOT_Z + iy * size, size, min, max, state: 'idle', solid: null, fence: null, cover: null, cast: null, data: null, indices: 0 });
    }
    this.worker = new Worker(new URL('../data/structure.worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (e: MessageEvent<StructureResult>) => this.queue.push(e.data);
  }

  get idle(): boolean {
    return this.wait.size === 0 && this.queue.length === 0;
  }

  /** exposure: how far the eye is open, so that lamps in a tunnel light it for eyes that came in from the sun. */
  update(cam: Vector3, frustum: Frustum, dt: number, ground: number, exposure: number): void {
    this.cam.copy(cam);
    this.arrivals();
    const p = this.solids.shape(cam.x, cam.y, cam.z, ground);
    this.below = p.inside;
    this.dusk += ((p.tunnel ? 1 : 0) - this.dusk) * (1 - Math.exp(-dt / 0.5));
    const night = this.uniforms.uNight.value as number;
    this.uniforms.uLamp.value = (1.5 * Math.max(this.dusk, 0.22 + 0.78 * night)) / Math.max(exposure, 1e-3);
    this.triangles = 0;
    const want: { t: Tile; d: number }[] = [];
    for (const t of this.tiles.values()) {
      const d = Math.hypot(Math.max(t.x - cam.x, 0, cam.x - t.x - t.size), Math.max(t.z - cam.z, 0, cam.z - t.z - t.size));
      if (d > this.range * 1.15) {
        if (t.solid && d > this.range * 1.5) this.drop(t);
        else if (t.solid) t.solid.visible = t.fence!.visible = t.cover!.visible = false;
        continue;
      }
      if (t.state === 'idle') want.push({ t, d });
      if (!t.solid || !t.data) continue;
      this.sphere.center.set(t.x + t.size / 2 - cam.x, (t.min + t.max) / 2 - cam.y, t.z + t.size / 2 - cam.z);
      this.sphere.radius = Math.hypot(t.size * 0.76, (t.max - t.min) / 2 + 20);
      const on = d < this.range && frustum.intersectsSphere(this.sphere);
      const close = d < FINE;
      t.solid.visible = on;
      t.fence!.visible = on && close && t.data.fences > 0;
      t.cover!.visible = on && d < 6000 && t.cover!.geometry.getAttribute('position').count > 0;
      if (!on) continue;
      const n = close ? t.indices - t.data.fences : t.data.coarse;
      t.solid.geometry.setDrawRange(0, n);
      t.solid.renderOrder = 0.4 + d / 20000;
      this.triangles += (n + (close ? t.data.fences : 0)) / 3;
    }
    want.sort((a, b) => a.d - b.d);
    for (const { t } of want) {
      if (this.wait.size >= 3 || !this.worker) break;
      t.state = 'loading';
      const id = this.id++;
      this.wait.set(id, t);
      this.worker.postMessage({ id, url: new URL(`${this.base}s/${t.key}.bin`, location.href).href });
    }
  }

  /** At most one upload per frame. */
  private arrivals(): void {
    const r = this.queue.shift();
    const t = r && this.wait.get(r.id);
    if (!r || !t) return;
    this.wait.delete(r.id);
    if (!r.ok) {
      t.state = 'failed';
      console.error(`structures ${t.key}: ${r.error}`);
      return;
    }
    this.build(t, r.tile);
  }

  private build(t: Tile, r: StructureTile): void {
    const attributes = { position: new BufferAttribute(r.position, 3), normal: new BufferAttribute(r.normal, 4), uv: new BufferAttribute(r.uv, 2), color: new BufferAttribute(r.color, 4) };
    const index = new BufferAttribute(r.index, 1);
    const place = (_r: unknown, _s: unknown, _c: unknown, _g: unknown, m: unknown) => {
      (this.uniforms.uTile.value as Vector3).set(t.x - this.cam.x, 0, t.z - this.cam.z);
      (m as RawShaderMaterial).uniformsNeedUpdate = true;
    };
    const mesh = (material: RawShaderMaterial, order: number, start: number, count: number): Drawn => {
      const g = new BufferGeometry();
      for (const [name, a] of Object.entries(attributes)) g.setAttribute(name, a);
      g.setIndex(index);
      g.setDrawRange(start, count);
      return this.prepare(new Mesh(g, material), order, place);
    };
    t.solid = mesh(this.solid, 0.4, 0, r.coarse);
    t.fence = mesh(this.fence, 1100, r.index.length - r.fences, r.fences);
    t.cast = mesh(this.caster, 0, 0, r.index.length - r.fences);
    const lid = new BufferGeometry();
    lid.setAttribute('position', new BufferAttribute(r.cover, 3));
    t.cover = this.prepare(new Mesh(lid, this.cover), 499, place);
    t.data = { coarse: r.coarse, fences: r.fences };
    this.solids.put(t.key, r.boxes, r.zones);
    t.indices = r.index.length;
    t.state = 'ready';
    this.shadowGroup.add(t.cast);
    this.group.add(t.solid, t.fence, t.cover);
    this.loaded++;
  }

  private prepare(m: Drawn, order: number, place: Drawn['onBeforeRender']): Drawn {
    m.geometry.boundingSphere = new Sphere(new Vector3(), 1e9);
    m.frustumCulled = false;
    m.matrixAutoUpdate = false;
    m.renderOrder = order;
    m.visible = false;
    m.onBeforeRender = place;
    return m;
  }

  private drop(t: Tile): void {
    this.group.remove(t.solid!, t.fence!, t.cover!);
    this.shadowGroup.remove(t.cast!);
    for (const m of [t.solid, t.fence, t.cover, t.cast]) m!.geometry.dispose();
    t.solid = t.fence = t.cover = t.cast = null;
    t.data = null;
    this.solids.drop(t.key);
    t.state = 'idle';
    this.loaded--;
  }

  prepareShadow(x: number, z: number, radius: number): void {
    for (const t of this.tiles.values()) {
      if (!t.cast) continue;
      t.cast.visible = Math.hypot(Math.max(t.x - x, 0, x - t.x - t.size), Math.max(t.z - z, 0, z - t.z - t.size)) < radius;
    }
  }
}
