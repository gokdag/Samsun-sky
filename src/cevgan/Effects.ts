import { BufferAttribute, BufferGeometry, CustomBlending, DoubleSide, DynamicDrawUsage, GLSL3, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, OneMinusSrcAlphaFactor, RawShaderMaterial, Vector3, ZeroFactor, type IUniform } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { COLOURS, type Stage } from './Athletes.ts';
import { CROWD_LIGHT } from './crowd.glsl.ts';
import { TAIL, type Game, type Happening } from './Game.ts';
import { ARENA_GLSL } from './pitch.ts';
import type { Vec } from './rules.ts';

/** What flies about: the wake of brooms and ball, sparks and splinters of a strike, grass, and paper after a goal. */
const TRAIL = 30;
const BITS = 2400;

const HEAD = /* glsl */ `uniform mat4 modelMatrix, viewMatrix, projectionMatrix;\n`;
const TRAIL_VS = /* glsl */ `
in vec3 position, aWay; in vec4 aLook;      // side -1..1, age 0..1, strength, 0 broom, 1 ball
${HEAD}
out vec3 vRel, vE; out vec4 vLook;
void main() {
  vec4 q = modelMatrix * vec4(position, 1.0); vec3 T = mat3(modelMatrix) * aWay, S = normalize(cross(T, q.xyz) + vec3(1e-6)); float ball = aLook.w, w = mix(0.05 + 0.42 * aLook.y, 0.15 * (1.0 - 0.75 * aLook.y), ball);
  // the wake of a broom curls a little
  q.xyz += S * aLook.x * w; vRel = q.xyz; vLook = aLook; vE = daylightOn(vRel, vec3(0.0, 1.0, 0.0), 0.8, 1.0); gl_Position = projectionMatrix * viewMatrix * q;
}`;
const TRAIL_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec3 vRel, vE; in vec4 vLook; uniform float uEye; uniform sampler2D uNoise;
void main() {
  gAir = uAirHere; float x = abs(vLook.x), a = vLook.y, k = vLook.z, near = smoothstep(0.4, 1.6, length(vRel));
  if (vLook.w > 0.5) { float core = exp(-x * x * 7.0) * (1.0 - a) * (1.0 - a) * k; fragColor = vec4(mix(vec3(1.0, 0.36, 0.06), vec3(1.0, 0.72, 0.30), (1.0 - a) * (1.0 - x)) * core * uEye * near, 0.0); return; }
  float s = (0.55 + 0.75 * texture(uNoise, vec2(a * 1.3 - uTime * 0.35, vLook.x * 0.22 + k)).g) * (1.0 - x * x) * smoothstep(0.0, 0.10, a) * (1.0 - a) * k * 0.20 * near; fragColor = vec4(applyAir(vE / PI * 0.95, vRel, uCamAlt + vRel.y) * s, s);
}`;

const BIT_VS = /* glsl */ `
in vec2 position; in vec4 iFrom, iGo, iWhat;        // place and birth; speed and life; kind, size, own number, team
${HEAD}
uniform float uClock;
out vec2 vUv; out vec4 vTint; out vec3 vRel; flat out int vKind;
float hash(float n) { return fract(sin(n) * 43758.5453); }
void main() {
  float t = uClock - iFrom.w, life = iGo.w; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); if (t < 0.0 || t > life) return;
  int kind = int(iWhat.x + 0.5); float size = iWhat.y, id = iWhat.z * 917.0, u = t / life; vec3 p = iFrom.xyz, v = iGo.xyz, vel; vKind = kind; vUv = position; vec3 X, Y;
  if (kind == 0) { float d = 3.2, e = (1.0 - exp(-d * t)) / d; p += v * e; p.y -= 3.0 * t * t; vel = v * exp(-d * t) - vec3(0.0, 6.0 * t, 0.0); }             // spark
  else if (kind == 1) { float d = 2.4, e = (1.0 - exp(-d * t)) / d; p += v * e; p.y -= 2.2 * (t - e) * 1.2; vel = v; }                                      // splinter of reed
  else if (kind == 2) {                                                                                                                                 // paper
    float d = 1.7, e = (1.0 - exp(-d * t)) / d, a = id * 6.28; p += v * e; p.y -= (0.9 + 0.7 * hash(id)) * (t - e); p.xz += vec2(sin(t * (1.6 + hash(id + 1.0)) + a), cos(t * (1.3 + hash(id + 2.0)) + a)) * 0.45 * min(t, 1.0); if (p.y < 0.03) p.y = 0.03; vel = v;
  } else if (kind == 3) { p += v * t; vel = v; size *= 0.25 + 1.0 * sqrt(u); }                                                                             // puff
  else if (kind == 5) { vel = v; size *= 0.15 + 1.0 * (1.0 - exp(-u * 4.0)); }                                                                              // ring of a hard strike
  else { float d = 1.0; p += v * t; p.y -= 4.9 * t * t; if (p.y < 0.02) return; vel = v; }                                                                  // blade of grass
  vec4 q = modelMatrix * vec4(p, 1.0); vRel = q.xyz; vec3 V = normalize(-q.xyz);
  if (kind == 0) { vec3 T = mat3(modelMatrix) * vel; float l = length(T); T /= max(l, 1e-4); vec3 S = normalize(cross(T, V) + 1e-6); q.xyz += S * position.x * max(size, length(q.xyz) * 0.0011) + T * position.y * (size + 0.016 * l); vTint = vec4(mix(vec3(1.0, 0.62, 0.22), vec3(1.0, 0.25, 0.03), u) * pow(1.0 - u, 1.6) * 3.0, 0.0); }
  else if (kind == 3 || kind == 6) { vec3 S = normalize(cross(vec3(0.0, 1.0, 0.0), V)), U = cross(V, S); q.xyz += (S * position.x + U * position.y) * size; }
  else if (kind == 5) { vec3 T = normalize(mat3(modelMatrix) * vel), S = normalize(cross(T, vec3(0.0, 1.0, 0.0)) + 1e-6), U = cross(S, T); q.xyz += (S * position.x + U * position.y) * size; }
  else {
    float a = id * 5.0 + t * (6.0 + 9.0 * hash(id + 3.0)) * (kind == 2 ? 0.55 : 1.0), b = id * 3.0 + t * (4.0 + 7.0 * hash(id + 4.0)) * (kind == 2 ? 0.5 : 1.0); X = vec3(cos(a), 0.3 * sin(b), sin(a)); Y = normalize(cross(X, vec3(sin(b), cos(b), 0.4))); X = normalize(X);
    float w = kind == 2 ? 0.6 : kind == 1 ? 0.12 : 0.10; float s = max(size, length(q.xyz) * 0.0014); q.xyz += X * position.x * s * w + Y * position.y * s; vec3 n = normalize(cross(X, Y)); if (dot(n, V) < 0.0) n = -n;
    vec3 c = kind == 1 ? mix(vec3(0.34, 0.21, 0.08), vec3(0.55, 0.40, 0.18), hash(id)) : kind == 4 ? vec3(0.05, 0.12, 0.02) : hash(id + 8.0) < 0.4 ? uSides[int(iWhat.w + 0.5) * 3 + 2] : hash(id + 8.0) < 0.75 ? uSides[int(iWhat.w + 0.5) * 3 + 1] : vec3(0.75, 0.55, 0.10);
    vTint = vec4(c / PI * (daylightOn(q.xyz, n, 0.9, 1.0) + 0.4 * daylightOn(q.xyz, -n, 0.9, 1.0)), 1.0 - smoothstep(0.85, 1.0, u));
  }
  if (kind == 3) vTint = vec4(daylightOn(q.xyz, vec3(0.0, 1.0, 0.0), 0.8, 1.0) / PI * 0.8, 0.30 * (1.0 - u) * (1.0 - u)); if (kind == 5) vTint = vec4(daylightOn(q.xyz, vec3(0.0, 1.0, 0.0), 0.8, 1.0) / PI, 0.20 * (1.0 - u) * (1.0 - u)); if (kind == 6) vTint = vec4(vec3(1.0, 0.72, 0.36) * pow(1.0 - u, 2.0) * 2.2, 0.0);
  gl_Position = projectionMatrix * viewMatrix * q;
}`;
const BIT_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec2 vUv; in vec4 vTint; in vec3 vRel; flat in int vKind; uniform float uEye;
void main() {
  gAir = uAirHere; float r = length(vUv), a = vTint.w; vec3 c = vTint.rgb;
  if (vKind == 0) { fragColor = vec4(c * exp(-vUv.x * vUv.x * 4.0) * (1.0 - vUv.y * vUv.y) * uEye, 0.0); return; }
  if (vKind == 6) { fragColor = vec4(c * (exp(-r * r * 14.0) + 0.25 * exp(-abs(vUv.x) * 14.0 - abs(vUv.y) * 2.5) + 0.25 * exp(-abs(vUv.y) * 14.0 - abs(vUv.x) * 2.5)) * smoothstep(1.0, 0.7, r) * uEye, 0.0); return; }
  if (vKind == 3) a *= exp(-r * r * 3.5) * smoothstep(1.0, 0.7, r); if (vKind == 5) a *= smoothstep(0.62, 0.90, r) * smoothstep(1.0, 0.93, r);
  if (a < 0.004) discard; fragColor = vec4(applyAir(c, vRel, uCamAlt + vRel.y) * a, a);
}`;

export class Effects {
  readonly group = new Group();
  private readonly trail: BufferGeometry;
  private readonly place: Float32Array;
  private readonly way: Float32Array;
  private readonly look: Float32Array;
  /** Where the end of each broom, and last the ball, has been: x, y, z, strength; newest first. */
  private readonly past: Float32Array[] = Array.from({ length: 11 }, () => new Float32Array(TRAIL * 4));
  private age = 0;
  private fresh = true;
  private readonly from: InstancedBufferAttribute;
  private readonly go: InstancedBufferAttribute;
  private readonly what: InstancedBufferAttribute;
  private next = 0;
  private readonly clock: IUniform<number> = { value: 0 };
  private readonly eye: IUniform<number> = { value: 1 };
  private changed = false;

  constructor(stage: Stage) {
    const uniforms: Record<string, IUniform> = { ...stage.shared, uClock: this.clock, uEye: this.eye, uSides: { value: COLOURS.flatMap((c) => c.map((x) => new Vector3(...x))) } };
    const lib = ATMO_MEDIUM + ATMO_SURFACE + ARENA_GLSL + CROWD_LIGHT.split('float shadeAt')[0] + 'uniform float uTime;\n';
    const paint = (vs: string, fs: string) =>
      new RawShaderMaterial({
        glslVersion: GLSL3, uniforms, side: DoubleSide, vertexShader: PRECISION + '#define VERTEX_STAGE\n' + lib + 'uniform vec3 uSides[6];\n' + vs, fragmentShader: PRECISION + lib + fs,
        transparent: true, depthWrite: false, blending: CustomBlending, blendSrc: OneFactor, blendDst: OneMinusSrcAlphaFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor,
      });
    const n = 11 * TRAIL * 2;
    this.place = new Float32Array(n * 3);
    this.way = new Float32Array(n * 3);
    this.look = new Float32Array(n * 4);
    const t: number[] = [];
    for (let k = 0; k < 11; k++) for (let i = 0; i + 1 < TRAIL; i++) {
      const a = (k * TRAIL + i) * 2;
      t.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
    }
    this.trail = new BufferGeometry();
    for (const [name, a, size] of [['position', this.place, 3], ['aWay', this.way, 3], ['aLook', this.look, 4]] as const) this.trail.setAttribute(name, new BufferAttribute(a, size).setUsage(DynamicDrawUsage));
    this.trail.setIndex(t);
    const ribbon = new Mesh(this.trail, paint(TRAIL_VS, TRAIL_FS));
    const g = new InstancedBufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    [this.from, this.go, this.what] = [0, 1, 2].map(() => new InstancedBufferAttribute(new Float32Array(BITS * 4), 4).setUsage(DynamicDrawUsage)) as [InstancedBufferAttribute, InstancedBufferAttribute, InstancedBufferAttribute];
    (this.from.array as Float32Array).fill(-1e6);
    g.setAttribute('iFrom', this.from).setAttribute('iGo', this.go).setAttribute('iWhat', this.what);
    g.instanceCount = BITS;
    const bits = new Mesh(g, paint(BIT_VS, BIT_FS));
    for (const o of [ribbon, bits]) {
      o.frustumCulled = false;
      o.renderOrder = 1152;
      this.group.add(o);
    }
  }

  private bit(kind: number, at: Vec, vx: number, vy: number, vz: number, life: number, size: number, team = 0, wait = 0): void {
    const i = this.next * 4;
    this.next = (this.next + 1) % BITS;
    (this.from.array as Float32Array).set([at.x, at.y, at.z, this.clock.value + wait], i);
    (this.go.array as Float32Array).set([vx, vy, vz, life], i);
    (this.what.array as Float32Array).set([kind, size, Math.random(), team], i);
    this.changed = true;
  }
  /** Bits in all directions, with a drift. */
  private burst(kind: number, n: number, at: Vec, drift: Vec, speed: number, life: number, size: number, team = 0): void {
    for (let i = 0; i < n; i++) {
      const z = Math.random() * 2 - 1;
      const a = Math.random() * Math.PI * 2;
      const r = Math.sqrt(1 - z * z);
      const s = speed * (0.35 + 0.9 * Math.random());
      this.bit(kind, at, drift.x + r * Math.cos(a) * s, drift.y + z * s, drift.z + r * Math.sin(a) * s, life * (0.5 + Math.random()), size * (0.6 + 0.8 * Math.random()), team);
    }
  }

  /** Something happened in the match. */
  tell(h: Happening, game: Game): void {
    const v = game.ball.v;
    const some = (k: number) => ({ x: v.x * k, y: v.y * k, z: v.z * k });
    const still = { x: 0, y: 0, z: 0 };
    switch (h.kind) {
      case 'hit': {
        const f = h.force;
        this.burst(0, Math.round(5 + 24 * f * f), h.at, some(0.16), 3 + 9 * f, 0.34, 0.010);
        this.burst(1, Math.round(2 + 7 * f), h.at, some(0.10), 2 + 3 * f, 0.9, 0.05);
        if (f > 0.35) this.bit(6, h.at, 0, 0, 0, 0.09, 0.25 + 0.75 * f);
        if (f > 0.62) this.bit(5, h.at, v.x, v.y, v.z, 0.22, 0.35 + 0.55 * f);
        if (h.stroke === 'tail') this.burst(1, 16, h.at, some(0.12), 4, 1.3, 0.10);
        break;
      }
      case 'trap': case 'hook': case 'steal':
        this.burst(0, 4, h.at, still, 3, 0.25, 0.007);
        this.burst(1, 3, h.at, still, 1.5, 0.7, 0.04);
        break;
      case 'save': case 'parry':
        this.burst(1, 10, h.at, some(0.05), 2.5, 1.0, 0.05);
        this.burst(3, 3, h.at, still, 0.4, 0.5, 0.5);
        break;
      case 'frame':
        this.burst(0, 22, h.at, some(0.1), 8, 0.4, 0.010);
        this.burst(1, 14, h.at, some(0.1), 4, 1.2, 0.06);
        break;
      case 'bounce':
        this.burst(4, 14, { ...h.at, y: 0.05 }, { x: v.x * 0.08, y: 2.2, z: v.z * 0.08 }, 1.4, 0.8, 0.05);
        break;
      case 'bump':
        this.burst(1, 8, h.at, still, 2.2, 1.0, 0.07);
        this.bit(3, h.at, 0, 0, 0, 0.45, 0.7);
        break;
      case 'launch':
        this.burst(0, 26, h.at, some(0.1), 6, 0.5, 0.010);
        break;
      case 'goal': {
        this.burst(0, 60, h.at, still, 9, 0.7, 0.012);
        const team = h.player?.team ?? 0;
        // paper from both corners at that end and from the stands beside it
        const z = Math.sign(h.at.z);
        for (let i = 0; i < 1500; i++) {
          const s = i % 2 ? 1 : -1;
          const at = { x: s * (28 + Math.random() * 9), y: 6 + Math.random() * 3, z: z * (44 + Math.random() * 12) };
          this.bit(2, at, -s * (4 + 17 * Math.random()), 13 + 15 * Math.random(), -z * (2 + 14 * Math.random() - 5), 9 + 6 * Math.random(), 0.06 + 0.05 * Math.random(), team, Math.random() * 0.9);
        }
        break;
      }
      default:
    }
  }

  /** Forget the wakes, when another match or moment is shown. */
  reset(): void {
    this.fresh = true;
  }

  update(dt: number, game: Game, exposure: number): void {
    this.clock.value += dt;
    this.eye.value = 1.2 / Math.max(exposure, 1e-3);
    if (this.clock.value > 5000) {
      this.clock.value -= 5000;
      const a = this.from.array as Float32Array;
      for (let i = 3; i < a.length; i += 4) a[i] -= 5000;
      this.changed = true;
    }
    if (dt > 0 || this.fresh) {
      const STEP = 1 / 48;
      this.age += dt;
      const shift = this.age >= STEP;
      if (shift) this.age = Math.min(this.age - STEP, STEP);
      this.past.forEach((q, k) => {
        const p = game.players[k]?.between(game.share);
        let { x, y, z } = game.now(game.ball);
        let s = 0;
        if (p) {
          const [c, d] = [Math.cos(p.heading), Math.sin(p.heading)];
          const pitch = p.v.y / Math.max(8, Math.hypot(p.v.x, p.v.y, p.v.z));
          [x, y, z] = [p.p.x - d * TAIL, p.p.y - 0.05 - pitch * TAIL, p.p.z + c * TAIL];
          s = Math.min(1, Math.max(0, (Math.hypot(p.v.x, p.v.y, p.v.z) - 11) / 13));
        } else if (!game.holder && !game.held && !game.caught) s = Math.min(1, Math.max(0, (Math.hypot(game.ball.v.x, game.ball.v.y, game.ball.v.z) - 9) / 22)) * (0.35 + 0.65 * game.ball.glow);
        if (this.fresh) for (let i = 0; i < TRAIL; i++) q.set([x, y, z, 0], i * 4);
        if (shift) q.copyWithin(4, 0, (TRAIL - 1) * 4);
        q.set([x, y, z, s], 0);
        for (let i = 0; i < TRAIL; i++) {
          const [a, b] = [Math.max(0, i - 1) * 4, Math.min(TRAIL - 1, i + 1) * 4];
          for (const side of [0, 1]) {
            const j = (k * TRAIL + i) * 2 + side;
            this.place.set([q[i * 4], q[i * 4 + 1], q[i * 4 + 2]], j * 3);
            this.way.set([q[a] - q[b], q[a + 1] - q[b + 1], q[a + 2] - q[b + 2]], j * 3);
            this.look.set([side * 2 - 1, Math.min(1, (i + (i ? this.age / STEP : 0)) / (TRAIL - 1)), q[i * 4 + 3], p ? 0 : 1], j * 4);
          }
        }
      });
      this.fresh = false;
      for (const k of ['position', 'aWay', 'aLook']) this.trail.attributes[k].needsUpdate = true;
    }
    if (this.changed) for (const a of [this.from, this.go, this.what]) a.needsUpdate = true;
    this.changed = false;
  }
}
