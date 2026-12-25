import { DepthTexture, FloatType, GreaterEqualCompare, LessEqualCompare, LinearFilter, Matrix4, NearestFilter, OrthographicCamera, RedFormat, Scene, UnsignedByteType, Vector3, Vector4, WebGLRenderTarget, type IUniform, type Object3D, type WebGLRenderer } from 'three';

/** Shadows of trees and buildings: two sun-aligned depth maps in one atlas. Mountains are handled by TerrainShadow. */
export const OBJECT_SHADOW_GLSL = /* glsl */ `
uniform sampler2DShadow uObjShadow;
uniform mat4 uObjMat[2];
uniform vec4 uObjInfo;      // metres per texel (near, far), 1 / map size, strength
float objTap(int i, vec3 q) {
  vec2 lo = vec2(float(i) * 0.5, 0.0) + vec2(0.75, 1.5) * uObjInfo.z, hi = vec2(float(i) * 0.5 + 0.5, 1.0) - vec2(0.75, 1.5) * uObjInfo.z;
  float s = 0.0; vec2 t = vec2(0.5, 1.0) * uObjInfo.z;
  for (int y = -1; y <= 1; y++) for (int x = -1; x <= 1; x++) s += texture(uObjShadow, vec3(clamp(q.xy + vec2(x, y) * t * 1.1, lo, hi), q.z));
  return s / 9.0;
}
// returns light 0..1; w = how much of the answer the maps cover here
float objectShadowW(vec3 rel, vec3 n, out float w) {
  vec3 a = (uObjMat[0] * vec4(rel + (n * 1.6 + uSunDir * 0.8) * uObjInfo.x, 1.0)).xyz;
  vec3 b = (uObjMat[1] * vec4(rel + (n * 1.6 + uSunDir * 0.8) * uObjInfo.y, 1.0)).xyz;
  // Under a low sun the square reaches far behind the casters it was drawn for, so the depth range limits it too.
  vec3 ea = abs(vec3(a.x * 4.0 - 1.0, a.yz * 2.0 - 1.0)), eb = abs(vec3(b.x * 4.0 - 3.0, b.yz * 2.0 - 1.0));
  float wa = 1.0 - smoothstep(0.86, 0.97, max(ea.x, max(ea.y, ea.z))), wb = 1.0 - smoothstep(0.86, 0.97, max(eb.x, max(eb.y, eb.z)));
  float s = 1.0; w = max(wa, wb);
  if (wb > 0.0 && wa < 1.0) s = objTap(1, b);
  if (wa > 0.0) s = mix(s, objTap(0, a), wa);
  return mix(1.0, s, uObjInfo.w);
}
float objectShadow(vec3 rel, vec3 n) { float w; float s = objectShadowW(rel, n, w); return mix(1.0, s, w); }
`;

interface Cascade {
  extent: number;
  /** light-space centre in world metres (doubles) */
  cx: number;
  cy: number;
  cz: number;
  stamp: number;
}

export class ObjectShadow {
  readonly uniforms: Record<string, IUniform>;
  readonly scene = new Scene();
  /** Uniforms for caster materials. */
  readonly vp = new Matrix4();
  readonly focus = new Vector4();
  enabled = true;
  private readonly target: WebGLRenderTarget;
  private readonly cascades: Cascade[] = [
    { extent: 150, cx: 0, cy: 0, cz: 0, stamp: -99 },
    { extent: 950, cx: 0, cy: 0, cz: 0, stamp: -99 },
  ];
  private readonly X = new Vector3();
  private readonly Y = new Vector3();
  private readonly L = new Vector3();
  private readonly cam = new OrthographicCamera();
  private frame = 0;

  constructor(private readonly renderer: WebGLRenderer, private readonly size: number, private readonly reversed: boolean) {
    const depth = new DepthTexture(size * 2, size, FloatType);
    depth.compareFunction = reversed ? GreaterEqualCompare : LessEqualCompare;
    depth.minFilter = depth.magFilter = LinearFilter;
    this.target = new WebGLRenderTarget(size * 2, size, { format: RedFormat, type: UnsignedByteType, minFilter: NearestFilter, magFilter: NearestFilter, depthTexture: depth, generateMipmaps: false });
    // Must exist before the first picture: a start at dawn or dusk draws no shadows yet, but the shaders refer to the map.
    renderer.initRenderTarget(this.target);
    this.uniforms = {
      uObjShadow: { value: depth },
      uObjMat: { value: [new Matrix4(), new Matrix4()] },
      uObjInfo: { value: new Vector4(1, 1, 1 / size, 1) },
    };
  }

  add(o: Object3D): void {
    this.scene.add(o);
  }

  /** Draw something once into a corner, so that its first real use does not hold up a picture. */
  touch(o: Object3D): void {
    const r = this.renderer;
    const auto = r.autoClear;
    r.autoClear = false;
    this.target.viewport.set(0, 0, 1, 1);
    this.target.scissor.set(0, 0, 1, 1);
    this.target.scissorTest = true;
    r.setRenderTarget(this.target);
    r.render(o, this.cam);
    r.setRenderTarget(null);
    r.autoClear = auto;
    for (const c of this.cascades) c.stamp = -99;
  }

  /** World -> clip for one cascade, expressed for camera-relative positions. */
  private matrix(c: Cascade, cam: Vector3, out: Matrix4, atlas: number): void {
    const { X, Y, L } = this;
    const e = c.extent;
    const range = e + 400;
    const ox = cam.x * X.x + cam.y * X.y + cam.z * X.z - c.cx;
    const oy = cam.x * Y.x + cam.y * Y.y + cam.z * Y.z - c.cy;
    const oz = cam.x * L.x + cam.y * L.y + cam.z * L.z - c.cz;
    const kz = this.reversed ? 0.5 / range : -1 / range;
    const bz = this.reversed ? 0.5 : 0;
    if (atlas < 0) out.set(X.x / e, X.y / e, X.z / e, ox / e, Y.x / e, Y.y / e, Y.z / e, oy / e, L.x * kz, L.y * kz, L.z * kz, oz * kz + bz, 0, 0, 0, 1);
    else {
      const u = 0.25 / e;
      const v = 0.5 / e;
      const zk = this.reversed ? kz : kz * 0.5;
      const zb = this.reversed ? bz : 0.5;
      out.set(X.x * u, X.y * u, X.z * u, ox * u + 0.25 + atlas * 0.5, Y.x * v, Y.y * v, Y.z * v, oy * v + 0.5, L.x * zk, L.y * zk, L.z * zk, oz * zk + zb, 0, 0, 0, 1);
    }
  }

  /** draw(cascade) must make the right casters visible. */
  update(cam: Vector3, forward: Vector3, ground: number, sun: Vector3, prepare: (x: number, z: number, radius: number) => void, force = false): void {
    this.frame++;
    const on = this.enabled && sun.y > 0.02;
    (this.uniforms.uObjInfo.value as Vector4).w = on ? 1 : 0;
    if (!on) return;
    const turned = this.L.distanceToSquared(sun) > 1e-9;
    if (turned) {
      this.L.copy(sun);
      this.X.set(0, 1, 0).cross(this.L).normalize();
      this.Y.copy(this.L).cross(this.X);
    }
    const agl = Math.max(0, cam.y - ground);
    const f = Math.hypot(forward.x, forward.z) || 1;
    const scale = agl < 130 ? 1 : agl < 320 ? 2 : 4;
    const r = this.renderer;
    const auto = r.autoClear;
    const step = [1, 3];
    for (let i = 0; i < 2; i++) {
      const c = this.cascades[i];
      const extent = (i ? 950 : 150) * (i ? Math.min(2, scale) : scale);
      if (!force && !turned && extent === c.extent && this.frame - c.stamp < step[i]) continue;
      c.extent = extent;
      c.stamp = this.frame;
      const texel = (2 * extent) / this.size;
      const x = cam.x + (forward.x / f) * extent * 0.62;
      const z = cam.z + (forward.z / f) * extent * 0.62;
      const snap = (v: number) => Math.round(v / texel) * texel;
      c.cx = snap(x * this.X.x + ground * this.X.y + z * this.X.z);
      c.cy = snap(x * this.Y.x + ground * this.Y.y + z * this.Y.z);
      c.cz = x * this.L.x + ground * this.L.y + z * this.L.z;
      this.matrix(c, cam, this.vp, -1);
      this.focus.set(x - cam.x, z - cam.z, extent * 1.5, texel);
      prepare(x, z, extent * 1.45);
      r.autoClear = false;
      this.target.viewport.set(i * this.size, 0, this.size, this.size);
      this.target.scissor.set(i * this.size, 0, this.size, this.size);
      this.target.scissorTest = true;
      r.setRenderTarget(this.target);
      r.clear(true, true, false);
      r.render(this.scene, this.cam);
    }
    r.autoClear = auto;
    const m = this.uniforms.uObjMat.value as Matrix4[];
    const info = this.uniforms.uObjInfo.value as Vector4;
    this.cascades.forEach((c, i) => this.matrix(c, cam, m[i], i));
    info.set((2 * this.cascades[0].extent) / this.size, (2 * this.cascades[1].extent) / this.size, 1 / this.size, 1);
  }
}
