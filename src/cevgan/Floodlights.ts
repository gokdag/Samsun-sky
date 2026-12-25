import { BufferAttribute, CustomBlending, DoubleSide, GLSL3, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, OneFactor, RawShaderMaterial, Vector4, ZeroFactor, type IUniform, type Texture } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import type { Stage } from './Athletes.ts';
import { ARENA_GLSL, BANKS } from './pitch.ts';
import type { Bowl } from './stands.ts';

/** Lamps on the edge of the roof: their housings, the glare they make in the eye, and the light that hangs in the air over the stadium. */
const LAMP_VS = /* glsl */ `
in vec3 position, normal; in vec4 iAt; in vec3 iAim; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec3 vRel, vN; out float vFront; flat out int vBank;
void main() {
  vec3 Z = normalize(iAim), X = normalize(cross(vec3(0.0, 1.0, 0.0), Z)), Y = cross(Z, X); mat3 R = mat3(X, Y, Z); vec4 q = modelMatrix * vec4(iAt.xyz + R * position, 1.0);
  vRel = q.xyz; vN = mat3(modelMatrix) * (R * normal); vFront = normal.z; vBank = int(iAt.w + 0.5); gl_Position = projectionMatrix * viewMatrix * q;
}`;
const LAMP_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec3 vRel, vN; in float vFront; flat in int vBank; uniform vec4 uAirHere, uOn; uniform float uNight;
void main() {
  gAir = uAirHere; float alt = uCamAlt + vRel.y; vec3 n = normalize(vN), c = vec3(0.18, 0.185, 0.19) / PI * (skyIrradiance(n) + (uSunDir.y > 0.0 ? sunAt(alt) * max(dot(n, uSunDir), 0.0) * 0.5 : vec3(0.0)));
  if (vFront > 0.5) c = mix(c * 1.6, LAMPLIGHT * mix(5.0, 1.6, uNight), uOn[vBank]); fragColor = vec4(applyAir(c, vRel, alt), 2.0);
}`;
const GLARE_VS = /* glsl */ `
in vec2 position; in vec4 iAt; in vec3 iAim; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; uniform vec4 uOn; uniform vec2 uInvRes; uniform float uGlare, uClear; uniform sampler2D uDepth; out vec2 vUv; out float vK;
void main() {
  vUv = position; vK = 0.0; gl_Position = vec4(2.0, 2.0, 2.0, 1.0); vec4 w = modelMatrix * vec4(iAt.xyz, 1.0); vec3 aim = normalize(mat3(modelMatrix) * iAim); float d = length(w.xyz), see = max(dot(-w.xyz / d, aim), 0.0), on = uOn[int(iAt.w + 0.5)];
  float k = on * uGlare * uClear * (0.10 + 0.90 * pow(see, mix(5.0, 1.8, smoothstep(250.0, 1200.0, d)))) * smoothstep(-0.05, 0.15, dot(-w.xyz / d, aim)); if (k < 0.001) return;
  // glare arises in the eye: all of it is there as long as the lamp itself is to be seen
  vec4 v = viewMatrix * w, c = projectionMatrix * vec4(v.xyz * (1.0 - min(1.5 / d, 0.5)), 1.0); if (c.w < 0.05) return;
  vec2 at = c.xy / c.w * 0.5 + 0.5; float z = c.z / c.w, open = 0.0;
  for (int i = 0; i < 5; i++) open += step(textureLod(uDepth, clamp(at + (i == 4 ? vec2(0.0) : vec2(float(i & 1), float(i >> 1)) * 2.0 - 1.0) * uInvRes * 1.2, vec2(0.002), vec2(0.998)), 0.0).r, z) * 0.2;      // reversed depth: larger is nearer
  float far = d / 3000.0, r = 0.5 + d * mix(0.006, 0.020, see) * mix(1.0, 0.45, smoothstep(0.5, 3.0, far)); vK = k * open / (1.0 + pow(far, 1.7));
  v.xyz += vec3(position * r, 0.0); if (vK > 0.001) gl_Position = projectionMatrix * v;
}`;
const GLARE_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec2 vUv; in float vK; uniform float uLampGain;
void main() { float r = length(vUv); vec2 a = abs(vUv); float star = exp(-a.x * 26.0 - a.y * 2.6) + exp(-a.y * 26.0 - a.x * 2.6); fragColor = vec4(LAMPLIGHT * (exp(-r * r * 60.0) * 1.2 + 0.10 * exp(-r * 6.0) + 0.16 * star) * smoothstep(1.0, 0.6, r) * vK * uLampGain, 0.0); }`;
/** Light scattered by the air above the grass, seen from outside. */
const DOME_VS = /* glsl */ `
in vec2 position; uniform mat4 modelMatrix, viewMatrix, projectionMatrix; out vec2 vUv; flat out vec3 vEye;
void main() { vec4 w = modelMatrix * vec4(0.0, 26.0, 0.0, 1.0), v = viewMatrix * w; vEye = vec3(-v.z, projectionMatrix[2][2], projectionMatrix[3][2]); v.xy += position * vec2(210.0, 150.0); vUv = position; gl_Position = projectionMatrix * v; }`;
const DOME_FS = /* glsl */ `
layout(location = 0) out vec4 fragColor; in vec2 vUv; flat in vec3 vEye; uniform sampler2D uDepth; uniform float uDome, uClear;
void main() {
  float behind = vEye.z / (texelFetch(uDepth, ivec2(gl_FragCoord.xy), 0).r + vEye.y);      // how far the landscape is here
  fragColor = vec4(LAMPLIGHT * pow(max(1.0 - length(vUv), 0.0), 2.4) * smoothstep(-0.26, 0.12, vUv.y) * smoothstep(vEye.x - 90.0, vEye.x + 80.0, behind) * uDome * uClear * smoothstep(120.0, 330.0, vEye.x), 0.0);
}`;

/** Light on top of the picture; the mark for what is near (alpha) stays. */
export const GLOW = { blending: CustomBlending, blendSrc: OneFactor, blendDst: OneFactor, blendSrcAlpha: ZeroFactor, blendDstAlpha: OneFactor } as const;

export class Floodlights {
  /** The lamps themselves, and what they do in the eye and in the air: that is drawn after the clouds. */
  readonly group = new Group();
  readonly over = new Group();
  /** Each bank 0..1. */
  readonly on = new Vector4();
  private readonly gain: IUniform<number> = { value: 1 };
  private readonly glare: IUniform<number> = { value: 1 };
  private readonly dome: IUniform<number> = { value: 0 };
  private readonly clear: IUniform<number> = { value: 1 };
  private readonly depth: IUniform<Texture | null> = { value: null };

  constructor(stage: Stage, bowl: Bowl) {
    const n = bowl.roof.length / 2 - 1;
    const at: number[] = [];
    const aim: number[] = [];
    BANKS.forEach((b, k) => {
      // the stretch of the edge of the roof that is nearest to the bank
      let best = 0;
      let near = 1e9;
      const point = (i: number): [number, number] => [bowl.roof[(((i % n) + n) % n) * 2], bowl.roof[(((i % n) + n) % n) * 2 + 1]];
      for (let i = 0; i < n; i++) {
        const [x, z] = point(i);
        const d = (x - b.x) ** 2 + (z - b.z) ** 2;
        if (d < near) [near, best] = [d, i];
      }
      const lamps = 14;
      for (let j = 0; j < lamps; j++) {
        // walk along the edge
        let s = (j - (lamps - 1) / 2) * 1.25;
        let i = best;
        const way = Math.sign(s) || 1;
        let [x, z] = point(i);
        s = Math.abs(s);
        for (;;) {
          const [x1, z1] = point(i + way);
          const l = Math.hypot(x1 - x, z1 - z);
          if (l >= s) {
            x += ((x1 - x) * s) / l;
            z += ((z1 - z) * s) / l;
            break;
          }
          s -= l;
          [x, z] = [x1, z1];
          i += way;
        }
        const l = Math.hypot(x, z);
        for (const row of [0, 1]) {
          const p = [x * (1 - (0.35 + 0.1 * row) / l), 26.65 - 0.52 * row, z * (1 - (0.35 + 0.1 * row) / l)];
          at.push(...p, k);
          // aimed at different parts of the grass
          aim.push((((j * 0.37 + row * 0.5) % 1) - 0.5) * 30 - p[0] * 0.75, -p[1], (((j * 0.61 + row * 0.3) % 1) - 0.5) * 50 - p[2] * 0.55);
        }
      }
    });
    const uniforms = { ...stage.shared, uOn: { value: this.on }, uLampGain: this.gain, uGlare: this.glare, uDome: this.dome, uClear: this.clear, uDepth: this.depth };
    const lib = ATMO_MEDIUM + ATMO_SURFACE + ARENA_GLSL;
    const own = { iAt: new InstancedBufferAttribute(new Float32Array(at), 4), iAim: new InstancedBufferAttribute(new Float32Array(aim), 3) };
    const make = (shape: Record<string, BufferAttribute>, index: number[], count: number, m: RawShaderMaterial, order: number, into = this.over) => {
      const g = new InstancedBufferGeometry();
      for (const [k, a] of Object.entries({ ...shape, ...(count > 1 ? own : {}) })) g.setAttribute(k, a);
      g.setIndex(index);
      g.instanceCount = count;
      const o = new Mesh(g, m);
      o.frustumCulled = false;
      o.renderOrder = order;
      into.add(o);
      return o;
    };
    // housing: a shallow box, its front the lamp
    const [p, q, t]: number[][] = [[], [], []];
    for (const [nx, ny, nz] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) {
      const [u, v] = nx ? [[0, 1, 0], [0, 0, 1]] : ny ? [[0, 0, 1], [1, 0, 0]] : [[1, 0, 0], [0, 1, 0]];
      const k = p.length / 3;
      for (const [a, b] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        p.push((nx + u[0] * a + v[0] * b) * 0.5, (ny + u[1] * a + v[1] * b) * 0.2, (nz + u[2] * a + v[2] * b) * 0.12);
        q.push(nx, ny, nz);
      }
      t.push(k, k + 1, k + 2, k, k + 2, k + 3);
    }
    make({ position: new BufferAttribute(new Float32Array(p), 3), normal: new BufferAttribute(new Float32Array(q), 3) }, t, at.length / 4, new RawShaderMaterial({ glslVersion: GLSL3, uniforms, side: DoubleSide, vertexShader: PRECISION + LAMP_VS, fragmentShader: PRECISION + lib + LAMP_FS }), 0.5, this.group);
    const flat = { position: new BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0]), 3) };
    const light = (vs: string, fs: string) => new RawShaderMaterial({ glslVersion: GLSL3, uniforms, vertexShader: PRECISION + vs, fragmentShader: PRECISION + lib + fs, transparent: true, depthWrite: false, depthTest: false, ...GLOW });
    make(flat, [0, 1, 2, 0, 2, 3], at.length / 4, light(GLARE_VS, GLARE_FS), 1155);
    make(flat, [0, 1, 2, 0, 2, 3], 1, light(DOME_VS, DOME_FS), 1154);
  }

  /**
   * flood: how far they are switched on, 0..1; dark: 0 by day, 1 at night; exposure: how far the eye is open;
   * haze: how thick the air over the grass is; clear: what gets through the air between here and there; depth: of the picture.
   */
  update(flood: number, dark: number, exposure: number, haze: number, clear: number, depth: Texture): void {
    for (let i = 0; i < 4; i++) this.on.setComponent(i, lit(i, flood));
    this.gain.value = 1 / Math.max(exposure, 1e-3);
    this.glare.value = 0.25 + 0.75 * dark;
    this.dome.value = flood * dark * 0.0032 * (1 + Math.min(4, haze));
    this.clear.value = clear;
    this.depth.value = depth;
  }
}

/** One bank after another, each with a moment of warming up. The shader does the same (pitch.ts). */
export function lit(bank: number, flood: number): number {
  const t = Math.min(1, Math.max(0, (flood - bank * 0.22) / 0.34));
  return t * t * (3 - 2 * t);
}
