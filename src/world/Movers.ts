import { BufferAttribute, BufferGeometry, DoubleSide, DynamicDrawUsage, FrontSide, GLSL3, Group, InstancedBufferAttribute, InstancedBufferGeometry, Mesh, RawShaderMaterial, Sphere, Vector3, type IUniform, type Matrix4 } from 'three';
import { PRECISION } from '../gfx/fullscreen.ts';
import { AIR_GLSL } from '../sky/air.glsl.ts';
import { ATMO_MEDIUM, ATMO_SURFACE } from '../sky/atmosphere.glsl.ts';
import { OBJECT_SHADOW_GLSL } from '../sky/ObjectShadow.ts';
import { SHADOW_GLSL } from '../sky/TerrainShadow.ts';
import { cable, FLEE, flight, round, type Flock, type Spot } from './paths.ts';

/** What stands in landmarks.json (pipeline/landmarks.py): places of everything that moves, in world metres. */
export interface Landmarks {
  /** x, top, z, length, height */
  flags: number[][];
  /** x, y, z of the ring of a windsock */
  socks?: number[][];
  /** x, z, y, x, z, y of both ends of the rope, sag, half the distance of the two ropes */
  lift?: number[][];
  /** x, y, z, height of the hub, rotor, phase */
  turbines?: number[][];
  /** x, z, kind, birds, radius, height above the water */
  flocks?: number[][];
  /** x, z, water, radius and height of their round, kind (1 ducks, 4 pelicans); then places of the birds from the middle */
  rafts?: { at: number[]; birds: number[][] }[];
  /** x, y, z, heading, size */
  buffalo?: number[][];
  horses?: number[][];
  waders?: number[][];
  swamphens?: number[][];
}

const PLACE = /* glsl */ `
in vec3 position; in vec4 shape, tint;                // normal, part; colour, kind
in vec4 iPlace, iTurn, iLook;                         // place from the camera and size; heading, pitch, bank, phase; colour, amount
uniform vec3 uCam; uniform vec4 uForm; uniform float uCurv, uPixel;
vec2 spin(vec2 p, float a) { float c = cos(a), s = sin(a); return vec2(p.x * c - p.y * s, p.x * s + p.y * c); }
void place(out vec3 p, out vec3 n) {
  p = position; n = shape.xyz / 127.0; float w = shape.w / 127.0, k = iLook.w;
#if MODE == 1
  // wings bend at the shoulder and at the wrist; k > 0: how strongly they beat, k < 0: how far they are folded
  if (w > 0.5) {
    float sd = p.x < 0.0 ? -1.0 : 1.0, root = uForm.x * 0.06, s = max(abs(p.x) - root, 0.0), mid = uForm.x * 0.42, beat = max(k, 0.0), a = 0.12 + beat * 0.62 * sin(iTurn.w), b = a - 0.16 + beat * 0.5 * sin(iTurn.w - 1.15);
    if (k < 0.0) { p.x = sd * (root + s * mix(1.0, 0.09, -k)); p.z += s * 0.55 * -k; p.y -= uForm.x * 0.04 * -k; }
    else { p.x = sd * (root + cos(a) * min(s, mid) + cos(b) * max(s - mid, 0.0)); p.y += sin(a) * min(s, mid) + sin(b) * max(s - mid, 0.0); n.xy = spin(n.xy, sd * (s > mid ? b : a)); }
  }
#elif MODE == 2
  float a = k * w; p.zy = spin(p.zy - uForm.yz, a) + uForm.yz; n.zy = spin(n.zy, a);      // the head goes down to graze
#elif MODE == 3
  if (w > 0.9) { p.xy = spin(p.xy - vec2(0.0, uForm.x), iTurn.w) + vec2(0.0, uForm.x); n.xy = spin(n.xy, iTurn.w); }
#endif
  float far = length(iPlace.xyz), size = iPlace.w * clamp(far * uPixel * 1.5 / uForm.w, 1.0, 2.2);      // never much smaller than a pixel
  p *= size; float c, s;
  c = cos(iTurn.z); s = sin(iTurn.z); p.xy = vec2(p.x * c + p.y * s, p.y * c - p.x * s); n.xy = vec2(n.x * c + n.y * s, n.y * c - n.x * s);
  c = cos(iTurn.y); s = sin(iTurn.y); p.yz = vec2(p.y * c - p.z * s, p.y * s + p.z * c); n.yz = vec2(n.y * c - n.z * s, n.y * s + n.z * c);
  c = cos(iTurn.x); s = sin(iTurn.x); p.xz = vec2(p.x * c - p.z * s, p.x * s + p.z * c); n.xz = vec2(n.x * c - n.z * s, n.x * s + n.z * c);
  p += iPlace.xyz; p.y -= dot(iPlace.xz, iPlace.xz) * uCurv;
}`;

/** Flags and windsocks: position.xy runs from the mast to the free end and from top to bottom, or round the sock. */
const CLOTH = /* glsl */ `
in vec3 position; in vec4 iPlace, iTurn, iLook;       // place from the camera and length; direction, droop, unrest, phase; height, 1 sock, night light
uniform vec3 uCam; uniform float uCurv;
vec3 cloth(vec2 q) {
  float w = iPlace.w, h = iLook.x, c = cos(iTurn.x), s = sin(iTurn.x); vec3 l;       // along, up, across
  if (iLook.y > 0.5) {
    float a = 0.0, x = 0.0, y = 0.0, ds = q.x / 8.0; for (int i = 0; i < 8; i++) { a = iTurn.y * smoothstep(0.0, 0.3, (float(i) + 0.5) * ds); x += cos(a) * ds; y -= sin(a) * ds; }
    float r = mix(0.5, 0.26, q.x) * h * (1.0 + 0.10 * iTurn.z * sin(q.x * 17.0 - iTurn.w * 2.0)), t = q.y * 6.2831853; a = iTurn.y * smoothstep(0.0, 0.3, q.x);
    l = vec3(x * w + sin(a) * r * sin(t), y * w + cos(a) * r * sin(t), r * cos(t) + 0.10 * w * q.x * iTurn.z * sin(iTurn.w - q.x * 4.0));
  } else {
    // threads along the mast stay upright while the cloth sinks, so a tired flag hangs in folds
    float d = iTurn.y, u = q.x, k = 1.0 - u, a = (0.052 + 0.075 * sin(d)) * w * (1.0 - k * k) * mix(0.35, 1.0, iTurn.z), f = u * mix(9.0, 15.0, sin(d));
    float wave = sin(f - iTurn.w + q.y * 1.3) + 0.42 * sin(f * 1.9 - iTurn.w * 1.63 - q.y * 2.1 + 1.0) + 0.2 * sin(f * 3.3 - iTurn.w * 2.4 + q.y * 4.0);
    l = vec3(u * w * cos(d) * 0.985, -q.y * h * mix(1.0, 0.985, u) - u * w * sin(d) * mix(1.0, 0.82, q.y) + 0.012 * w * u * sin(f * 0.7 - iTurn.w * 0.8), a * wave);
  }
  return vec3(l.x * s + l.z * c, l.y, -l.x * c + l.z * s);
}
void place(out vec3 p, out vec3 n) {
  const float e = 0.004; vec2 q = position.xy; q.x = clamp(q.x, e, 1.0 - e); p = cloth(position.xy); n = normalize(cross(cloth(q + vec2(e, 0.0)) - cloth(q - vec2(e, 0.0)), cloth(q + vec2(0.0, e)) - cloth(q - vec2(0.0, e))));
  p += iPlace.xyz; p.y -= dot(p.xz, p.xz) * uCurv;
}`;

const DRAW = /* glsl */ `
uniform mat4 viewMatrix, projectionMatrix; out vec3 vRel, vN; out vec4 vCol, vAir; out vec2 vUv; flat out vec4 vKind;
void main() {
  vec3 p, n; place(p, n); vRel = p; vN = n; vAir = airAt(p, p.y + uCam.y);
#ifdef CLOTHING
  vUv = position.xy; vCol = vec4(1.0); vKind = vec4(100.0 + iLook.y, iPlace.w / iLook.x, iLook.z, 0.0);
#else
  vUv = vec2(0.0); vCol = vec4(tint.rgb * tint.rgb / 65025.0 * iLook.rgb, shape.w / 127.0); vKind = vec4(tint.a, 0.0, 0.0, 0.0);
#endif
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const CAST = /* glsl */ `uniform mat4 uShadowVP; void main() { vec3 p, n; place(p, n); gl_Position = uShadowVP * vec4(p, 1.0); }`;
const DEPTH_FS = 'layout(location = 0) out vec4 o; void main() { o = vec4(1.0); }';

const FS = /* glsl */ `
layout(location = 0) out vec4 fragColor;
in vec3 vRel, vN; in vec4 vCol, vAir; in vec2 vUv; flat in vec4 vKind; uniform float uNight;
float edge(float d) { float w = max(fwidth(d), 1e-5); return smoothstep(w * 0.5, -w * 0.5, d); }
// Star with one point towards the crescent; distance from its edge in units of its outer radius.
float star(vec2 p) { float a = atan(p.y, -p.x), k = 1.2566371; a = abs(mod(a + k * 0.5, k) - k * 0.5); vec2 q = length(p) * vec2(cos(a), sin(a)); return dot(q - vec2(1.0, 0.0), vec2(0.3090170, 0.9510565)); }
void main() {
  gAir = vAir; float dist = length(vRel), alt = vRel.y + uCamAlt; vec3 V = normalize(-vRel), n = normalize(vN), alb = vCol.rgb; float thin = 0.0, glass = 0.0, flood = 0.0;
#ifdef CLOTHING
  if (dot(n, V) < 0.0) n = -n;
  if (vKind.x > 100.5) alb = mod(floor(vUv.x * 5.0), 2.0) < 0.5 ? vec3(0.78, 0.17, 0.02) : vec3(0.72);
  else {
    // proportions of the Turkish Flag Law (no. 2893), in heights of the flag from the mast
    vec2 q = vec2(vUv.x * vKind.y, 0.5 - vUv.y); float hem = 1.0 / 30.0;
    float white = max(edge(q.x - hem), max(edge(max(length(q - vec2(hem + 0.5, 0.0)) - 0.25, 0.2 - length(q - vec2(hem + 0.5625, 0.0)))), edge(star((q - vec2(hem + 0.8208, 0.0)) / 0.125) * 0.125)));
    alb = mix(vec3(0.60, 0.006, 0.012), vec3(0.78), white);
  }
  thin = 0.42; flood = vKind.z;
#else
  if (vKind.x > 5.5 && vKind.x < 6.5) glass = 1.0;
  if (vCol.a > 0.5) thin = 0.22;
#endif
  float sh = terrainShadow(vRel, alt) * cloudShadow(vRel) * objectShadow(vRel, n); vec3 sun = sunAt(alt), E = sun * sh; float nl = dot(n, uSunDir); sun *= gAir.x;
  vec3 up = skyIrradiance(vec3(0.0, 1.0, 0.0)), bounce = vec3(0.12, 0.115, 0.09) * (sun * max(uSunDir.y, 0.0) * 0.6 + up) * (0.5 - 0.5 * n.y);
  vec3 c = alb / PI * (E * (max(nl, 0.0) * (1.0 - thin) + max(-nl, 0.0) * thin) + skyIrradiance(n) + bounce);
  if (glass > 0.5) { vec3 r = reflect(-V, n); float f = pow(1.0 - max(dot(n, V), 0.0), 5.0); c = c * 0.6 + mix(vec3(0.12, 0.115, 0.09) / PI * (sun * max(uSunDir.y, 0.0) * 0.6 + up), skyRadiance(normalize(vec3(r.x, abs(r.y) + 0.002, r.z))), smoothstep(-0.07, 0.07, r.y)) * (0.08 + 0.9 * f) + vec3(1.0, 0.72, 0.45) * uNight * 0.006; }
  c += alb / PI * vec3(1.0, 0.87, 0.68) * uNight * 0.03 * flood;
  fragColor = vec4(applyAir(c, vRel, alt), 1.0);
}`;

/** mode: 0 rigid, 1 bird, 2 grazing animal, 3 turbine; form: half span or height of the hub, pivot of the head (back, up), length; range in metres. */
const MODELS: Record<string, { mode: number; form: [number, number, number, number]; range: number; cast: boolean }> = {
  stork: { mode: 1, form: [1.02, 0, 0, 1.6], range: 2400, cast: true },
  heron: { mode: 1, form: [0.8, 0, 0, 1.2], range: 1800, cast: true },
  duck: { mode: 1, form: [0.46, 0, 0, 0.7], range: 1500, cast: true },
  gull: { mode: 1, form: [0.66, 0, 0, 0.9], range: 1500, cast: true },
  pelican: { mode: 1, form: [1.55, 0, 0, 2.4], range: 3000, cast: true },
  swimmer: { mode: 0, form: [1, 0, 0, 1.2], range: 1800, cast: true },
  swamphen: { mode: 2, form: [0, -0.14, 0.34, 0.35], range: 500, cast: true },
  wader: { mode: 2, form: [0, -0.13, 0.56, 0.5], range: 900, cast: true },
  buffalo: { mode: 2, form: [0, -0.72, 1.08, 1.5], range: 2600, cast: true },
  horse: { mode: 2, form: [0, -0.5, 1.16, 1.4], range: 2600, cast: true },
  cabin: { mode: 0, form: [1, 0, 0, 1.8], range: 6000, cast: true },
  turbine: { mode: 3, form: [80, 0, 0, 3], range: 60000, cast: true },
};
const COATS = [[0.42, 0.20, 0.09], [0.30, 0.13, 0.06], [0.55, 0.32, 0.16], [0.16, 0.10, 0.075], [0.80, 0.78, 0.74], [0.36, 0.17, 0.08]];
const PLUMES = [[1, 1, 1], [1, 1, 1], [0.40, 0.44, 0.50], [0.34, 0.24, 0.23], [1, 0.98, 0.94]];

/** All copies of one model. */
class Herd {
  readonly mesh: Mesh<InstancedBufferGeometry, RawShaderMaterial>;
  readonly shade: Mesh<InstancedBufferGeometry, RawShaderMaterial>;
  count = 0;
  private readonly a: InstancedBufferAttribute[];

  constructor(base: BufferGeometry, readonly room: number, draw: RawShaderMaterial, cast: RawShaderMaterial, readonly range: number) {
    const g = new InstancedBufferGeometry();
    g.setIndex(base.index);
    for (const [name, a] of Object.entries(base.attributes)) g.setAttribute(name, a);
    this.a = ['iPlace', 'iTurn', 'iLook'].map((name) => {
      const a = new InstancedBufferAttribute(new Float32Array(room * 4), 4).setUsage(DynamicDrawUsage) as InstancedBufferAttribute;
      g.setAttribute(name, a);
      return a;
    });
    g.instanceCount = 0;
    g.boundingSphere = new Sphere(new Vector3(), 1e9);
    this.mesh = new Mesh(g, draw);
    this.shade = new Mesh(g, cast);
    for (const m of [this.mesh, this.shade]) {
      m.frustumCulled = false;
      m.matrixAutoUpdate = false;
      m.visible = false;
    }
    this.mesh.renderOrder = 0.35;
  }

  /** x, y, z from the camera. */
  put(x: number, y: number, z: number, size: number, heading: number, pitch: number, bank: number, phase: number, r: number, g: number, b: number, amount: number): void {
    if (this.count >= this.room) return;
    const i = 4 * this.count++;
    const [p, t, l] = this.a.map((a) => a.array as Float32Array);
    p[i] = x; p[i + 1] = y; p[i + 2] = z; p[i + 3] = size;
    t[i] = heading; t[i + 1] = pitch; t[i + 2] = bank; t[i + 3] = phase;
    l[i] = r; l[i + 1] = g; l[i + 2] = b; l[i + 3] = amount;
  }

  begin(): void {
    this.count = 0;
  }

  end(): void {
    const on = this.count > 0;
    this.mesh.visible = this.shade.visible = on;
    this.mesh.geometry.instanceCount = this.count;
    if (!on) return;
    for (const a of this.a) {
      a.clearUpdateRanges();
      a.addUpdateRange(0, this.count * 4);
      a.needsUpdate = true;
    }
  }
}

export interface MoverModel {
  position: Float32Array;
  /** normal, part (x127) */
  shape: Int8Array;
  /** colour, kind */
  tint: Uint8Array;
  index: Uint16Array;
}

/** Reads movers.bin (pipeline/movers.py, pack). */
export function readMovers(buf: ArrayBuffer): Record<string, MoverModel> {
  const n = new DataView(buf).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Record<string, { v: number; i: number; at: number }>;
  return Object.fromEntries(Object.entries(head).map(([name, { v, i, at }]) => {
    const o = 4 + n + at;
    return [name, { position: new Float32Array(buf, o, v * 3), shape: new Int8Array(buf, o + v * 12, v * 4), tint: new Uint8Array(buf, o + v * 16, v * 4), index: new Uint16Array(buf, o + v * 20, i) }];
  }));
}

/** How far a cloth sinks below the horizontal, radians. weight: N/m2, hold: force of the wind on it per dynamic pressure. */
export function droop(wind: number, weight: number, hold: number): number {
  return Math.atan2(weight, 0.6125 * wind * wind * hold);
}

/** Flags in the wind, the cable car, birds and animals of the delta, wind turbines. */
export class Movers {
  readonly group = new Group();
  readonly shadowGroup = new Group();
  private readonly herds = new Map<string, Herd>();
  private cloth: Herd | null = null;
  private data: Landmarks = { flags: [] };
  private flocks: Flock[] = [];
  private readonly phase: number[] = [];
  private readonly pixel: IUniform<number> = { value: 0.001 };
  private time = 0;
  private spin = 0;
  /** Birds on the wing keep clear of the rider: from this distance they give way, metres. */
  private readonly shy = 26;
  private readonly spot: Spot = { x: 0, y: 0, z: 0, heading: 0, pitch: 0, bank: 0, beat: 0, phase: 0 };

  constructor(private readonly base: string, private readonly shared: Record<string, IUniform>, private readonly shadowVP: Matrix4) {}

  async init(): Promise<void> {
    const [a, b] = await Promise.all([fetch(`${this.base}landmarks.json`), fetch(`${this.base}s/movers.bin`)]);
    if (!a.ok || !b.ok || !b.body) return;
    this.fill((await a.json()) as Landmarks, readMovers(await new Response(b.body.pipeThrough(new DecompressionStream('deflate'))).arrayBuffer()));
  }

  fill(data: Landmarks, models: Record<string, MoverModel>): void {
    this.data = data;
    this.flocks = [
      ...(data.flocks ?? []).map(([x, z, kind, n, radius, height], i): Flock => ({ x, z, y: 0, kind, n, radius, height, seed: i + 1, birds: null, since: -1, side: 1, away: 0 })),
      ...(data.rafts ?? []).map(({ at: [x, z, y, radius, height, kind = 1], birds }, i): Flock => ({ x, z, y, kind, n: birds.length, radius, height, seed: 100 + i, birds, since: -1, side: 1, away: 0 })),
    ];
    const of = (kind: number) => this.flocks.reduce((s, f) => s + (f.kind === kind ? f.n : 0), 0);
    const room: Record<string, number> = { stork: of(0), duck: of(1), heron: of(2), gull: of(3), pelican: of(4), swimmer: of(4), swamphen: data.swamphens?.length ?? 0, wader: data.waders?.length ?? 0, buffalo: data.buffalo?.length ?? 0, horse: data.horses?.length ?? 0, cabin: 6 * (data.lift?.length ?? 0), turbine: data.turbines?.length ?? 0 };
    for (const [name, n] of Object.entries(room)) {
      const m = models[name];
      const k = MODELS[name];
      if (!n || !m) continue;
      const g = new BufferGeometry();
      g.setAttribute('position', new BufferAttribute(m.position, 3));
      g.setAttribute('shape', new BufferAttribute(m.shape, 4));
      g.setAttribute('tint', new BufferAttribute(m.tint, 4));
      g.setIndex(new BufferAttribute(m.index, 1));
      this.herds.set(name, this.add(g, n, PLACE, { MODE: k.mode }, { uForm: { value: k.form } }, k.range));
    }
    const hangs = data.flags.length + (data.socks?.length ?? 0);
    if (hangs) {
      const g = new BufferGeometry();
      const [U, V] = [44, 20];
      const p: number[] = [];
      const idx: number[] = [];
      for (let j = 0; j <= V; j++) for (let i = 0; i <= U; i++) p.push(i / U, j / V, 0);
      for (let j = 0; j < V; j++) for (let i = 0; i < U; i++) { const o = j * (U + 1) + i; idx.push(o, o + 1, o + U + 1, o + 1, o + U + 2, o + U + 1); }
      g.setAttribute('position', new BufferAttribute(new Float32Array(p), 3));
      g.setIndex(idx);
      this.cloth = this.add(g, hangs, CLOTH, { CLOTHING: 1 }, {}, 60000);
    }
    this.phase.push(...new Array<number>(hangs).fill(0).map((_, i) => i * 1.7));
  }

  private add(g: BufferGeometry, n: number, place: string, defines: Record<string, number>, own: Record<string, IUniform>, range: number): Herd {
    const { shared } = this;
    const thin = 'CLOTHING' in defines;
    const uniforms = { ...shared, uPixel: this.pixel, ...own };
    const draw = new RawShaderMaterial({ glslVersion: GLSL3, uniforms, defines, vertexShader: PRECISION + AIR_GLSL + place + DRAW, fragmentShader: PRECISION + ATMO_MEDIUM + ATMO_SURFACE + SHADOW_GLSL + OBJECT_SHADOW_GLSL + FS, side: thin ? DoubleSide : FrontSide });
    const cast = new RawShaderMaterial({ glslVersion: GLSL3, uniforms: { uCam: shared.uCam, uCurv: shared.uCurv, uPixel: this.pixel, uShadowVP: { value: this.shadowVP }, ...own }, defines, vertexShader: PRECISION + place + CAST, fragmentShader: PRECISION + DEPTH_FS, side: DoubleSide, colorWrite: false });
    const h = new Herd(g, n, draw, cast, range);
    this.group.add(h.mesh);
    this.shadowGroup.add(h.shade);
    return h;
  }

  /** wind: m/s towards east and north, near the ground and high above; pixel: width of a pixel at one metre. */
  update(dt: number, cam: Vector3, wind: { windE: number; windN: number; aloftE: number; aloftN: number }, pixel: number, ground: (x: number, z: number) => number): void {
    this.time += dt;
    this.pixel.value = pixel;
    const t = this.time;
    for (const h of this.herds.values()) h.begin();
    this.cloth?.begin();
    const d = this.data;
    const near = (x: number, z: number, range: number) => Math.abs(x - cam.x) < range && Math.abs(z - cam.z) < range && Math.hypot(x - cam.x, z - cam.z) < range;

    // Flags and windsocks. The wind grows with height; gusts pass slowly.
    const speed = Math.hypot(wind.windE, wind.windN);
    const to = Math.atan2(wind.windE, wind.windN);
    if (this.cloth) {
      [...d.flags, ...(d.socks ?? [])].forEach((f, i) => {
        const sock = i >= d.flags.length;
        const [x, y, z] = f;
        const [w, h] = sock ? [3.6, 0.9] : [f[3], f[4]];
        const v = Math.max(0.3, speed * (Math.max(2, y - Math.max(0, ground(x, z))) / 10) ** 0.16) * (1 + 0.2 * Math.sin(t * 0.31 + i * 2) + 0.12 * Math.sin(t * 0.83 + i));
        this.phase[i] = (this.phase[i] + (dt * v * 0.72 * 9) / (sock ? 6 : w)) % 1000;
        if (!near(x, z, Math.min(60000, 700 * w))) return;
        const sink = sock ? Math.min(1.5, droop(v, 3.0, 0.32)) : Math.min(1.36, droop(v, 1.9, 0.30));
        this.cloth!.put(x - cam.x, y - cam.y, z - cam.z, w, to + 0.16 * Math.sin(t * 0.23 + i * 3), sink, Math.min(1, v / 7), this.phase[i], h, sock ? 1 : 0, w > 20 ? 1 : 0, 0);
      });
      this.cloth.end();
    }

    // Wind turbines: up to 13 turns a minute, blades turned into the wind.
    const high = 0.35 * speed + 0.55 * Math.hypot(wind.aloftE, wind.aloftN);
    this.spin = (this.spin + (dt * 2 * Math.PI * (high < 2.5 ? 0 : Math.min(13, high * 1.3))) / 60) % (2 * Math.PI);
    const from = Math.atan2(-(wind.windE + wind.aloftE), -(wind.windN + wind.aloftN));
    const mills = this.herds.get('turbine');
    if (mills) for (const [x, y, z, , , k] of d.turbines!) if (near(x, z, mills.range)) mills.put(x - cam.x, y - cam.y, z - cam.z, 1, from + (k - 0.5) * 0.2, 0, 0, this.spin + k * 6.28, 1, 1, 1, 0);

    const cabins = this.herds.get('cabin');
    if (cabins) for (const l of d.lift!) if (near(l[0], l[1], cabins.range)) {
      const heading = Math.atan2(l[3] - l[0], -(l[4] - l[1]));
      for (const c of cable(l, t)) cabins.put(c.x - cam.x, c.y - cam.y, c.z - cam.z, 1, heading, 0, 0.02 * Math.sin(t * 1.3 + c.x) * Math.min(3, speed / 4), 0, 1, 1, 1, 0);
    }

    // Animals: heads go down to graze and come up to look round.
    const graze = (name: string, list: number[][] | undefined, low: number, coats: number[][] | null) => {
      const h = this.herds.get(name);
      if (h) list!.forEach(([x, y, z, heading, size], i) => {
        if (!near(x, z, h.range)) return;
        const c = coats ? coats[(i * 7 + (i >> 2)) % coats.length] : [1, 1, 1];
        const s = Math.sin(t * 0.11 + i * 2.4) + 0.6 * Math.sin(t * 0.27 + i * 1.1);
        h.put(x - cam.x, y - cam.y, z - cam.z, size, (heading * Math.PI) / 180 + 0.12 * Math.sin(t * 0.09 + i), 0, 0, 0, c[0], c[1], c[2], low * Math.min(1, Math.max(0, 0.75 + s)) + 0.03 * Math.sin(t * 2.2 + i));
      });
    };
    graze('buffalo', d.buffalo, 0.75, null);
    graze('horse', d.horses, 1.55, COATS);
    graze('wader', d.waders, 0.8, PLUMES);
    graze('swamphen', d.swamphens, 1.5, null);

    const kinds = ['stork', 'duck', 'heron', 'gull', 'pelican'].map((n) => this.herds.get(n));
    const afloat = this.herds.get('swimmer');
    const s = this.spot;
    for (const f of this.flocks) {
      const h = kinds[f.kind];
      if (!h) continue;
      const away = Math.hypot(f.x - cam.x, f.z - cam.z);
      if (f.birds) {
        // Resting birds take wing when someone comes close, fly a round and settle again.
        if (f.since >= 0 && (f.since += dt) > round(f)) f.since = -1;
        if (f.since < 0 && Math.hypot(away, cam.y - f.y) < FLEE[f.kind]) {
          f.since = 0;
          f.away = Math.atan2(f.x - cam.x, f.z - cam.z);
          f.side = Math.sin(t * 7) < 0 ? -1 : 1;
        }
      }
      if (away > h.range + f.radius * 2) continue;
      for (let i = 0; i < f.n; i++) {
        flight(f, i, t, s);
        let [x, y, z] = [s.x - cam.x, s.y - cam.y, s.z - cam.z];
        const r = Math.hypot(x, y, z);
        if (r > h.range) continue;
        if (r < this.shy && s.beat >= 0) { const k = 1 + (0.55 * (this.shy - r)) / Math.max(r, 3); x *= k; y *= k; z *= k; }
        (f.kind === 4 && s.beat < 0 ? afloat ?? h : h).put(x, y, z, 0.92 + 0.16 * ((i * 0.618) % 1), s.heading, s.pitch, s.bank, s.phase, 1, 1, 1, s.beat);
      }
    }
    for (const h of this.herds.values()) h.end();
  }
}
