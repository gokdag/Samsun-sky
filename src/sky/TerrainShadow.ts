import { BufferAttribute, DynamicDrawUsage, FloatType, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, LinearFilter, Mesh, NearestFilter, NoBlending, OrthographicCamera, RawShaderMaterial, RedFormat, Scene, Vector2, Vector4, WebGLRenderTarget, type IUniform, type Vector3, type WebGLRenderer } from 'three';
import { Pass, PRECISION } from '../gfx/fullscreen.ts';
import type { TileStore } from '../data/TileStore.ts';
import { HEIGHT_GLSL } from '../world/terrain.glsl.ts';

/**
 * Shadows cast by mountains onto terrain, trees and air.
 *
 * For every ground point we need the highest line of sight towards the sun. That envelope obeys
 *   M[k+1](p) = max( M[k](p), M[k](p + 2^k s d) - 2^k s tan(e) )
 * so ten passes reach a thousand texels. Two nested windows give 20 m detail near the rider and
 * 60 km reach for low sun.
 */
export const SHADOW_GLSL = /* glsl */ `
uniform sampler2D uShadowNear, uShadowFar;
uniform vec4 uShadowWinN, uShadowWinF;     // camera-relative centre xz, 1/extent, metres per texel
uniform vec2 uShadowSoft;
float terrainShadow(vec3 rel, float y) {
  vec2 a = (rel.xz - uShadowWinN.xy) * uShadowWinN.z + 0.5, b = (rel.xz - uShadowWinF.xy) * uShadowWinF.z + 0.5;
  vec2 q = abs(a - 0.5); float edge = 1.0 - smoothstep(0.42, 0.49, max(q.x, q.y));
  float f = 1.0;
  if (edge < 1.0) { vec2 r = abs(b - 0.5); if (max(r.x, r.y) < 0.5) f = smoothstep(-uShadowSoft.y, uShadowSoft.y, y + uShadowSoft.y * 0.6 - texture(uShadowFar, b).r); }
  if (edge > 0.0) f = mix(f, smoothstep(-uShadowSoft.x, uShadowSoft.x, y + uShadowSoft.x * 0.6 - texture(uShadowNear, a).r), edge);
  return f;
}
uniform sampler2D uCloudShadow;
uniform vec4 uCloudWin;                     // camera-relative centre xz at sea level, 1/extent, strength
float cloudShadow(vec3 rel) {
  // slide along the sun ray down to the reference height of the map
  vec2 p = rel.xz - uSunDir.xz / max(uSunDir.y, 0.05) * (rel.y + uCamAlt);
  vec2 u = (p - uCloudWin.xy) * uCloudWin.z + 0.5; vec2 q = abs(u - 0.5);
  float s = texture(uCloudShadow, u).r;
  // beyond the map and above the low clouds the average of the region stands
  return mix(gAir.x, s, uCloudWin.w * (1.0 - smoothstep(0.4, 0.5, max(q.x, q.y))) * (1.0 - gAir.w));
}
`;

const rt = (n: number) => new WebGLRenderTarget(n, n, { type: FloatType, format: RedFormat, minFilter: LinearFilter, magFilter: LinearFilter, depthBuffer: false, generateMipmaps: false });

class Window {
  readonly height: WebGLRenderTarget;
  a: WebGLRenderTarget;
  b: WebGLRenderTarget;
  cx = NaN;
  cz = NaN;
  constructor(readonly size: number, readonly extent: number) {
    this.height = rt(size);
    this.a = rt(size);
    this.b = rt(size);
  }
  get texel(): number {
    return this.extent / this.size;
  }
}

const MAX_TILES = 512;

export class TerrainShadow {
  readonly uniforms: Record<string, IUniform>;
  readonly near: Window;
  readonly far: Window;
  private dirty = true;
  private lastRun = -100;
  private frame = 0;
  private readonly sun = new Vector2();
  private tanE = 0;
  private readonly scene = new Scene();
  private readonly cam = new OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly inst: InstancedBufferAttribute;
  private readonly geo = new InstancedBufferGeometry();
  private readonly mat: RawShaderMaterial;
  private readonly sweep: Pass;

  constructor(private readonly renderer: WebGLRenderer, private readonly store: TileStore, size: number) {
    renderer.extensions.get('OES_texture_float_linear');
    this.near = new Window(size, 20480);
    this.far = new Window(size, 163840);
    this.uniforms = {
      uShadowNear: { value: this.near.a.texture },
      uShadowFar: { value: this.far.a.texture },
      uShadowWinN: { value: new Vector4() },
      uShadowWinF: { value: new Vector4() },
      uShadowSoft: { value: new Vector2(3, 15) },
    };
    this.geo.setAttribute('position', new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0, 1, 1, 0]), 3));
    this.geo.setIndex([0, 1, 2, 2, 1, 3]);
    this.inst = new InstancedBufferAttribute(new Float32Array(MAX_TILES * 4), 4);
    this.inst.setUsage(DynamicDrawUsage);
    this.geo.setAttribute('iTile', this.inst);
    this.mat = new RawShaderMaterial({
      glslVersion: GLSL3,
      depthTest: false,
      depthWrite: false,
      blending: NoBlending,
      side: 2,
      uniforms: { uHeight: { value: store.arrays.height.texture } },
      vertexShader: PRECISION + `in vec3 position; in vec4 iTile; out vec2 vUv; flat out float vL;
void main() { vUv = position.xy; vL = iTile.w; vec2 p = iTile.xy + position.xy * iTile.z; gl_Position = vec4(p * 2.0 - 1.0, 0.5, 1.0); }`,
      fragmentShader: PRECISION + HEIGHT_GLSL + `in vec2 vUv; flat in float vL; out vec4 o; void main() { o = vec4(heightLinear(vUv, vL), 0.0, 0.0, 1.0); }`,
    });
    const m = new Mesh(this.geo, this.mat);
    m.frustumCulled = false;
    this.scene.add(m);
    this.sweep = new Pass(
      /* glsl */ `
uniform sampler2D uSrc, uOuter; uniform vec2 uStep; uniform float uDrop, uUseOuter; uniform vec4 uMap;
void main() {
  float h = texture(uSrc, vUv).r; vec2 q = vUv + uStep; vec2 e = abs(q - 0.5);
  float far = max(e.x, e.y) < 0.5 ? texture(uSrc, q).r : (uUseOuter > 0.5 ? texture(uOuter, q * uMap.xy + uMap.zw).r : -1e4);
  fragColor = vec4(max(h, far - uDrop), 0.0, 0.0, 1.0);
}`,
      { uSrc: { value: null }, uOuter: { value: null }, uStep: { value: new Vector2() }, uDrop: { value: 0 }, uUseOuter: { value: 0 }, uMap: { value: new Vector4() } },
    );
    void NearestFilter;
  }

  invalidate(): void {
    this.dirty = true;
  }

  private rasterise(w: Window, minLevel: number, maxLevel: number): void {
    const a = this.inst.array as Float32Array;
    const x0 = w.cx - w.extent / 2;
    const z0 = w.cz - w.extent / 2;
    let n = 0;
    const list = [...this.store.tiles.values()].filter((t) => t.state === 'ready' && t.layer.height >= 0 && t.level >= minLevel && t.level <= maxLevel && t.x < x0 + w.extent && t.z < z0 + w.extent && t.x + t.size > x0 && t.z + t.size > z0).sort((p, q) => p.level - q.level);
    for (const t of list) {
      if (n >= MAX_TILES) break;
      a.set([(t.x - x0) / w.extent, (t.z - z0) / w.extent, t.size / w.extent, t.layer.height], n * 4);
      n++;
    }
    this.inst.needsUpdate = true;
    this.geo.instanceCount = n;
    const auto = this.renderer.autoClear;
    this.renderer.autoClear = false;
    this.renderer.setRenderTarget(w.height);
    this.renderer.clearColor();
    this.renderer.render(this.scene, this.cam);
    this.renderer.autoClear = auto;
  }

  private trace(w: Window, outer: Window | null): void {
    const u = this.sweep.uniforms;
    let src = w.height;
    const passes = Math.round(Math.log2(w.size));
    if (outer) {
      u.uOuter.value = outer.a.texture;
      const s = w.extent / outer.extent;
      (u.uMap.value as Vector4).set(s, s, (w.cx - w.extent / 2 - (outer.cx - outer.extent / 2)) / outer.extent, (w.cz - w.extent / 2 - (outer.cz - outer.extent / 2)) / outer.extent);
    }
    // Unused samplers still count as bound: never leave one pointing at a ping-pong target.
    if (!outer) u.uOuter.value = w.height.texture;
    u.uUseOuter.value = outer ? 1 : 0;
    for (let k = 0; k < passes; k++) {
      const d = 2 ** k * w.texel;
      (u.uStep.value as Vector2).set((this.sun.x * d) / w.extent, (this.sun.y * d) / w.extent);
      u.uDrop.value = d * this.tanE;
      u.uSrc.value = src.texture;
      this.sweep.render(this.renderer, w.b);
      [w.a, w.b] = [w.b, w.a];
      src = w.a;
    }
  }

  update(cam: { x: number; y: number; z: number }, sunDir: Vector3, force = false): void {
    this.frame++;
    const flat = Math.hypot(sunDir.x, sunDir.z) || 1;
    const tan = Math.max(sunDir.y, 0.004) / flat;
    const sx = sunDir.x / flat;
    const sz = sunDir.z / flat;
    const moved = (w: Window, f: number) => !(Math.abs(cam.x - w.cx) < w.extent * f && Math.abs(cam.z - w.cz) < w.extent * f);
    const turned = Math.abs(tan - this.tanE) > 0.0006 + tan * 0.004 || Math.abs(sx - this.sun.x) + Math.abs(sz - this.sun.y) > 0.004;
    const due = force || turned || moved(this.near, 0.1) || moved(this.far, 0.1) || (this.dirty && this.frame - this.lastRun > 20);
    if (due) {
      this.lastRun = this.frame;
      this.dirty = false;
      this.sun.set(sx, sz);
      this.tanE = tan;
      const snap = (w: Window) => {
        const g = w.texel * 8;
        w.cx = Math.round(cam.x / g) * g;
        w.cz = Math.round(cam.z / g) * g;
      };
      snap(this.near);
      snap(this.far);
      this.rasterise(this.far, 0, 6);
      this.trace(this.far, null);
      this.rasterise(this.near, 2, 7);
      this.trace(this.near, this.far);
    }
    const u = this.uniforms;
    u.uShadowNear.value = this.near.a.texture;
    u.uShadowFar.value = this.far.a.texture;
    (u.uShadowWinN.value as Vector4).set(this.near.cx - cam.x, this.near.cz - cam.z, 1 / this.near.extent, this.near.texel);
    (u.uShadowWinF.value as Vector4).set(this.far.cx - cam.x, this.far.cz - cam.z, 1 / this.far.extent, this.far.texel);
    (u.uShadowSoft.value as Vector2).set(1.2 + this.near.texel * 0.5 * this.tanE, 3 + this.far.texel * 0.6 * this.tanE);
  }
}
