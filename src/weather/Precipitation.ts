import { BufferAttribute, GLSL3, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, RawShaderMaterial, Sphere, Vector3, Vector4, type IUniform, type Texture } from 'three';
import { ARENA_GLSL } from '../cevgan/pitch.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import type { Air } from '../sky/Air.ts';

/** Edge of the box around the rider that holds the drops, metres. What falls farther away is haze (sky/Clouds.ts). */
const BOX = 27;
/** Time a drop leaves its trace in the eye, seconds. */
const TRACE = 1 / 48;

const VS = /* glsl */ `
in vec2 position; in vec4 seed;            // across, along | place in the box 0..1, chance
uniform mat4 viewMatrix, projectionMatrix; uniform vec2 uInvRes;
uniform vec3 uShift, uRain, uSnow;         // how far everything has moved, in boxes; way past the rider within one trace: rain, snow
uniform vec4 uFall;                        // share of the drops that fall, height of the melting level relative to the camera, time, -
out vec2 vP; out float vA; flat out float vSnow; flat out vec3 vAt;
const float BOX = ${BOX.toFixed(1)};
void main() {
  gl_Position = vec4(2.0, 2.0, 2.0, 1.0); if (seed.w > uFall.x) return;
  float r = fract(seed.w * 7919.0 + seed.x * 31.0);
  vec3 p = (fract(seed.xyz + uShift) - 0.5) * BOX; vAt = p;
  float snow = step(r, smoothstep(-160.0, 160.0, p.y - uFall.y)); vec3 way = mix(uRain, uSnow, snow);
  if (snow > 0.5) { float t = uFall.z; p += vec3(sin(t * (0.7 + r) + r * 40.0), 0.6 * sin(t * (0.5 + 0.6 * r) + r * 90.0), cos(t * (0.6 + 0.8 * r) + r * 70.0)) * 0.55; }
  vec4 a = projectionMatrix * viewMatrix * vec4(p - 0.5 * way, 1.0), b = projectionMatrix * viewMatrix * vec4(p + 0.5 * way, 1.0);
  const float NEAR = 0.25; if (max(a.w, b.w) < NEAR) return;
  if (a.w < NEAR) a = mix(a, b, (NEAR - a.w) / (b.w - a.w)); else if (b.w < NEAR) b = mix(b, a, (NEAR - b.w) / (a.w - b.w));
  vec2 px = 0.5 / uInvRes, A = a.xy / a.w * px, B = b.xy / b.w * px, d = B - A; float l = length(d); d = l > 0.01 ? d / l : vec2(0.0, 1.0);
  vec4 c = position.y < 0.0 ? a : b;
  // never thinner than about a pixel: what is finer gets fainter instead
  float size = mix(0.0011, 0.0085, snow) * (0.7 + 0.6 * r) * projectionMatrix[1][1] * px.y / c.w, W = max(size, mix(0.62, 0.95, snow));
  c.xy += (vec2(d.y, -d.x) * position.x + d * position.y) * W / px * c.w;
  float far = length(p) / (BOX * 0.5);
  vP = vec2(position.x, position.y); vSnow = snow;
  vA = min(1.0, size / W * mix(1.35, 1.1, snow) + 0.03) * mix(0.42 / (1.0 + l * 0.0035), 0.95 / (1.0 + l * 0.012), snow) * (1.0 - smoothstep(0.65, 1.0, far)) * smoothstep(0.25, 1.4, length(p));
  gl_Position = c;
}`;
const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec2 vP; in float vA; flat in float vSnow; flat in vec3 vAt;
uniform sampler2D uDepth; uniform vec4 uAirHere;
void main() {
  if (gl_FragCoord.z < texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r) discard;      // reversed depth: larger is nearer
  float e = max(1.0 - vP.x * vP.x, 0.0), a = vA * mix(e, e * (1.0 - vP.y * vP.y * vP.y * vP.y), vSnow); if (a < 0.003) discard;
  gAir = uAirHere;
  // a drop shows the sky upside down, a flake is as bright as the light around it
  vec3 all = skyIrradiance(vec3(0.0, 1.0, 0.0)) + sunAt(uCamAlt) * gAir.x * max(uSunDir.y, 0.0);
  if (uArena.w > 0.0 && inBowl(vAt)) { vec3 p = toArena(vAt); for (int i = 0; i < 4; i++) all += LAMPLIGHT * bank(i, p).w; }      // under the floodlights of the stadium
  fragColor = vec4(all / PI * mix(0.85, 0.95, vSnow), a);
}`;

/** Rain and snow around the rider. Drops hang in a box that travels along and wrap around at its sides. */
export class Precipitation {
  readonly mesh: Mesh<InstancedBufferGeometry, RawShaderMaterial>;
  private readonly shift = new Vector3();
  private readonly rain = new Vector3();
  private readonly snow = new Vector3();
  private readonly fall = new Vector4();
  private readonly last = new Vector3(NaN, 0, 0);
  private readonly speed = new Vector3();
  private readonly depth: IUniform<Texture | null> = { value: null };
  private time = 0;

  constructor(shared: Record<string, IUniform>, count: number) {
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 1, -1, 1, 1, -1, 1]), 2));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const seed = new Float32Array(count * 4);
    let s = 7;
    for (let i = 0; i < seed.length; i++) seed[i] = (s = (s * 48271) % 2147483647) / 2147483647;
    g.setAttribute('seed', new InstancedBufferAttribute(seed, 4));
    g.instanceCount = count;
    g.boundingSphere = new Sphere(new Vector3(), BOX); // around the camera, never culled
    const m = new RawShaderMaterial({
      glslVersion: GLSL3, vertexShader: PRECISION + VS, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + ARENA_GLSL + FS, transparent: true, depthWrite: false, depthTest: false,
      uniforms: { ...shared, uDepth: this.depth, uShift: { value: this.shift }, uRain: { value: this.rain }, uSnow: { value: this.snow }, uFall: { value: this.fall } },
    });
    this.mesh = new Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.mesh.renderOrder = 1200;
  }

  /** How much falls where the camera is, mm/h: none above the clouds. */
  static rate(air: Air, y: number): number {
    const a = air.here;
    const k = Math.min(1, Math.max(0, (y - (a.base + a.top) / 2) / Math.max(1, (a.top - a.base) / 2)));
    return a.rain * air.live * (1 - k * k);
  }

  /** roof: 1 where nothing falls because the rider is in a tunnel. */
  update(dt: number, p: Vector3, air: Air, depth: Texture, roof = 0): void {
    this.depth.value = depth;
    const rate = Precipitation.rate(air, p.y) * (1 - roof);
    this.mesh.visible = rate > 0.03;
    if (Number.isNaN(this.last.x) || this.last.distanceTo(p) > 400) this.speed.set(0, 0, 0);
    else if (dt > 0) this.speed.copy(p).sub(this.last).divideScalar(dt);
    if (dt > 0) this.last.copy(p);
    if (!this.mesh.visible) return;
    this.time += dt;
    const { windE, windN, melt } = air.here;
    const warm = p.y < melt;
    // the box moves with whatever falls here; the other kind differs only in the trace it leaves
    this.shift.x = (((this.shift.x + (windE * dt - (dt > 0 ? this.speed.x * dt : 0)) / BOX) % 1) + 1) % 1;
    this.shift.y = (((this.shift.y + ((warm ? -7.5 : -1.3) * dt - (dt > 0 ? this.speed.y * dt : 0)) / BOX) % 1) + 1) % 1;
    this.shift.z = (((this.shift.z + (-windN * dt - (dt > 0 ? this.speed.z * dt : 0)) / BOX) % 1) + 1) % 1;
    this.rain.set(windE - this.speed.x, -7.5 - this.speed.y, -windN - this.speed.z).multiplyScalar(TRACE);
    this.snow.set(windE - this.speed.x, -1.3 - this.speed.y, -windN - this.speed.z).multiplyScalar(TRACE);
    // too little to be called rain or snow (weather/words.ts) means a few single drops
    const share = Math.min(1, (0.12 + 0.36 * Math.sqrt(rate)) * Math.min(1, rate / 0.2));
    this.fall.set(share, melt - p.y, this.time % 3600, 0);
  }
}
