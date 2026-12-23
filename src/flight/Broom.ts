import { BufferAttribute, BufferGeometry, CatmullRomCurve3, DoubleSide, GLSL3, Group, Mesh, RawShaderMaterial, Vector3, type IUniform } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { capsule, smin, surfaceNets } from '../gfx/surfaceNets.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';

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
uniform sampler2D uNoise; uniform float uOpacity;
float nz(vec2 p) { return texture(uNoise, p).g; }
float bump(vec3 p, float m) {
  if (m < 0.5) {   // wood: long fibres, a few cracks and knots
    float a = vAux.z, l = vAux.y; float f = nz(vec2(a * 1.0, l * 0.22)) * 0.6 + nz(vec2(a * 3.0, l * 0.5 + 0.3)) * 0.4;
    return f * 0.0011 - 0.0011 * smoothstep(0.62, 0.75, nz(vec2(a * 2.0 + 0.4, l * 0.13)));
  }
  if (m < 1.5) return (nz(p.xz * 6.3 + p.y * 4.0) * 0.5 + texture(uNoise, p.zy * 9.0 + p.x * 6.0).b * 0.5) * 0.00055;          // leather
  if (m < 2.5) {                                                                                                    // woollen cloth: soft creases and a twill weave
    vec2 q = vec2(p.x * 0.8 + p.z * 0.6, p.y + p.x * 0.35 - p.z * 0.3); float far = smoothstep(0.35, 1.1, length(vRel));
    return nz(q * vec2(0.9, 1.3)) * 0.0016 + (sin(q.x * 2400.0 + q.y * 1500.0) * sin(q.y * 2600.0)) * 0.00006 * (1.0 - far);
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
  float alt = uCamAlt + vRel.y, sh = terrainShadow(vRel, alt) * cloudShadow(vRel) * objectShadow(vRel, vec3(0.0));
  vec3 E = sunAt(alt) * sh; float ao = vAux.w, nl = max(dot(n, uSunDir), 0.0); if (m > 1.5 && m < 2.5) { nl = max((dot(n, uSunDir) + 0.3) / 1.3, 0.0); nl *= nl * 0.92; }   // light reaches round the nap of wool
  float nv = max(dot(n, V), 0.02);
  vec3 H = normalize(uSunDir + V); float a = rough * rough, a2 = a * a, nh = max(dot(n, H), 0.0), d = nh * nh * (a2 - 1.0) + 1.0;
  float D = a2 / (PI * d * d), k = a * 0.5, G_ = 1.0 / ((nl * (1.0 - k) + k) * (nv * (1.0 - k) + k)), F = f0 + (1.0 - f0) * pow(1.0 - max(dot(H, V), 0.0), 5.0);
  vec3 tint = m > 3.5 ? vec3(1.0, 0.72, 0.36) : vec3(1.0);
  vec3 c = (alb / PI * (1.0 - F) + tint * min(D * G_ * 0.25 * F, 12.0)) * E * nl * mix(0.45, 1.0, ao);
  vec3 r = reflect(-V, n); float Fa = f0 + (max(1.0 - rough, f0) - f0) * pow(1.0 - nv, 5.0);
  vec3 ground = vec3(0.07, 0.075, 0.05) * (sunAt(alt) * max(uSunDir.y, 0.0) + skyIrradiance(vec3(0.0, 1.0, 0.0))) / PI;
  vec3 env = mix(ground, skyRadiance(vec3(r.x, max(r.y, 0.02), r.z)), smoothstep(-0.25, 0.25, r.y));
  c += (alb / PI * (skyIrradiance(n) + ground * PI * (0.5 - 0.5 * n.y)) + tint * env * Fa * (1.0 - rough * 0.6)) * ao;
  fragColor = vec4(c, 1.0);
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

/** Right hand closed over the handle, seen from above: back of the hand, knuckles, thumb along the wood. */
function handField(x: number, y: number, z: number): number {
  const wrist = [0.088, 0.036, 0.066];
  let palm = 1;
  let fingers = 1;
  for (let i = 0; i < 4; i++) {
    const w = i - 1.5;
    const zi = w * 0.0215;
    const long = [0.97, 1.05, 1, 0.86][i];
    const k = [-0.004 - 0.004 * long, 0.0385 + 0.002 * Math.cos(w), zi - 0.004];
    palm = smin(palm, capsule(x, y, z, [wrist[0] - 0.012, wrist[1] - 0.002, wrist[2] + w * 0.009 - 0.006], k, 0.0135, 0.0118), 0.014);
    const p = [-0.0315 * long, 0.0155, zi * 1.03];
    const q = [-0.0255 * long, -0.0195, zi * 1.0];
    const t = [0.001, -0.0285, zi * 0.96];
    let f = capsule(x, y, z, k, p, 0.0117, 0.0106);
    f = smin(f, capsule(x, y, z, p, q, 0.0104, 0.0098), 0.005);
    f = smin(f, capsule(x, y, z, q, t, 0.0096, 0.0086), 0.005);
    fingers = smin(fingers, f, 0.0035);
  }
  let thumb = capsule(x, y, z, [0.062, 0.026, 0.018], [0.036, 0.021, -0.034], 0.0165, 0.0135);
  thumb = smin(thumb, capsule(x, y, z, [0.036, 0.021, -0.034], [0.0265, 0.013, -0.066], 0.0128, 0.0118), 0.006);
  thumb = smin(thumb, capsule(x, y, z, [0.0265, 0.013, -0.066], [0.0215, 0.006, -0.09], 0.0112, 0.0092), 0.005);
  let d = smin(palm, fingers, 0.007);
  d = smin(d, thumb, 0.012);
  d = smin(d, capsule(x, y, z, wrist, [0.121, 0.034, 0.112], 0.0235, 0.027), 0.02);
  // gauntlet: a flared leather cuff that swallows the end of the sleeve
  const a = [0.106, 0.035, 0.092];
  const b = [0.158, 0.03, 0.166];
  d = smin(d, capsule(x, y, z, a, b, 0.03, 0.047), 0.012);
  // folds where the wrist bends
  const l = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const along = ((x - a[0]) * (b[0] - a[0]) + (y - a[1]) * (b[1] - a[1]) + (z - a[2]) * (b[2] - a[2])) / l;
  d += 0.0011 * Math.sin(along * 330 + 2 * Math.sin(x * 60 - y * 90)) * Math.exp(-(((along + 0.008) / 0.016) ** 2));
  d = Math.max(d, along - l * 0.98); // clean hem
  // welt around the hem
  d = smin(d, Math.hypot(Math.hypot(x - b[0] + (b[0] - a[0]) * 0.05, y - b[1], z - b[2] + (b[2] - a[2]) * 0.05) - 0.0465, along - l * 0.95) - 0.0028, 0.002);
  // seam over the knuckles
  d += 0.0007 * Math.exp(-(((x - 0.018) / 0.0022) ** 2)) * (y > 0.03 ? 1 : 0);
  return d;
}
function sleeveField(x: number, y: number, z: number): number {
  const a = [0.146, 0.031, 0.149];
  const b = [0.245, 0.02, 0.3];
  const c = [0.35, -0.035, 0.52];
  // woollen folds run around the arm and gather at the elbow
  const folds = 0.0021 * Math.sin((x + z) * 33 + 2.2 * Math.sin(y * 21 + x * 9)) + 0.0007 * Math.sin((x * 1.2 - y * 1.7 + z * 1.4) * 71 + 2 * Math.sin(z * 29));
  return smin(capsule(x, y, z, a, b, 0.029, 0.054), capsule(x, y, z, b, c, 0.055, 0.07), 0.035) + folds;
}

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

function build(): BufferGeometry {
  const p: Part = { position: [], normal: [], aux: [], index: [] };
  tube(p, HANDLE, handleRadius, 0, 150, 22);
  const hand = surfaceNets(handField, [-0.05, -0.045, -0.105], [0.225, 0.095, 0.235], 0.0032);
  const sleeve = surfaceNets(sleeveField, [0.05, -0.13, 0.06], [0.42, 0.12, 0.6], 0.0085);
  const shade = (_x: number, y: number, _z: number, ny: number) => 0.45 + 0.55 * Math.min(1, Math.max(0, (y + 0.03) / 0.06)) * (0.75 + 0.25 * ny);
  mirrored(p, hand, 1, false, -0.055, shade);
  mirrored(p, hand, 1, true, 0.075, shade);
  mirrored(p, sleeve, 2, false, -0.055, () => 0.85);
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
  const g = new BufferGeometry();
  g.setAttribute('position', new BufferAttribute(new Float32Array(p.position), 3));
  g.setAttribute('normal', new BufferAttribute(new Float32Array(p.normal), 3));
  g.setAttribute('aux', new BufferAttribute(new Float32Array(p.aux), 4));
  g.setIndex(new BufferAttribute(new Uint32Array(p.index), 1));
  return g;
}

export class Broom {
  readonly group = new Group();
  constructor(shared: Record<string, IUniform>) {
    const material = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { ...shared, uOpacity: { value: 1 } }, vertexShader: PRECISION + VS, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + FS, side: DoubleSide });
    const mesh = new Mesh(build(), material);
    mesh.frustumCulled = false;
    mesh.renderOrder = -10;
    this.group.add(mesh);
    this.group.rotation.order = 'YXZ';
  }
}
