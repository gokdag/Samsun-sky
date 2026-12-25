import { BufferAttribute, BufferGeometry, CatmullRomCurve3, DoubleSide, GLSL3, Group, Mesh, Quaternion, RawShaderMaterial, Vector3, type IUniform } from 'three';
import { ARENA_GLSL } from '../cevgan/pitch.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { surfaceNets, type NetMesh } from '../gfx/surfaceNets.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { gripField, HAND_BOX, shade, SLEEVE_BOX, sleeveField } from './hands.ts';

/**
 * The broom and the rider's gloved hands, modelled in metres. Origin: the grip between both hands.
 * -z is forward, +y up. Everything is generated here; there are no third-party models.
 */
const VS = /* glsl */ `
in vec3 position; in vec3 normal; in vec4 aux;    // material, along, around, ambient occlusion
uniform mat4 modelMatrix, viewMatrix, projectionMatrix;
out vec3 vRel, vPos; out vec3 vN; out vec4 vAux; flat out mat3 vM;
void main() {
  vec4 p = modelMatrix * vec4(position, 1.0); vRel = p.xyz; vPos = position; vAux = aux; vM = mat3(modelMatrix); vN = vM * normal;
  gl_Position = projectionMatrix * viewMatrix * p;
}`;
const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vPos, vN; in vec4 vAux; flat in mat3 vM;
uniform sampler2D uNoise; uniform float uOpacity; uniform vec4 uAirHere;
float nz(vec2 p) { return texture(uNoise, p).g; }
float bump(vec3 p, float m) {
  if (m < 0.5) {   // wood: long fibres, a few cracks and knots
    float a = vAux.z, l = vAux.y; float f = nz(vec2(a * 1.0, l * 0.22)) * 0.6 + nz(vec2(a * 3.0, l * 0.5 + 0.3)) * 0.4;
    return f * 0.0011 - 0.0011 * smoothstep(0.62, 0.75, nz(vec2(a * 2.0 + 0.4, l * 0.13)));
  }
  if (m < 1.5) return (nz(p.xz * 6.3 + p.y * 4.0) * 0.5 + texture(uNoise, p.zy * 9.0 + p.x * 6.0).b * 0.5) * 0.00055;          // leather
  if (m < 2.5) {                                                                                                    // woollen cloth: soft creases and a twill weave
    vec2 q = vec2(p.x * 0.8 + p.z * 0.6, p.y + p.x * 0.35 - p.z * 0.3); vec2 t = vec2(q.x * 2400.0 + q.y * 1500.0, q.y * 2600.0), w = fwidth(t);
    return nz(q * vec2(0.9, 1.3)) * 0.0016 + sin(t.x) * sin(t.y) * 0.00006 * (1.0 - smoothstep(0.5, 1.5, max(w.x, w.y)));
  }
  return 0.0;
}
void main() {
  float m = vAux.x; vec3 V = normalize(-vRel), n = normalize(vN); if (dot(n, V) < 0.0 && m > 2.5) n = -n;
  // bump mapping from screen-space derivatives of a procedural height
  float h = bump(vPos, m); vec3 dx = dFdx(vRel), dy = dFdy(vRel); vec3 r1 = cross(dy, n), r2 = cross(n, dx); float det = dot(dx, r1);
  vec3 grad = (dFdx(h) * r1 + dFdy(h) * r2) * sign(det); n = normalize(abs(det) * n - grad * smoothstep(0.05, 0.4, dot(n, V)));
  vec3 alb; float rough, f0 = 0.04;
  if (m < 0.5) {
    float a = vAux.z, l = vAux.y, g = nz(vec2(a * 1.0, l * 0.22)), k = nz(vec2(a * 3.0, l * 0.5 + 0.3));
    alb = mix(vec3(0.052, 0.026, 0.014), vec3(0.185, 0.103, 0.052), smoothstep(0.25, 0.75, g * 0.6 + k * 0.4)); rough = 0.50 + 0.22 * k;
    float ring = smoothstep(0.012, 0.0, abs(fract(l * 1.0) - 0.5) - 0.46); alb *= 1.0 - 0.0 * ring;
  } else if (m < 1.5) {
    float g = nz(vPos.xz * 2.3 + vPos.y * 1.7), e = smoothstep(0.35, 0.75, g); alb = mix(vec3(0.020, 0.0125, 0.009), vec3(0.050, 0.029, 0.018), e); rough = 0.50 + 0.16 * g;
  } else if (m < 2.5) { alb = vec3(0.029, 0.033, 0.026) * (0.75 + 0.5 * nz(vPos.xz * 2.1 + vPos.y * 1.7)) * (0.9 + 0.2 * texture(uNoise, vPos.xz * 11.0 + vPos.y * 7.0).b); alb += vec3(0.022, 0.024, 0.020) * pow(1.0 - max(dot(n, V), 0.0), 3.0); rough = 0.95; f0 = 0.02; }
  else if (m < 3.5) { alb = mix(vec3(0.16, 0.095, 0.042), vec3(0.36, 0.25, 0.12), vAux.z); rough = 0.7; }
  else { alb = vec3(0.30, 0.20, 0.09); rough = 0.3; f0 = 0.55; }                                                   // brass binding
  gAir = uAirHere;
  float alt = uCamAlt + vRel.y, sh = terrainShadow(vRel, alt) * cloudShadow(vRel) * objectShadow(vRel, vec3(0.0));
  vec3 E = sunAt(alt) * sh; float ao = vAux.w, nl = max(dot(n, uSunDir), 0.0); if (m > 1.5 && m < 2.5) { nl = max((dot(n, uSunDir) + 0.3) / 1.3, 0.0); nl *= nl * 0.92; }   // light reaches round the nap of wool
  float nv = max(dot(n, V), 0.02);
  vec3 H = normalize(uSunDir + V); float a = rough * rough, a2 = a * a, nh = max(dot(n, H), 0.0), d = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * d * d), k = a * 0.5, G_ = 1.0 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)), F = f0 + (1.0 - f0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  vec3 tint = m > 3.5 ? vec3(1.0, 0.72, 0.36) : vec3(1.0);
  vec3 c = (alb / PI * (1.0 - F) + tint * min(D * G_ * 0.25 * F, 12.0)) * E * nl * mix(0.45, 1.0, ao);
  vec3 r = reflect(-V, n); float Fa = f0 + (max(1.0 - rough, f0) - f0) * pow(1.0 - nv, 5.0);
  vec3 ground = vec3(0.07, 0.075, 0.05) * (sunAt(alt) * gAir.x * max(uSunDir.y, 0.0) + skyIrradiance(vec3(0.0, 1.0, 0.0))) / PI;
  vec3 env = mix(ground, skyRadiance(vec3(r.x, max(r.y, 0.02), r.z)), smoothstep(-0.25, 0.25, r.y));
  c += (alb / PI * (skyIrradiance(n) + ground * PI * (0.5 - 0.5 * n.y)) + tint * env * Fa * (1.0 - rough * 0.6)) * ao;
  if (uArena.w > 0.0 && inBowl(vRel)) {   // under the floodlights of the stadium
    c += alb / PI * floodlight(vRel, n) * ao;
    vec3 p = toArena(vRel);
    for (int i = 0; i < 4; i++) {
      vec4 b = bank(i, p); vec3 L = outOfArena(b.xyz), h2 = normalize(L + V); float l2 = max(dot(n, L), 0.0), q = max(dot(n, h2), 0.0); q = q * q * (a2 - 1.0) + 1.0;
      c += tint * min(a2 / (PI * q * q) * 0.25 / ((l2 * (1.0 - k) + k) * (nv * (1.0 - k) + k)) * f0, 12.0) * b.w * l2 * ao;
    }
  }
  fragColor = vec4(c, 2.0); // in front of the clouds, see Clouds.render
}`;

interface Part {
  position: number[];
  normal: number[];
  aux: number[];
  index: number[];
}

function tube(out: Part, curve: CatmullRomCurve3, radius: (t: number) => number, material: number, rings: number, sides: number, ao = 1): void {
  const base = out.position.length / 3;
  const len = curve.getLength();
  let up = new Vector3(0, 1, 0);
  for (let i = 0; i <= rings; i++) {
    const t = i / rings;
    const p = curve.getPoint(t);
    const d = curve.getTangent(t);
    const side = new Vector3().crossVectors(d, up).normalize();
    up = new Vector3().crossVectors(side, d).normalize();
    const r = radius(t);
    const dr = (radius(Math.min(1, t + 0.004)) - radius(Math.max(0, t - 0.004))) / (0.008 * len);
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2;
      const nx = side.clone().multiplyScalar(Math.cos(a)).addScaledVector(up, Math.sin(a));
      const n = nx.clone().addScaledVector(d, -dr).normalize();
      out.position.push(p.x + nx.x * r, p.y + nx.y * r, p.z + nx.z * r);
      out.normal.push(n.x, n.y, n.z);
      out.aux.push(material, t * len, j / sides, ao);
    }
  }
  for (let i = 0; i < rings; i++)
    for (let j = 0; j < sides; j++) {
      const a = base + i * (sides + 1) + j;
      out.index.push(a, a + sides + 1, a + 1, a + 1, a + sides + 1, a + sides + 2);
    }
}

/** Handle centre line: a branch with a gentle upward sweep, not a machined rod. */
const HANDLE = new CatmullRomCurve3(
  ([[0, -0.035, 1.05], [0.004, -0.018, 0.7], [-0.004, -0.006, 0.35], [0, 0, 0], [0.004, 0.006, -0.25], [-0.002, 0.026, -0.5], [0.004, 0.062, -0.72], [0.001, 0.118, -0.92]] as const).map(([x, y, z]) => new Vector3(x, y, z)),
  false,
  'centripetal',
);
const handleRadius = (t: number) => 0.0185 - 0.0045 * t + 0.0011 * Math.sin(t * 39) * Math.sin(t * 17 + 1) + 0.004 * Math.exp(-(((t - 0.985) / 0.02) ** 2)) - (t > 0.985 ? ((t - 0.985) / 0.015) ** 2 * 0.013 : 0);

function mirrored(out: Part, m: { position: Float32Array; normal: Float32Array; index: Uint32Array }, material: number, left: boolean, dz: number, ao: (x: number, y: number, z: number, ny: number) => number): void {
  const base = out.position.length / 3;
  const s = left ? -1 : 1;
  for (let i = 0; i < m.position.length; i += 3) {
    const [x, y, z] = [m.position[i], m.position[i + 1], m.position[i + 2]];
    out.position.push(x * s, y, z + dz);
    out.normal.push(m.normal[i] * s, m.normal[i + 1], m.normal[i + 2]);
    out.aux.push(material, 0, 0, ao(x, y, z, m.normal[i + 1]));
  }
  for (let i = 0; i < m.index.length; i += 3) out.index.push(base + m.index[i], base + m.index[i + (left ? 2 : 1)], base + m.index[i + (left ? 1 : 2)]);
}

const part = (): Part => ({ position: [], normal: [], aux: [], index: [] });
function geometry(p: Part): BufferGeometry {
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p.position), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(p.normal), 3));
  g.setAttribute('aux', new BufferAttribute(new Float32Array(p.aux), 4));
  g.setIndex(new BufferAttribute(new Uint32Array(p.index), 1));
  return g;
}
/** The right hand sits a little ahead of the grip, the left one behind it. */
const RIGHT = -0.055;

function build(): { broom: BufferGeometry; hand: BufferGeometry; sleeve: BufferGeometry } {
  const p = part();
  const right = part();
  const arm = part();
  tube(p, HANDLE, handleRadius, 0, 150, 22);
  const hand = surfaceNets(gripField, ...HAND_BOX, 0.0032);
  const sleeve = surfaceNets(sleeveField, ...SLEEVE_BOX, 0.0085);
  mirrored(right, hand, 1, false, RIGHT, shade);
  mirrored(p, hand, 1, true, 0.075, shade);
  mirrored(arm, sleeve, 2, false, RIGHT, () => 0.85);
  mirrored(p, sleeve, 2, true, 0.075, () => 0.85);

  // bristles: a bound bundle of twigs behind the rider
  let seed = 11;
  const R = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const tail = HANDLE.getPoint(0);
  for (let i = 0; i < 520; i++) {
    const a = R() * Math.PI * 2;
    const r0 = 0.012 + 0.03 * Math.sqrt(R());
    const spread = 0.07 + 0.085 * Math.sqrt(R());
    const len = 0.42 + 0.22 * R();
    const c = Math.cos(a);
    const s = Math.sin(a);
    const w = 0.0016 + 0.0012 * R();
    const base = p.position.length / 3;
    const shadeK = 0.35 + 0.65 * (r0 / 0.042);
    const tone = R();
    for (let k = 0; k <= 4; k++) {
      const t = k / 4;
      const q = r0 + (spread - r0) * Math.sin(Math.min(1, t * 1.25) * Math.PI * 0.5) * (1 - 0.35 * Math.max(0, t - 0.7) * 3.3);
      const cx = tail.x + c * q + (R() - 0.5) * 0.008 * t;
      const cy = tail.y + s * q * 0.85 - 0.05 * t * t + (R() - 0.5) * 0.008 * t;
      const cz = tail.z - 0.16 + len * t + 0.02;
      const ww = w * (1 - 0.55 * t);
      p.position.push(cx - s * ww, cy + c * ww, cz, cx + s * ww, cy - c * ww, cz);
      for (let e = 0; e < 2; e++) {
        p.normal.push(c, s, 0.1);
        p.aux.push(3, t, tone, shadeK * (0.6 + 0.4 * t));
      }
      if (k < 4) {
        const b = base + k * 2;
        p.index.push(b, b + 2, b + 1, b + 1, b + 2, b + 3);
      }
    }
  }
  for (const [z, r] of [[0.92, 0.046], [0.985, 0.052]] as const) {
    const ring = Array.from({ length: 25 }, (_, i) => new Vector3(Math.cos((i / 24) * 6.2832) * r + tail.x, Math.sin((i / 24) * 6.2832) * r * 0.9 + tail.y + 0.002, z));
    tube(p, new CatmullRomCurve3(ring), () => 0.0062, 4, 48, 8);
  }
  return { broom: geometry(p), hand: geometry(right), sleeve: geometry(arm) };
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const ease = (a: number, b: number, x: number) => {
  const t = clamp01((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
/** The right elbow, around which the arm rises to greet, and where it goes meanwhile. */
const ELBOW = new Vector3(0.35, -0.035, 0.465);
const LIFTED = new Vector3(0.0, 0.035, -0.16);
const RAISED = new Quaternion().setFromUnitVectors(new Vector3(-0.262, 0.071, -0.454).normalize(), new Vector3(-0.12, 0.66, -0.62).normalize());
/** Seconds: hand up, waving, back on the handle. */
const WAVE = { up: 0.5, down: 1.85, end: 2.4 };

const FORWARD = new Vector3(0, 0, -1);

export class Broom {
  readonly group = new Group();
  private readonly arm = new Group();
  /** The hand from closed to open. The open ones arrive later, see openHands. */
  private readonly hands: Mesh[] = [];
  private readonly turn = new Quaternion();
  private clock = Infinity;
  private readonly material: RawShaderMaterial;
  constructor(shared: Record<string, IUniform>) {
    const material = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { ...shared, uOpacity: { value: 1 } }, vertexShader: PRECISION + VS, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + ARENA_GLSL + SHADOW_GLSL + OBJECT_SHADOW_GLSL + FS, side: DoubleSide });
    this.material = material;
    const g = build();
    this.group.add(this.mesh(g.broom), this.arm);
    this.arm.add(this.mesh(g.sleeve));
    this.hands.push(this.mesh(g.hand));
    this.arm.add(this.hands[0]);
    for (const m of this.arm.children) m.position.copy(ELBOW).negate();
    this.arm.position.copy(ELBOW);
    this.group.rotation.order = 'YXZ';
  }

  private mesh(g: BufferGeometry): Mesh {
    const m = new Mesh(g, this.material);
    m.frustumCulled = false;
    m.renderOrder = -10;
    return m;
  }

  /** Shapes of the hand on its way from half closed to open, built in a worker. */
  openHands(shapes: NetMesh[]): void {
    for (const s of shapes) {
      const p = part();
      mirrored(p, s, 1, false, RIGHT, shade);
      const m = this.mesh(geometry(p));
      m.position.copy(ELBOW).negate();
      m.visible = false;
      this.hands.push(m);
      this.arm.add(m);
    }
  }

  /** Let go with the right hand and wave. */
  wave(): void {
    if (this.clock > WAVE.end) this.clock = 0;
  }

  get waving(): boolean {
    return this.group.visible && this.clock < WAVE.end - 0.2;
  }

  update(dt: number): void {
    if (this.clock <= WAVE.end) this.show((this.clock += dt));
  }

  /** The arm t seconds after it let go. */
  show(t: number): void {
    const up = t > WAVE.end ? 0 : ease(0, WAVE.up, t) * (1 - ease(WAVE.down, WAVE.end, t));
    const swing = Math.sin((t - WAVE.up) * Math.PI * 3.7) * ease(WAVE.up - 0.1, WAVE.up + 0.15, t) * (1 - ease(WAVE.down - 0.15, WAVE.down + 0.1, t));
    this.arm.quaternion.identity().slerp(RAISED, up);
    this.arm.quaternion.premultiply(this.turn.setFromAxisAngle(FORWARD, swing * 0.24));
    this.arm.position.copy(ELBOW).addScaledVector(LIFTED, up);
    const open = this.hands.length === 1 ? 0 : up < 0.12 ? 0 : up < 0.3 ? 1 : up < 0.55 ? 2 : 3;
    this.hands.forEach((m, i) => (m.visible = i === open));
  }
}
