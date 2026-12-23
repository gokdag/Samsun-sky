import { BufferAttribute, BufferGeometry, DoubleSide, FrontSide, GLSL3, Group, Mesh, RawShaderMaterial, Sphere, Vector3, type Frustum, type IUniform, type Matrix4 } from 'three';
import { ROOT_SIZE, ROOT_X, ROOT_Z } from '../core/geo.ts';
import type { BuildingResult } from '../data/building.worker.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { AIR_GLSL, SNOW_GLSL } from '../sky/air.glsl.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';

const VS = /* glsl */ `
in vec3 position; in vec4 normal; in vec2 uv; in vec4 color;
uniform mat4 viewMatrix, projectionMatrix; uniform vec3 uTile, uCam; uniform float uCurv;
out vec3 vRel, vPos; flat out vec3 vN; out vec2 vUv; flat out vec4 vCol; flat out float vKind; out vec4 vAir; out vec2 vGround;
void main() {
  vec3 p = vec3(position.x + uTile.x, position.y - uCam.y, position.z + uTile.z); p.y -= dot(p.xz, p.xz) * uCurv;
  vRel = p; vPos = position; vN = normal.xyz / 127.0; vKind = normal.w; vUv = vec2(uv.x / 20.0, (uv.y - 1000.0) / 20.0); vCol = color / 255.0;
  vAir = airAt(p, position.y); vGround = vec2(air(p.xz, 2.0).w, air(p.xz, 3.0).w);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;

const CAST_VS = /* glsl */ `
in vec3 position; uniform mat4 uShadowVP; uniform vec3 uTile, uCam; uniform float uCurv;
void main() { vec3 p = vec3(position.x + uTile.x, position.y - uCam.y, position.z + uTile.z); p.y -= dot(p.xz, p.xz) * uCurv; gl_Position = uShadowVP * vec4(p, 1.0); }`;

const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vPos; flat in vec3 vN; in vec2 vUv; flat in vec4 vCol; flat in float vKind; in vec4 vAir; in vec2 vGround;
uniform sampler2D uNoise; uniform float uNight;
float hash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
vec3 satColor(vec3 b) { return max(vec3(dot(b, vec3(0.8883, 0.3373, -0.2256)), dot(b, vec3(-0.0420, 0.8010, 0.2410)), dot(b, vec3(-0.0055, -0.4084, 1.4138))), vec3(0.0015)); }
vec3 plaster(float s) {
  float k = floor(s * 9.99);
  return k < 2.0 ? vec3(0.66, 0.64, 0.60) : k < 4.0 ? vec3(0.62, 0.54, 0.40) : k < 5.0 ? vec3(0.62, 0.45, 0.30) : k < 6.0 ? vec3(0.55, 0.55, 0.54) : k < 7.0 ? vec3(0.60, 0.40, 0.31) : k < 8.0 ? vec3(0.48, 0.56, 0.47) : k < 9.0 ? vec3(0.47, 0.40, 0.33) : vec3(0.45, 0.52, 0.58);
}
// Lit rooms, at about 1/250 of the luminance of a sunlit wall: invisible by day, bright only to eyes used to the dusk.
// Single windows near by, groups of rooms farther off, their mean beyond that, so that nothing sparkles in motion.
vec3 rooms(vec2 id, float seed, float fade, float w) {
  float a = hash(id * 1.7 + seed * 37.0), b = hash(floor(id / 3.0) * 1.3 + seed * 5.0);
  vec3 one = mix(vec3(1.0, 0.58, 0.25), vec3(0.8, 0.86, 1.0), step(0.86, a)) * (0.5 + 0.8 * fract(a * 23.0)) * step(0.55, a);
  vec3 many = vec3(0.96, 0.64, 0.38) * 0.4 * mix(1.0, 0.1 + 1.8 * b * b * 1.5, 1.0 - smoothstep(0.7, 2.2, w));
  return mix(many, one, fade) * (0.35 + 1.3 * fract(seed * 7.3)) * 0.012;
}
void main() {
  gAir = vAir;
  vec3 n = normalize(vN), V = normalize(-vRel); float dist = length(vRel), alt = vPos.y;
  float seed = vCol.a; vec3 sat = satColor(vCol.rgb * vCol.rgb * 0.5), alb; float glass = 0.0, ao = 1.0, tilt = 0.0; vec3 lit = vec3(0.0);
  float dirt = texture(uNoise, vPos.xz / 23.0 + vPos.y / 31.0).r;
  if (vKind < -0.5) {
    // towers: glazed curtain wall with floor bands
    vec2 c = vec2(vUv.x / 1.5, vUv.y / 3.5), g = fract(c), id = floor(c), w = fwidth(c), e = max(w, vec2(0.01)); float fade = 1.0 - smoothstep(0.25, 0.7, max(w.x, w.y));
    float band = smoothstep(0.26 + e.y, 0.26 - e.y, g.y), mul = smoothstep(0.05 + e.x, 0.05 - e.x, min(g.x, 1.0 - g.x));
    float solid = mix(0.34, max(band, mul * 0.8), fade);
    alb = mix(vec3(0.055, 0.085, 0.105), vec3(0.56, 0.57, 0.57), solid) * (0.85 + 0.2 * dirt); glass = (1.0 - solid) * 0.95; ao = mix(0.7, 1.0, clamp(vUv.y / 8.0, 0.0, 1.0));
    lit = rooms(floor(id * vec2(0.5, 1.0)), seed, fade, max(w.x, w.y)) * glass;
    tilt = (hash(id * 0.73 + seed * 11.0) - 0.5) * fade;
  } else if (vKind < 0.5) {
    alb = plaster(seed) * (0.62 + 0.36 * dirt) * (0.86 + 0.14 * smoothstep(-2.0, 9.0, vUv.y));
    float v = vUv.y; vec2 c = vec2(vUv.x / 3.15 + seed * 3.0, v / 3.0), g = fract(c), id = floor(c);
    vec2 w = fwidth(c); float fade = 1.0 - smoothstep(0.22, 0.6, max(w.x, w.y));
    float style = fract(seed * 17.3), hw = mix(0.2, 0.31, style), lo = 0.3, hi = 0.8;
    if (id.y < 0.5 && fract(seed * 5.7) > 0.6) { hw = 0.44; lo = 0.05; hi = 0.86; }                     // shop fronts
    vec2 e = max(w, vec2(0.012));
    float win = smoothstep(0.5 - hw - e.x, 0.5 - hw + e.x, g.x) * smoothstep(0.5 + hw + e.x, 0.5 + hw - e.x, g.x) * smoothstep(lo - e.y, lo + e.y, g.y) * smoothstep(hi + e.y, hi - e.y, g.y) * step(0.0, v);
    float frame = win * (1.0 - smoothstep(0.0, 0.035 + e.x, min(abs(g.x - 0.5), abs(abs(g.x - 0.5) - hw))));
    float slab = (1.0 - smoothstep(0.02, 0.06 + e.y, abs(g.y - 0.02))) * step(0.5, id.y);
    bool balcony = fract(id.x * 0.5) < 0.3 && style > 0.45 && id.y > 0.5;
    if (balcony) { float rail = smoothstep(0.36 + e.y, 0.34 - e.y, g.y); alb = mix(alb, alb * 0.55, (1.0 - rail) * fade * 0.8); alb = mix(alb, vec3(0.62), rail * fade * 0.5); }
    alb = mix(alb, alb * 0.8, slab * fade * 0.7);
    float mean = 2.0 * hw * (hi - lo);
    glass = mix(mean * 0.85 * step(0.0, v), win * (1.0 - frame), fade);
    alb = mix(alb, mix(vec3(0.05, 0.06, 0.07), vec3(0.3, 0.27, 0.22), step(0.6, hash(id + seed * 91.0)) * 0.5), glass * 0.9);
    alb = mix(alb, vec3(0.7), frame * fade * 0.8);
    ao = mix(0.62, 1.0, clamp(v / 5.0, 0.0, 1.0)); alb *= mix(0.7, 1.0, smoothstep(-0.5, 0.8, v));
    lit = rooms(id, seed, fade, max(w.x, w.y)) * glass;
    tilt = (hash(id * 0.73 + seed * 11.0) - 0.5) * fade;
  } else if (vKind < 1.5) {
    alb = mix(vec3(0.23, 0.22, 0.205), sat, 0.55) * (0.72 + 0.5 * dirt);
  } else if (vKind < 2.5) {
    vec3 clay = mix(vec3(0.33, 0.115, 0.062), vec3(0.26, 0.125, 0.085), seed);
    alb = mix(clay, sat * 1.25, 0.35) * (0.72 + 0.5 * dirt);
    float r = vUv.x / 0.32, q = vUv.y / 0.38, fr = 1.0 - smoothstep(0.25, 0.7, fwidth(r)); alb *= 1.0 + fr * (0.28 * sin(r * 6.2832) - 0.06 + 0.14 * step(0.8, fract(q)) * -1.0);
  } else if (vKind < 3.5) alb = vCol.rgb * vCol.rgb * 0.85 * (0.85 + 0.25 * dirt);
  else { alb = seed > 0.99 ? vCol.rgb * vCol.rgb : mix(vec3(0.42, 0.43, 0.44), sat * 1.2, 0.5); float r = vUv.x / 1.1, fr = 1.0 - smoothstep(0.25, 0.7, fwidth(r)); alb *= (0.8 + 0.35 * dirt) * (1.0 + fr * 0.1 * sin(r * 6.2832)); }
  if (n.y > 0.4) {
    alb *= mix(1.0, 0.68, vGround.x);
    if (vGround.y < 8.0) alb = mix(alb, SNOW, snowAt(alt, vGround.y, dirt - 0.5) * smoothstep(0.4, 0.75, n.y) * 0.92);
  }
  float sh = terrainShadow(vRel, alt) * cloudShadow(vRel) * objectShadow(vRel, n);
  vec3 sun = sunAt(alt), E = sun * sh; float nl = max(dot(n, uSunDir), 0.0); sun *= gAir.x;
  vec3 up = skyIrradiance(vec3(0.0, 1.0, 0.0)), bounce = vec3(0.12, 0.115, 0.09) * (sun * max(uSunDir.y, 0.0) * 0.6 + up) * (0.5 - 0.5 * n.y);
  vec3 c = alb / PI * (E * nl + skyIrradiance(n) * ao + bounce * ao);
  if (glass > 0.01) {
    // No façade is one perfect mirror. Every pane leans a little, so the mirrored horizon breaks up instead of cutting a tower in two.
    vec3 r = reflect(-V, n); float f = 0.05 + 0.95 * pow(1.0 - max(dot(n, V), 0.0), 5.0), low = 1.0 - abs(r.y);
    vec3 sky = skyRadiance(normalize(vec3(r.x, abs(r.y) + 0.002, r.z))), land = vec3(0.12, 0.115, 0.09) / PI * (sun * max(uSunDir.y, 0.0) * 0.6 + up);
    vec3 env = mix(mix(land, sky, 0.5 * low * low * low * low * low * low), sky, smoothstep(-0.07, 0.07, r.y + tilt * 0.09));
    c += (env * f * 1.6 + E * pow(max(dot(r, uSunDir), 0.0), 900.0) * 14.0) * glass;
  }
  c += lit * uNight;
  fragColor = vec4(applyAir(c, vRel, alt), 1.0);
}`;

interface Tile {
  key: string;
  x: number;
  z: number;
  size: number;
  mesh: Mesh<BufferGeometry, RawShaderMaterial> | null;
  cast: Mesh<BufferGeometry, RawShaderMaterial> | null;
  steps: number[];
  boxes: Float32Array | null;
  min: number;
  max: number;
  state: 'idle' | 'loading' | 'ready' | 'failed';
  used: number;
}

/** Extruded footprints streamed in 2.56 km tiles, largest buildings first so that distance can thin them. */
export class Buildings {
  readonly group = new Group();
  readonly uniforms: Record<string, IUniform>;
  triangles = 0;
  loaded = 0;
  private readonly tiles = new Map<string, Tile>();
  private readonly workers: Worker[] = [];
  private readonly load: number[] = [];
  private readonly wait = new Map<number, { t: Tile; w: number }>();
  private readonly queue: BuildingResult[] = [];
  private readonly material: RawShaderMaterial;
  private readonly caster: RawShaderMaterial;
  readonly shadowGroup = new Group();
  private readonly sphere = new Sphere();
  private readonly cam = new Vector3();
  private id = 1;
  private frame = 0;
  private level = 8;

  constructor(private readonly base: string, shared: Record<string, IUniform>, private readonly range: number, shadowVP: Matrix4) {
    this.uniforms = { ...shared, uTile: { value: new Vector3() } };
    this.material = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: this.uniforms, vertexShader: PRECISION + AIR_GLSL + VS, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + SNOW_GLSL + FS, side: FrontSide });
    this.caster = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { uTile: this.uniforms.uTile, uCam: shared.uCam, uCurv: shared.uCurv, uShadowVP: { value: shadowVP } }, vertexShader: PRECISION + CAST_VS, fragmentShader: PRECISION + 'layout(location = 0) out vec4 o; void main() { o = vec4(1.0); }', side: DoubleSide, colorWrite: false });
  }

  async init(): Promise<void> {
    const res = await fetch(`${this.base}b/index.json`);
    if (!res.ok) return;
    const j = (await res.json()) as { level: number; tiles: Record<string, number> };
    this.level = j.level;
    const size = ROOT_SIZE / 2 ** j.level;
    for (const key of Object.keys(j.tiles)) {
      const [ix, iy] = key.split('_').map(Number);
      this.tiles.set(key, { key, x: ROOT_X + ix * size, z: ROOT_Z + iy * size, size, mesh: null, cast: null, steps: [], boxes: null, min: 0, max: 0, state: 'idle', used: 0 });
    }
    for (let i = 0; i < 2; i++) {
      const w = new Worker(new URL('../data/building.worker.ts', import.meta.url), { type: 'module' });
      w.onmessage = (e: MessageEvent<BuildingResult>) => this.queue.push(e.data);
      this.workers.push(w);
      this.load.push(0);
    }
  }

  get idle(): boolean {
    return this.wait.size === 0 && this.queue.length === 0;
  }

  /** Oriented boxes of the building tile that contains a world position, for collision. */
  boxesAt(x: number, z: number): { boxes: Float32Array; x: number; z: number } | null {
    const s = ROOT_SIZE / 2 ** this.level;
    const t = this.tiles.get(`${Math.floor((x - ROOT_X) / s)}_${Math.floor((z - ROOT_Z) / s)}`);
    return t?.boxes ? { boxes: t.boxes, x: t.x, z: t.z } : null;
  }

  update(cam: Vector3, frustum: Frustum): void {
    this.cam.copy(cam);
    this.frame++;
    while (this.queue.length) {
      const r = this.queue.shift()!;
      const p = this.wait.get(r.id);
      if (!p) continue;
      this.wait.delete(r.id);
      this.load[p.w]--;
      if (!r.ok) {
        p.t.state = 'failed';
        console.error(`buildings ${p.t.key}: ${r.error}`);
        continue;
      }
      this.build(p.t, r);
      break; // at most one upload per frame
    }
    const want: { t: Tile; d: number }[] = [];
    this.triangles = 0;
    for (const t of this.tiles.values()) {
      const d = Math.hypot(Math.max(t.x - cam.x, 0, cam.x - t.x - t.size), Math.max(t.z - cam.z, 0, cam.z - t.z - t.size));
      if (d > this.range * 1.15) {
        if (t.mesh && d > this.range * 1.5) this.drop(t);
        else if (t.mesh) t.mesh.visible = false;
        continue;
      }
      if (t.state === 'idle') want.push({ t, d });
      if (!t.mesh) continue;
      this.sphere.center.set(t.x + t.size / 2 - cam.x, (t.min + t.max) / 2 - cam.y, t.z + t.size / 2 - cam.z);
      this.sphere.radius = Math.hypot(t.size * 0.72, (t.max - t.min) / 2 + 20);
      const on = d < this.range && frustum.intersectsSphere(this.sphere);
      t.mesh.visible = on;
      if (!on) continue;
      const k = Math.max(1, Math.ceil(8 * (1 - Math.max(0, d / this.range - 0.25) * 0.9)));
      const n = t.steps[k - 1];
      t.mesh.geometry.setDrawRange(0, n);
      t.mesh.renderOrder = 0.5 + d / 20000;
      this.triangles += n / 3;
    }
    want.sort((a, b) => a.d - b.d);
    for (const { t } of want) {
      const w = this.load[0] <= this.load[1] ? 0 : 1;
      if (this.load[w] >= 2) break;
      this.load[w]++;
      t.state = 'loading';
      const id = this.id++;
      this.wait.set(id, { t, w });
      this.workers[w].postMessage({ id, url: new URL(`${this.base}b/${t.key}.bin`, location.href).href });
    }
  }

  private build(t: Tile, r: BuildingResult): void {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(r.position!, 3));
    g.setAttribute('normal', new BufferAttribute(r.normal!, 4));
    g.setAttribute('uv', new BufferAttribute(r.uv!, 2));
    g.setAttribute('color', new BufferAttribute(r.color!, 4));
    g.setIndex(new BufferAttribute(r.index!, 1));
    g.boundingSphere = new Sphere(new Vector3(), 1e9);
    const mesh = new Mesh(g, this.material);
    mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false;
    mesh.onBeforeRender = (_r, _s, _c, _g, m) => {
      (this.uniforms.uTile.value as Vector3).set(t.x - this.cam.x, 0, t.z - this.cam.z);
      (m as RawShaderMaterial).uniformsNeedUpdate = true;
    };
    const cast = new Mesh(g, this.caster);
    cast.frustumCulled = false;
    cast.matrixAutoUpdate = false;
    cast.onBeforeRender = mesh.onBeforeRender;
    this.shadowGroup.add(cast);
    Object.assign(t, { mesh, cast, steps: r.steps!, boxes: r.boxes!, min: r.min!, max: r.max!, state: 'ready' });
    this.group.add(mesh);
    this.loaded++;
  }

  private drop(t: Tile): void {
    this.group.remove(t.mesh!);
    this.shadowGroup.remove(t.cast!);
    t.cast = null;
    t.mesh!.geometry.dispose();
    t.mesh = null;
    t.boxes = null;
    t.state = 'idle';
    this.loaded--;
  }

  prepareShadow(x: number, z: number, radius: number): void {
    for (const t of this.tiles.values()) {
      if (!t.cast) continue;
      const d = Math.hypot(Math.max(t.x - x, 0, x - t.x - t.size), Math.max(t.z - z, 0, z - t.z - t.size));
      t.cast.visible = d < radius;
    }
  }
}
