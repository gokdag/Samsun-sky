import { BufferAttribute, BufferGeometry, DoubleSide, GLSL3, Group, Matrix4, Mesh, Quaternion, RawShaderMaterial, Vector3, Vector4, type IUniform } from 'three';
import type { FlightState } from '../flight/Flight.ts';
import { PRECISION } from '../gfx/fullscreen.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { JOINT, sheet, SPAN, type Shape } from './model.ts';
import type { Shapes } from './model.worker.ts';
import type { Pose } from './Yelkovan.ts';

/** Outline of the cape seen from above, shared by the cloth and by the shade it throws on the body. */
const CAPE = /* glsl */ `
const float SPAN = ${SPAN.toFixed(2)};
float lead(float s) { return -0.27 - 0.15 * smoothstep(0.0, 0.36, s) + 0.74 * pow(max(s - 0.34, 0.0) / 0.66, 1.75); }
float rear(float s) {
  float tail = 0.98 - 0.70 * smoothstep(0.0, 0.17, s) - 0.08 * smoothstep(0.17, 0.45, s) + 0.13 * smoothstep(0.5, 1.0, s);
  return max(tail + 0.022 * abs(sin(s * 50.27)) * smoothstep(0.12, 0.25, s) * (1.0 - s), lead(s) + 0.012);
}`;

const BODY_VS = /* glsl */ `
in vec3 position, normal, skin; in vec4 aux;
uniform mat4 modelMatrix, viewMatrix, projectionMatrix, uBones[5];
out vec3 vRel, vN, vPos; out vec4 vAux;
void main() {
  mat4 b = uBones[int(skin.x + 0.5)] * (1.0 - skin.z) + uBones[int(skin.y + 0.5)] * skin.z;
  vec4 l = b * vec4(position, 1.0), p = modelMatrix * l; vRel = p.xyz; vPos = l.xyz; vAux = aux; vN = mat3(modelMatrix) * (mat3(b) * normal);
  gl_Position = projectionMatrix * viewMatrix * p;
}`;

/** The cape: a flat grid bent along each side like an arm with a shoulder and a wrist, then ruffled by the wind. */
const CAPE_VS = /* glsl */ `
in vec3 position; uniform mat4 modelMatrix, viewMatrix, projectionMatrix, uBones[5];
uniform vec4 uWing[2];     // per side: lift at the shoulder, bend at the wrist, sweep at the shoulder, sweep beyond the wrist
uniform vec3 uFlutter;     // phase, strength, billow
out vec3 vRel, vN, vPos; out vec4 vAux;
${CAPE}
vec3 cape(vec2 q) {
  float sd = q.x < 0.0 ? -1.0 : 1.0, s = abs(q.x), z = mix(lead(s), rear(s), q.y); vec4 w = sd < 0.0 ? uWing[0] : uWing[1];
  vec3 p = vec3(0.0), S = vec3(1.0, 0.0, 0.0); float ds = s / 10.0;
  for (int i = 0; i < 10; i++) {
    float k = (float(i) + 0.5) * ds, a = w.x * smoothstep(0.02, 0.15, k) + w.y * smoothstep(0.22, 0.6, k), b = w.z * smoothstep(0.03, 0.16, k) + w.w * smoothstep(0.24, 0.52, k);
    S = vec3(cos(a) * cos(b), sin(a) * cos(b), sin(b)); p += S * ds * SPAN;
  }
  vec3 C = normalize(vec3(0.0, 0.0, 1.0) - S * S.z * 0.9), N = normalize(cross(C, S));
  float over = 1.0 - smoothstep(0.03, 0.12, s), back = 0.17 + 0.60 * (1.0 - smoothstep(-0.20, 0.46, z)), wide = rear(s) - lead(s), deep = z - lead(s);
  float y = mix(-0.09 * (z + 0.2), back - 0.585, over) + uFlutter.z * sin(3.14159 * sqrt(q.y)) * 0.13 * wide * (1.0 - over);      // an arched wing
  // the front edge is taut, the rear edge and the train ripple
  float loose = 0.006 + 0.016 * s * s + 0.075 * deep * deep * (1.0 - over) + 0.085 * over * smoothstep(0.3, 1.0, z);
  y += uFlutter.y * loose * (sin(uFlutter.x - s * 9.0 - deep * 7.0) + 0.5 * sin(uFlutter.x * 1.73 + s * 17.0 - deep * 9.0 + sd));
  vec3 r = vec3(0.0, 0.585, -0.2) + p + C * (z + 0.2) + N * y; r.x *= sd; return r;
}
void main() {
  const float e = 0.006; vec2 q = position.xy; q.x = clamp(q.x, -0.994, 0.994);
  vec3 l = cape(q), dx = cape(q + vec2(e, 0.0)) - cape(q - vec2(e, 0.0)), dz = cape(q + vec2(0.0, e)) - cape(q - vec2(0.0, e));
  mat4 b = uBones[1]; vec4 p = modelMatrix * (b * vec4(l, 1.0));
  vRel = p.xyz; vPos = l; vAux = vec4(10.0, 1.0, q); vN = mat3(modelMatrix) * (mat3(b) * normalize(cross(dz, dx)));
  gl_Position = projectionMatrix * viewMatrix * p;
}`;

/** The two loose ends of the scarf. position.z tells them apart. */
const SCARF_VS = /* glsl */ `
in vec3 position; uniform mat4 modelMatrix, viewMatrix, projectionMatrix, uBones[5];
uniform vec3 uFlutter; uniform vec2 uLag;
out vec3 vRel, vN, vPos; out vec4 vAux;
vec3 line(float t, float k) {
  float l = 3.1 - 0.8 * k, f = uFlutter.x * 0.62 - t * 7.5 + k * 2.4, w = uFlutter.y * t;
  return vec3((k - 0.5) * 0.05 + 0.13 * w * sin(f) + uLag.x * t * t, 0.70 + 0.03 * k + 0.05 * t + 0.10 * w * sin(f * 1.31 + 1.0 + k) + uLag.y * t * t, -0.10 + l * t);
}
vec3 band(vec2 q, float k) {
  float t = q.y, r = 0.55 * sin(uFlutter.x * 0.41 - t * 5.0 + k * 3.0) * min(1.0, t * 3.0), w = 0.075 * (1.0 - 0.3 * t) * smoothstep(-0.12, 0.10, t);
  return line(t, k) + vec3(cos(r), sin(r), 0.0) * q.x * w;
}
void main() {
  const float e = 0.01; vec2 q = position.xy; float k = position.z;
  vec3 l = band(q, k), dx = band(q + vec2(0.1, 0.0), k) - band(q - vec2(0.1, 0.0), k), dz = line(q.y + e, k) - line(q.y - e, k);
  mat4 b = uBones[1]; vec4 p = modelMatrix * (b * vec4(l, 1.0));
  vRel = p.xyz; vPos = l; vAux = vec4(4.0, 1.0, q); vN = mat3(modelMatrix) * (mat3(b) * normalize(cross(dz, dx)));
  gl_Position = projectionMatrix * viewMatrix * p;
}`;

const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN, vPos; in vec4 vAux;
uniform sampler2D uNoise; uniform vec3 uSunLocal; uniform vec4 uAirHere;
${CAPE}
float nz(vec2 p) { return texture(uNoise, p).g; }
void main() {
  float m = floor(vAux.x + 0.5), ao = vAux.y; vec3 V = normalize(-vRel), n = normalize(vN); float dist = length(vRel);
  bool sheet = m > 9.5 || (m == 4.0 && ao == 1.0), under = sheet && !gl_FrontFacing; if (under) n = -n;
  if (sheet) n = normalize(n - V * min(dot(n, V) - 0.04, 0.0));                             // cloth seen edge-on
  float grain = nz(vPos.xz * 3.1 + vPos.y * 2.3), fine = 1.0 - smoothstep(4.0, 22.0, dist);
  vec3 alb = vec3(0.5); float rough = 0.9, f0 = 0.04, wool = 0.0, thin = 0.0, metal = 0.0;
  const vec3 SLATE = vec3(0.038, 0.041, 0.049), CREAM = vec3(0.66, 0.60, 0.485), CORAL = vec3(0.70, 0.105, 0.052);
  if (m < 0.5) { float knot = smoothstep(0.07, 0.0, abs(fract(vAux.z * 7.0 + vAux.w * 0.2) - 0.5)); alb = mix(vec3(0.50, 0.37, 0.17), vec3(0.34, 0.31, 0.13), vAux.w) * (1.0 - 0.45 * knot) * (0.8 + 0.4 * grain); rough = 0.55; }
  else if (m < 1.5) { alb = mix(vec3(0.105, 0.046, 0.020), vec3(0.205, 0.098, 0.044), grain); rough = 0.52; }
  else if (m < 2.5) { alb = SLATE * (0.8 + 0.5 * grain); wool = 0.7; }
  else if (m < 3.5) { alb = CREAM * (0.82 + 0.3 * grain); wool = 1.0; }
  else if (m < 4.5) { alb = CORAL * (0.85 + 0.25 * grain); rough = 0.62; wool = 0.6; thin = sheet ? 0.30 : 0.0; }
  else if (m < 5.5) {
    // a friendly face: brows, rosy cheeks and a smile, drawn in the plane of the face
    vec2 q = vec2(abs(vAux.z), vAux.w - 0.782), w = fwidth(q) * 0.7;
    alb = mix(vec3(0.50, 0.30, 0.195), vec3(0.58, 0.20, 0.13), 0.55 * smoothstep(0.024, 0.006, length(q - vec2(0.047, -0.027))));
    float smile = smoothstep(0.0055 + w.y, 0.0035 - w.y, abs(q.y + 0.049 - 9.0 * q.x * q.x)) * smoothstep(0.036, 0.032, q.x), brow = smoothstep(0.0055 + w.y, 0.0035 - w.y, abs(q.y - 0.046 + 9.0 * (q.x - 0.030) * (q.x - 0.030))) * smoothstep(0.023, 0.019, abs(q.x - 0.034));
    alb = mix(alb, vec3(0.15, 0.028, 0.022), smile); alb = mix(alb, vec3(0.045, 0.028, 0.02), brow); rough = 0.55;
  }
  else if (m < 6.5) { alb = vec3(0.10, 0.045, 0.022); rough = 0.28; metal = 1.0; }
  else if (m < 7.5) { alb = vec3(0.012, 0.010, 0.010); rough = 0.12; f0 = 0.06; }
  else if (m < 8.5) { alb = mix(vec3(0.26, 0.185, 0.145), vec3(0.50, 0.42, 0.345), vAux.w * 0.6 + vAux.z * 0.4); wool = 0.8; thin = 0.25; if (dot(n, V) < 0.0) n = -n; }
  else if (m < 9.5) { alb = mix(CREAM * 1.02, SLATE * 1.15, vAux.z) * (0.86 + 0.26 * grain); wool = 1.0; }
  else {
    // cape: slate feathers above, cream below with the dusky rim of the bird's wing
    float s = abs(vAux.z), v = vAux.w, f = fract(s * 16.0), w = fwidth(s * 16.0), line = (1.0 - smoothstep(0.0, 0.10 + w, min(f, 1.0 - f))) * smoothstep(0.35, 0.8, v) * smoothstep(0.1, 0.2, s) * (1.0 - smoothstep(0.3, 0.9, w));
    float covert = smoothstep(0.03, 0.0, abs(v - 0.42 - 0.03 * sin(s * 100.5))) * smoothstep(0.12, 0.2, s) * fine;
    vec3 top = mix(SLATE * 0.92, vec3(0.078, 0.066, 0.056), 0.55 * grain + 0.3 * v) * (1.0 - 0.45 * line) * (1.0 - 0.35 * covert);
    float rim = max(smoothstep(0.17, 0.05, v), max(smoothstep(0.70, 0.95, v), smoothstep(0.78, 0.97, s))) * smoothstep(0.06, 0.16, s);
    vec3 low = mix(CREAM * (0.9 + 0.2 * grain), SLATE * 2.4, rim * 0.86) * (1.0 - 0.16 * line);
    alb = under ? low : top; wool = 0.8; thin = under ? 0.16 : 0.05; ao = under ? mix(0.62, 1.0, smoothstep(0.04, 0.3, s)) : 1.0;
  }
  gAir = uAirHere;
  float alt = uCamAlt + vRel.y, sh = terrainShadow(vRel, alt) * cloudShadow(vRel) * objectShadow(vRel, vec3(0.0));
  if (m < 9.5 && uSunLocal.y > 0.05) {
    // the spread cape keeps the sun off the rider
    vec3 q = vPos + uSunLocal * max(0.60 - vPos.y, 0.0) / uSunLocal.y; float s = abs(q.x) / SPAN, e = 0.03 + 0.12 * max(0.60 - vPos.y, 0.0);
    sh *= 1.0 - 0.85 * smoothstep(0.62, 0.40, vPos.y) * smoothstep(lead(s) - e, lead(s) + e, q.z) * smoothstep(rear(s) + e, rear(s) - e, q.z) * smoothstep(1.0, 0.95, s);
  }
  vec3 sun = sunAt(alt), E = sun * sh; float raw = dot(n, uSunDir), nl = max(raw, 0.0), nv = max(dot(n, V), 0.03); nl = mix(nl, pow(max((raw + 0.3) / 1.3, 0.0), 2.0) * 0.92, wool);
  vec3 up = skyIrradiance(vec3(0.0, 1.0, 0.0)), land = vec3(0.075, 0.08, 0.055) * (sun * gAir.x * max(uSunDir.y, 0.0) * 0.8 + up);
  vec3 c = alb / PI * (E * nl * mix(0.35, 1.0, ao) + (skyIrradiance(n) + land * (0.5 - 0.5 * n.y)) * ao + sun * sh * max(-raw, 0.0) * thin);
  c += alb / PI * skyIrradiance(n) * wool * pow(1.0 - nv, 3.0) * 0.8 * ao;                       // nap of the wool against the sky
  vec3 H = normalize(uSunDir + V), tint = metal > 0.5 ? vec3(0.95, 0.52, 0.32) : vec3(f0); float a = rough * rough, a2 = a * a, nh = max(dot(n, H), 0.0), d = nh * nh * (a2 - 1.0) + 1.0, k = a * 0.5;
  float fr = pow(1.0 - max(dot(H, V), 0.0), 5.0), fv = pow(1.0 - nv, 5.0); vec3 F = tint + (1.0 - tint) * fr;
  c += min(a2 / (PI * d * d) * 0.25 / ((max(raw, 0.0) * (1.0 - k) + k) * (nv * (1.0 - k) + k)), 14.0) * F * E * max(raw, 0.0) * (1.0 - 0.8 * wool);
  vec3 r = reflect(-V, n), env = mix(land / PI, skyRadiance(vec3(r.x, max(r.y, 0.02), r.z)), smoothstep(-0.25, 0.25, r.y));
  c += env * (tint + (max(vec3(1.0 - rough), tint) - tint) * fv) * ao * (1.0 - 0.6 * rough) * (1.0 - 0.8 * wool);
  fragColor = vec4(applyAir(c, vRel, alt), 2.0);                                             // in front of the clouds, see Clouds.render
}`;

const UP = new Vector3(0, 1, 0);
const SIDE = new Vector3(1, 0, 0);
const at = (v: readonly [number, number, number]) => new Vector3(...v);
const mix = (a: number, b: number, k: number) => a + (b - a) * k;

/** Draws Yelkovan: a skinned body, a cape and a scarf bent in the shader. */
export class Figure {
  readonly group = new Group();
  private readonly near: Mesh;
  private readonly far: Mesh;
  private readonly bones = Array.from({ length: 5 }, () => new Matrix4());
  private readonly wing = [new Vector4(), new Vector4()];
  private readonly flutter = new Vector3(0, 1, 1);
  private readonly lag = { x: 0, y: 0 };
  private readonly sunLocal = new Vector3();
  private readonly q = new Quaternion();
  private readonly m = new Matrix4();

  constructor(shared: Record<string, IUniform>, shapes: Pick<Shapes, 'near' | 'far'>) {
    const uniforms: Record<string, IUniform> = { ...shared, uBones: { value: this.bones }, uWing: { value: this.wing }, uFlutter: { value: this.flutter }, uLag: { value: this.lag }, uSunLocal: { value: this.sunLocal } };
    const paint = (vertexShader: string) => new RawShaderMaterial({ glslVersion: GLSL3, uniforms, vertexShader: PRECISION + vertexShader, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + FS, side: DoubleSide });
    const add = (g: BufferGeometry, m: RawShaderMaterial) => {
      const mesh = new Mesh(g, m);
      mesh.frustumCulled = false;
      this.group.add(mesh);
      return mesh;
    };
    const body = paint(BODY_VS);
    const solid = (s: Shape) => {
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(s.position, 3));
      g.setAttribute('normal', new BufferAttribute(s.normal, 3));
      g.setAttribute('aux', new BufferAttribute(s.aux, 4));
      g.setAttribute('skin', new BufferAttribute(s.skin, 3));
      g.setIndex(new BufferAttribute(s.index, 1));
      return g;
    };
    this.near = add(solid(shapes.near), body);
    this.far = add(solid(shapes.far), body);
    const flat = (across: number, along: number, copies = 1) => {
      const one = sheet(across, along);
      const n = one.position.length / 3;
      const position = new Float32Array(one.position.length * copies);
      const index = new Uint32Array(one.index.length * copies);
      for (let c = 0; c < copies; c++) {
        position.set(one.position, c * one.position.length);
        for (let i = 0; i < n; i++) position[(c * n + i) * 3 + 2] = c;
        one.index.forEach((v, i) => (index[c * one.index.length + i] = v + c * n));
      }
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(position, 3));
      g.setIndex(new BufferAttribute(index, 1));
      return g;
    };
    add(flat(132, 14), paint(CAPE_VS));
    add(flat(3, 46, 2), paint(SCARF_VS));
    this.group.rotation.order = 'YXZ';
    this.group.visible = false;
  }

  /** eye: the camera in world metres. */
  update(dt: number, s: FlightState, p: Pose, eye: Vector3, sun: Vector3): void {
    const g = this.group;
    g.position.set(s.x - eye.x, s.y - eye.y, s.z - eye.z);
    g.rotation.set(s.pitch, -s.heading, -s.bank, 'YXZ');
    const near = g.position.length() < 70;
    this.near.visible = near;
    this.far.visible = !near;
    this.sunLocal.copy(sun).applyQuaternion(this.q.copy(g.quaternion).invert());
    const v = Math.hypot(s.vx, s.vy, s.vz);
    this.flutter.x = (this.flutter.x + dt * (9 + 7 * Math.min(1, v / 90))) % (Math.PI * 2000);
    this.flutter.y = 0.55 + 0.45 * Math.min(1, v / 80);
    const k = 1 - Math.exp(-dt * 5);
    this.lag.x += (Math.max(-1, Math.min(1, -s.yawRate * 0.9 * Math.cos(s.bank))) - this.lag.x) * k;
    this.lag.y += (Math.max(-0.8, Math.min(0.8, -s.pitchRate * 0.7 - Math.max(0, 25 - v) * 0.03)) - this.lag.y) * k;
    this.wings(s, p);
    this.skeleton(p);
  }

  private wings(s: FlightState, p: Pose): void {
    const beat = p.beat * Math.PI * 2;
    const lift = Math.sin(beat) * p.flap;
    const tip = Math.sin(beat - 1.15) * p.flap;
    const load = Math.min(0.16, Math.abs(Math.tan(s.bank)) * 0.05);
    const glide = [0.13 + load + 0.5 * lift, -0.1 + load + 0.5 * tip, 0.42 * p.sweep, 0.62 * p.sweep];
    // the greeting: the wings close in the bow, then open wide
    const closed = [-0.12, -0.42, 0.62, 0.5];
    const wide = [0.42, 0.24, -0.1, 0];
    const held = glide.map((a, i) => mix(mix(a, closed[i], p.bow), wide[i], p.open));
    this.wing[0].fromArray(held);
    this.wing[1].fromArray(held);
    this.wing[1].x += 0.14 * p.open; // the greeting hand lifts its wing higher
  }

  /** Turns the pose into one matrix per moving part. */
  private skeleton(p: Pose): void {
    const [, chest, head, upper, fore] = this.bones;
    const { waist, neck, shoulder, elbow, hand } = JOINT;
    const around = (out: Matrix4, j: readonly [number, number, number], q: Quaternion) => out.makeTranslation(...j).multiply(this.m.makeRotationFromQuaternion(q)).multiply(this.m.makeTranslation(-j[0], -j[1], -j[2]));
    const turn = (yaw: number, pitch: number, out = new Quaternion()) => out.setFromAxisAngle(UP, -yaw).multiply(new Quaternion().setFromAxisAngle(SIDE, pitch));
    // sits up to greet, bows
    const twist = 0.12 * p.lookYaw * (1 - p.turn) + 0.1 * p.open;
    const lean = 0.3 * p.turn - 0.5 * p.bow;
    around(chest, waist, turn(twist, lean));
    const yaw = Math.max(-1.25, Math.min(1.25, p.lookYaw - twist));
    head.copy(chest).multiply(around(new Matrix4(), neck, turn(yaw, p.lookPitch * 0.8 - lean * 0.8 - 0.36 * p.bow)));

    // the right arm: hand on the reed, on the heart, or held out
    const rest = at(hand);
    const heart = new Vector3(-0.015, 0.475, -0.335).applyMatrix4(chest);
    const wide = new Vector3(0.62, 0.84, -0.4).applyMatrix4(chest);
    const t = rest.lerp(heart, p.bow * (1 - p.open)).lerp(wide, p.open);
    const root = at(shoulder).applyMatrix4(chest);
    const a = at(elbow).distanceTo(at(shoulder));
    const b = at(hand).distanceTo(at(elbow));
    const dir = t.clone().sub(root);
    const d = Math.min(dir.length(), (a + b) * 0.999);
    dir.normalize();
    const along = (a * a - b * b + d * d) / (2 * d);
    const out = Math.sqrt(Math.max(0, a * a - along * along));
    // the elbow points down and outwards
    const pole = new Vector3(0.75, -0.6, 0.25).applyQuaternion(this.q.setFromRotationMatrix(chest));
    pole.addScaledVector(dir, -pole.dot(dir)).normalize();
    const joint = root.clone().addScaledVector(dir, along).addScaledVector(pole, out);
    const reach = root.clone().addScaledVector(dir, d);
    const bone = (m: Matrix4, from: readonly [number, number, number], to: readonly [number, number, number], start: Vector3, end: Vector3) => {
      const q = this.q.setFromUnitVectors(at(to).sub(at(from)).normalize(), end.clone().sub(start).normalize());
      m.makeTranslation(start.x, start.y, start.z).multiply(this.m.makeRotationFromQuaternion(q)).multiply(this.m.makeTranslation(-from[0], -from[1], -from[2]));
    };
    bone(upper, shoulder, elbow, root, joint);
    bone(fore, elbow, hand, joint, reach);
  }
}
